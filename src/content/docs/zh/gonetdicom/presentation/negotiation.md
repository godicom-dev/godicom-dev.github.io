---
title: "协商"
---

一次关联以一个来回开始，没有第二次机会。请求方发出一条 A-ASSOCIATE-RQ，把它想要的一切都摆出来——每个 SOP 类、每种编码、每项扩展——接受方逐条回答同意、不同意，或者"同意，但换一种编码"。没有还价，也没有重新协商：没被提议的上下文事后加不进来，所以想要新类的对端只能另开一条关联。

这个形状正是"写 SCU 之前值得先读协商"的原因。绝大多数"连得上但 C-STORE 失败"的问题，要么是一个根本没提议的上下文，要么是提了一种对端不接受的语法。

## 请求里带着什么 {#what-request-carries}

A-ASSOCIATE-RQ 里走四样东西，每样在 Go 侧都有对应字段：

| 线上字段 | 在 `ae.Config` 里 | 可协商？ |
|---|---|---|
| Called / Calling AE Title | `Dial` 的 `calledAE`、`Config.AETitle` | 不可——接受方整条接受或整条拒绝 |
| 协议版本 | 固定为版本 1 | 不可——只支持版本 1 的对端会拒绝别的值 |
| 最大 PDU 长度 | `MaxPDULength` | 可，但只能往下：各自声明自己能收多大 |
| 表示上下文 | `PresentationContexts` | 可，每条一个回答 |
| 用户信息项 | `RoleSelections`、`AsyncOperationsWindow`、`ExtendedNegotiations`、`CommonExtendedNegotiations`、`UserIdentity` | 可，每项一个回答 |

`PresentationContexts` 留空只提议 Verification，所以一个光秃秃的 `ae.Dial` 只能做 C-ECHO。上下文 ID 可以留 0：会从 1 开始按步长 2 分配，偶数 ID 或重复 ID 会返回 `ae.ErrPresentationContexts`，而不是留给对端去发现。

## 接受方按什么顺序判断 {#acceptor-order}

gonetdicom 的 SCP 按固定顺序处理请求，顺序本身就是让拒绝可诊断的东西：

1. **协议版本。** 第 0 位必须置位（PS3.8 9.3.2）。版本 2 的那些位是发送方自己的事；同时声明两者的请求方仍然讲版本 1。
2. **AE 标题。** Calling AE Title 为空按 calling-AE-title-not-recognized 拒绝——AC 里没有东西可以回显。Called AE Title 不在 `AETitle`/`AlternativeAETitles` 里，按 called-AE-title-not-recognized 拒绝，除非设了 `AllowAnyCalledAETitle`。`RequiredCallingAETitles` 非空时收紧第一项检查。
3. **准入。** `ServerConfig.Admit` 若设置，决定这里到底有没有位置给这个对端。它刻意排在用户身份之前：配额判断不该为一个马上要被弹掉的对端花验证的功夫。
4. **用户身份。** 请求携带 User Identity 项且设了 `OnUserIdentity` 时，处理器的判定是最终结果；返回 `false` 即拒绝关联。
5. **表示上下文**，逐条判断（见下）。
6. **角色选择**，逐条判断，两边声明调和不了时可以把一条本可接受的上下文变成结果码 1。

1–4 步用 A-ASSOCIATE-RJ 结束整条关联，里面带 source 和 reason。第 5 步什么都不结束：被拒的上下文写在 AC 里，关联带着已接受的部分继续。只有**全部**上下文被拒时，SCU 才会看到 `ae.ErrNoContext`。

## 每条上下文：三种回答 {#three-answers}

对每条提议的上下文，接受方问两个问题，两种失败的解法完全不同：

- **我提供的类里有匹配这个抽象语法的吗？** 没有 → **结果码 3**（不支持抽象语法）。对端不提供这个类，请求本身改什么都没用。
- **我们的传输语法有交集吗？** 没有 → **结果码 4**（不支持传输语法）。这个可以修：换一个对端列过的语法。

一个类可以"被提供"但"逐条被拒"，这正是 `ServerConfig.AcceptedContexts` 让同一台服务器解析 CT、其余原样转发的办法：给自己解码的类只开隐式 VR，给其余的开 `"*"`。

Verification 不管配置怎么写都会被接受。它应答 C-ECHO，而对端正是靠它问"你是不是我以为的那个端点"——拒绝它会把一次存活探测变成调用方必须解读的上下文错误。在 `AcceptedContexts` 里显式列出它仍然可以覆盖它接受的语法。

## 挑哪个传输语法 {#choosing-syntax}

PS3.8 9.1.5.2 把选择权给了接受方，而 gonetdicom 从**自己的**偏好列表里挑，不是请求方的：

```go
// 这台扫描仪的偏好，最偏好的在前。
AcceptedTransferSyntaxes: []string{
	string(uid.ExplicitVRLittleEndian),
	pdu.ImplicitVRLittleEndian,
},
```

