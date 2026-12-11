---
title: "角色选择"
---

一条关联在每条表示上下文上是有方向的。默认情况下请求方是 SCU——它发请求——接受方是 SCP——它应答，到此为止。角色选择就是那个让上下文可以双向使用的用户信息项，而它存在的理由是 C-GET：C-GET 的应答就是实例，而这些实例以 **C-STORE 请求的形式，走回查询进来的那条关联**。请求方必须在那段时间里变成 SCP。

DIMSE 里没有别的东西需要它。C-MOVE 向目标另开一条关联并在那里当 SCU，所以 C-MOVE 用默认角色就能工作，C-GET 不行。

## 默认值 {#default-roles}

没有任何角色选择项时，两边都按默认理解：

| | 请求方 | 接受方 |
|---|---|---|
| SCU（发请求） | 是 | 否 |
| SCP（应答） | 否 | 是 |

`ae.AcceptedContext.AsSCU` 和 `.AsSCP` 报告最终定下来的结果，什么都没协商时读到的就是上面这套默认值。所以"我能不能在这条上下文上发 C-STORE"看的是 `c.AsSCU`，"对端会不会给我发"看的是 `c.AsSCP`。

## 提议 {#proposing}

这个项每个 SOP 类一个，里面两个布尔值是**提议方**对自己的声明：

```go
cfg.RoleSelections = []pdu.RoleSelection{
	// "CT 图像这个类，我既能当 SCU 也能当 SCP。"
	ae.BuildRole(string(uid.CTImageStorage), true, true),
}
```

构造函数是 `ae.BuildRole(sopClass, scuRole, scpRole)`，别把这两个布尔值与结果混起来：提 `(true, true)` 说的是"我能做什么"，不是"会被批准什么"。

一个提议 C-GET 却没带对应角色项的 SCU，拿到的是默认角色的关联，而对端要发回来的第一个 C-STORE 没有上下文可走。

## 接受方回答什么 {#accepting}

`ServerConfig.RoleSelections` 为接受方声明同样两个布尔值，两者的组合通过一张表解析——即 pynetdicom 的 `SCP_SCU_ROLES`，逐格移植：

| 请求方声明 | 接受方声明 | 结果 |
|---|---|---|
| SCU + SCP | SCU + SCP | 双向 |
| SCU + SCP | 只有 SCP | 反向：请求方是 SCP，接受方是 SCU |
| 只有 SCU | SCU + SCP | 默认 |
| SCU + SCP | 都不是 | 上下文被拒（结果码 1） |

可能的结果只有四种，全部在此：

- **默认**——请求方 SCU，接受方 SCP；
- **双向**——双方都兼任；
- **反向**——请求方只当 SCP、接受方只当 SCU，存储类反过来的样子；
- **拒绝**——一个方向都不剩，这条上下文以结果码 1（用户拒绝）作答，关联带着其余上下文继续。

表里有几格是 pynetdicom 标为**非法**的——任何格式正确的提议都产生不出的组合，比如请求方只提 SCU 而接受方只提 SCP。这些格子拒绝上下文而不是回退到默认值：悄悄挑一个两边都没要的方向，比直接说不更糟。

两条规则保证回答是诚实的：

- **接受方不能给出没被提议的角色。** `replyRole` 只回显请求方声明过的角色：请求里写 `SCU=false`，应答就不能说 `SCU=true`，因为 PS3.8 没有办法对一个没提出要求的对端表达"你现在是 SCU 了"。
- **沉默回退到默认，而不是拒绝。** 请求方为某个类提了角色，而接受方没有对应的 `RoleSelections` 条目时，结果是默认角色、而且不回角色项。这是协议的规定，也正是"支持 C-GET 的 SCP 必须显式配置 `RoleSelections`"的原因：什么都不做，不等于同意。

## 读结果 {#reading}

```go
for _, c := range assoc.Contexts() {
	if c.AbstractSyntax == string(uid.CTImageStorage) {
		fmt.Println(c.AsSCU, c.AsSCP) // 我在这条上下文上能做什么
	}
}
```

`Contexts()` 返回的是副本，所以这些值不会在你脚下变掉。协商被拒绝的类根本不在里面——它在 `RejectedContexts()` 里，结果码 1，SCU 可以把它和结果码 3（没有这个类）、4（没有这种语法）区分开。

## 服务端一侧 {#serving}

应答 C-GET 的 SCP 会以 SCU 的身份，在它正在服务的那条关联上把实例发回去。`RoleSelections` 就是为这个场合准备的，而且是按 SOP 类配的，不是全局的：

```go
cfg := ae.ServerConfig{
	AETitle: "QRSCP",
	RoleSelections: []pdu.RoleSelection{
		// "CT 图像这个类我也可以当 SCU，所以你可以接受我发的存储。"
		ae.BuildRole(string(uid.CTImageStorage), true, true),
	},
	OnCGet: getHandler,
}
```

另一边同样的项属于请求方。两边都说"可以"，存储才流得起来：SCU 提 `(true, true)` 表示自己能当 SCP，SCP 答 `(true, true)` 表示自己能当 SCU。只有一边这么说时，由上表裁决——而 C-GET 对应的那一行是拒绝。

## 它不是什么 {#not}

- **不是认证。** 角色说的是"谁能发什么"，对"对端是谁"一个字都没说。那件事交给用户身份或 TLS。
- **不是整条关联的属性。** 它是每个 SOP 类、每条上下文各自的，所以同一个对端可以在同一条关联上对 CT 是 SCU、对 MR 是 SCP。

## 另见 {#see-also}

- [协商](/zh/gonetdicom/presentation/negotiation)——这个项在哪里传，接受方按什么顺序判断
- [表示上下文](/zh/gonetdicom/concepts/presentation-contexts)——角色作用的那些上下文
- [信息模型](/zh/gonetdicom/concepts/information-model)——C-GET 为什么是特殊的那一个
