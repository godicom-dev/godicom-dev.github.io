---
title: "表示上下文"
---

一次关联就是一组表示上下文。每一条都是一个承诺："这批字节是这个服务、这种编码"。每个 DIMSE 消息只走其中恰好一条，而对端可以逐条拒绝，所以一次关联能同时供四个服务用，第五个被拒也不必重连。

## 一条表示上下文是什么 {#what-one-is}

一条表示上下文有三部分：

- **抽象语法**——所讲的是哪个 SOP 类（CT 图像的 C-STORE 是 `1.2.840.10008.5.1.4.1.1.2`），同时说明它用在哪个服务下；
- 请求方能为它处理的**传输语法列表**；
- 一个 1..255 之间的奇数 **ID**。奇数规则出自 PS3.8 9.3.2.2，正好留下 128 条，也就是 `ae.MaxPresentationContexts`——一次关联能装多少服务的上限。

接受方对每条提议的上下文只回一个传输语法，不是列表。这一个选择就是该上下文上所有数据集必须采用的语法。

## 提议 {#proposing}

SCU 在 `ae.Config.PresentationContexts` 里列出上下文。这个字段留空时只提议 Verification，所以一个光秃秃的 `ae.Dial` 只能对端做 C-ECHO，别的都发不出去：

```go
cfg := ae.Config{
	AETitle: "STORESCU",
	PresentationContexts: []ae.PresentationContext{{
		ID:               1,
		AbstractSyntax:   string(uid.CTImageStorage),
		TransferSyntaxes: []string{string(uid.ImplicitVRLittleEndian), string(uid.ExplicitVRLittleEndian)},
	}},
}
```

列表内的顺序对你自己没有意义，对端才有：PS3.8 9.1.5.2 把选择权给了接受方，而 gonetdicom 的接受方按自己的偏好顺序挑，所以按你的偏好排列即可，但要预期结果以对端的选择为准。

## 接受 {#accepting}

SCP 有两种表达"我收什么"的写法，它们回答的是不同的问题。

`ServerConfig.AcceptedAbstractSyntaxes` 是扁平写法：这些类，共用同一份语法列表（`AcceptedTransferSyntaxes`，留空则用 `ae.DefaultTransferSyntaxes`——隐式 VR 小端、显式 VR 小端、Deflated 显式 VR 小端、显式 VR 大端，按此顺序）。

`ServerConfig.AcceptedContexts` 是逐类写法，它存在的原因是存储转发型 SCP 会解码某些类、原样转发另一些类：给自己解析的类只开隐式 VR，给按字节存储的类开 `"*"`。抽象语法写成 `"*"` 就为所有未单独列出的类定下语法。

有两处行为会让人意外，两处都是刻意的：

- **Verification 永远被接受**，不管配置怎么写。它应答 C-ECHO，而对端正是靠 C-ECHO 确认"这个端点是不是我以为的那个"；拒绝它会把一次存活探测变成调用方必须解读的上下文错误。显式列出它仍然可以覆盖它接受的语法。
- **传输语法按接受方的顺序挑**，不是请求方的，所以对端即使把 Deflated 排第一，服务器偏好隐式 VR 时拿到的还是隐式 VR。

## 解读结果 {#reading-the-outcome}

`Dial` 返回之后，`assoc.Contexts()` 是对端接受的，`assoc.RejectedContexts()` 是它拒绝的，每条都带它给出的结果码（PS3.8 表 9-18）：

| 结果码 | 含义 | 怎么解决 |
|---|---|---|
| 1 | 用户拒绝 | 无解——对端的策略说了不 |
| 2 | 未给原因 | 无解 |
| 3 | 不支持该抽象语法 | 无解——这个对端不提供那个类 |
| 4 | 不支持任何传输语法 | 提一个它确实接受的语法 |

3 和 4 值得分清。如果全部被拒，关联会以 `ae.ErrNoContext` 结束，错误里带着拒绝清单，因为这时并不存在 `*Association` 可以追问：

```go
assoc, err := ae.Dial(ctx, cfg, addr, "PACS")
if err != nil {
	var noCtx *ae.NoContextError
	if errors.As(err, &noCtx) {
		for _, r := range noCtx.Rejected {
			log.Printf("refused %s: result %d", r.AbstractSyntax, r.Result)
		}
	}
	return err
}
```

## 角色选择 {#role-selection}

默认情况下每条上下文上请求方是 SCU、接受方是 SCP。角色选择可以让一条上下文双向使用，这正是 C-GET 需要的：C-GET 的应答以 C-STORE 子操作的形式回来，所以 SCU 在这段时间里必须变成 SCP。

```go
cfg.RoleSelections = []pdu.RoleSelection{
	ae.BuildRole(string(uid.CTImageStorage), true, true), // SCU and SCP
}
```

协商结果挂在每条被接受的上下文上，即 `AsSCU` 与 `AsSCP`。没有协商角色选择时按默认：`AsSCU` 为真、`AsSCP` 为假。

## 两种小端语法的陷阱 {#little-endian-traps}

隐式 VR 小端与显式 VR 小端除了一个字段——每个元素是否声明自己的 VR——之外完全可互换。所以只提供显式 VR 的接受方会把请求方的隐式 VR 上下文当作"可转换"，而把**已编码字节**直接交出去的请求方，就会把隐式 VR 的字节放到一个声明为显式 VR 的上下文上。接收方按上下文的语法解码，于是 VR 被当成数据读了。

`ae.ErrTransferSyntaxMismatch` 报的正是这件事，修法在发送侧：把 `godicom.Dataset` 放进请求，让编码器按协商的语法写。已经编码好的字节只按其自称的语法接受。

## 另见 {#see-also}

- [应用实体](/zh/gonetdicom/concepts/application-entity)——谁在问，用什么 Title 问
- [关联](/zh/gonetdicom/concepts/association)——这些上下文所在的那个交换
- [SCU](/zh/gonetdicom/scu)——提议上下文，以及 C-GET 回来的 C-STORE