一个把 Deflated 排第一的请求方，从这台服务器拿到的仍然是显式 VR 小端。这不是 bug 也不是"协商"：接受方取自己列表里第一个请求方也提过的语法。

偏好列表里的 `"*"` 表示"请求方提的第一个"，对不解码、直接存字节的转发型 SCP 是对的设置，对会调 `Decode` 的处理器是错的。

选中的那个语法就成了这条上下文上唯一允许的语法。两种小端语法除了 VR 字段之外可以互换，这正是 `ae.ErrTransferSyntaxMismatch` 存在的原因——见[表示上下文](/zh/gonetdicom/concepts/presentation-contexts#little-endian-traps)。

## 回答告诉了你什么 {#reading}

`Dial` 返回后，协商结果是可读的，每个 getter 返回的都是副本：

```go
for _, c := range assoc.Contexts() {
	fmt.Println(c.ID, c.AbstractSyntax, c.TransferSyntax, c.AsSCU, c.AsSCP)
}
for _, r := range assoc.RejectedContexts() {
	fmt.Println(r.ID, r.AbstractSyntax, r.Result) // 1、2、3 或 4
}
if w, ok := assoc.AsyncOperationsWindow(); ok {
	fmt.Println(w.MaxInvoked, w.MaxPerformed)
}
if info, ok := assoc.ExtendedNegotiation(sopClass); ok { … }
if ce, ok := assoc.CommonExtendedNegotiation(sopClass); ok { … }
resp := assoc.UserIdentityResponse() // 对端没答就是 nil
```

`RejectedContexts` 保留拒绝而不是丢掉，因为结果码 3 和 4 的解法不同，没有这份清单两者都只是"没有上下文"。一条都没接受时，`*ae.NoContextError` 带着同一份清单——见[表示上下文](/zh/gonetdicom/concepts/presentation-contexts#reading-the-outcome)。

## 可选的那些项 {#optional-items}

有四个用户信息项与上下文分开协商，它们共享一个性质：**沉默也是回答**。

- **异步操作。** PS3.8 9.3.3.3.2 要求收到窗口的接受方回一个自己的窗口。gonetdicom 除非配了 `ServerConfig.AsyncOperationsWindow`，否则答 1/1，因为调度循环就是一次处理一个消息；答大了就是服务器兑现不了的承诺。
- **角色选择**——[单独一页](/zh/gonetdicom/presentation/role-selection)。
- **SOP 类扩展协商。** 接受方按 SOP 类通过 `ServerConfig.ExtendedNegotiation(sopClass, info) ([]byte, bool)` 作答。无扩展语义的类不会得到条目，缺席的意思是"这里不做扩展协商"，而不是拒绝。
- **SOP 类公共扩展协商。** 形状相同，通过 `ServerConfig.CommonExtendedNegotiation` 作确认，确认请求方关于"这个 SOP 类属于哪个服务类"的陈述。没有条目同样不是拒绝：这个类照样可以按普通 DIMSE 用。

## 应用的话在哪里说 {#hooks}

协商期间跑两个钩子，顺序很重要：

- `ServerConfig.Admit` 在 AE 标题检查之后、**用户身份和上下文之前**运行。它看到 `AssocInfo`——主叫标题、远端地址、对端实现类 UID——并返回一个关联结束时调用的 release 函数。返回 `ae.RejectLocalLimit(err)` 会以 transient / service-provider-presentation / local-limit-exceeded 拒绝，两个参考实现忙时发的就是这个；其他错误会变成 transient / no-reason-given，让对端重试而不是断定这个端点永久消失了。Admit 跑在 `HandshakeTimeout` 之下，这才让"排队而不是拒绝"的策略是安全的。
- `ServerConfig.OnUserIdentity` 紧接着运行，而且只对真的带了 User Identity 项的请求运行。返回 `false` 以 result=transient、source=ACSE、reason=no-reason-given 拒绝关联——pynetdicom 的答案。

两者都在请求方还在等答复时运行，所以拒绝是对端能据以行动的东西。这和服务端 DIMSE 处理器里的情形不同：到那时对端已经被告知"已接受"，处理器没有任何办法再拒绝这条关联。

## 超时 {#timeouts}

整个握手跑在一个 deadline 之下，即 `ServerConfig.HandshakeTimeout`，它在关联正式开始前被清掉。SCU 侧，`Config.DialTimeout` 限制 TCP 连接，`Config.IdleTimeout` 限制之后每次 PDU 读写——后者报告 `ae.ErrIdleTimeout`，且不破坏流。见[关联](/zh/gonetdicom/concepts/association#ending-one)。

## 另见 {#see-also}

- [表示上下文](/zh/gonetdicom/concepts/presentation-contexts)——被协商的是什么，以及两种小端语法的坑
- [角色选择](/zh/gonetdicom/presentation/role-selection)——改变"谁能发什么"的那个用户信息项
- [私有表示上下文](/zh/gonetdicom/presentation/private-contexts)——注册表不认识的 UID
