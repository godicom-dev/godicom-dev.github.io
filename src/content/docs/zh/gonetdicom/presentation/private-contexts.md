---
title: "私有表示上下文"
---

`1.2.840.10008` 之下的 UID 属于 DICOM。其他都叫**私有**：别人定义的抽象语法，或者别人发明的传输语法——通常是某个厂商在编码标准没有描述的图像或对象。

协商一个私有 UID 不需要特殊 API，而这一点正是本页的全部内容。私有 UID 和别的 UID 一样只是个字符串，填的是同样的字段——不一样的是标准本来会告诉你的那些东西，你都得自己带。

## 协商一个 {#negotiating}

两边都只是把 UID 写出来：

```go
// SCU：用私有语法提议一个私有 SOP 类。
cfg.PresentationContexts = []ae.PresentationContext{
	{
		AbstractSyntax:   "1.2.826.0.1.3680043.9.7433.1.1", // 厂商的类
		TransferSyntaxes: []string{"1.2.826.0.1.3680043.9.7433.1.2"},
	},
}

// SCP：接受那个类、那种语法，而且只给它这一种语法。
cfg.AcceptedContexts = []ae.PresentationContext{
	{
		AbstractSyntax:   "1.2.826.0.1.3680043.9.7433.1.1",
		TransferSyntaxes: []string{"1.2.826.0.1.3680043.9.7433.1.2"},
	},
}
```

发出去的路上没人校验这个 UID。带字母的、超过 64 个字符的，照样编码发出去，对端回一个结果码 3，除了"不支持"之外没有别的解释。值来自配置文件时，自己跑一遍 `uid.Validate`。

## 你得自己准备的东西 {#what-you-supply}

DICOM 弧本来会免费给你的四样东西：

- **传输语法。** `ae.DefaultTransferSyntaxes` 是 godicom 能解码的那四种，所以私有语法永远不在里面。要在 `AcceptedTransferSyntaxes` 里或上下文自己的列表里点名，否则接受方对每次提议都回结果码 4。
- **解码。** `godicom` 读不了私有编码。处理器要么把字节转发出去，要么自带解码器——`StoreEvent.Bytes` 给原始数据集，`StoreEvent.TransferSyntax` 说明这些字节是什么。
- **服务类。** `ae.ServiceClassOf` 对私有类返回 `ae.ServiceClassUnknown`。这是个值，不是错误；意思是：没有 `SOPClasses()` 表、没有状态码校验、也没有任何东西帮你判断这个类应答哪些 DIMSE 操作。
- **信息模型。** 私有 Query/Retrieve 模型在 `ae.QueryHierarchyFor` 里没有条目，所以 `QueryModelValidator` 只查层级白名单、跳过层级结构检查，而不是编一套结构出来——见[信息模型](/zh/gonetdicom/concepts/information-model)。

## 透传的写法 {#pass-through}

不解码、直接存字节的 SCP 根本不需要认识这个类。一条 `"*"` 上下文接受所有被提议的抽象语法，语法列表里的 `"*"` 取请求方提议的第一个：

```go
cfg.AcceptedContexts = []ae.PresentationContext{
	{AbstractSyntax: "*", TransferSyntaxes: []string{"*"}},
}
```

这个组合对转发是诚实的，对任何要解析的实现都是错的：`"*"` 承诺了一种服务器可能读不了的编码，而这个谎话只会在处理器调用 `Decode` 时暴露。用 `StoreEvent.Stream` 把字节读出来写到别处——见 [SCU 与 SCP](/zh/gonetdicom/scp)。

## 两处会悄悄出错的地方 {#traps}

**接受了一条上下文却没有处理器，它会答 Success。** 没绑 `OnCStore` 时，被接受上下文上的 C-STORE 会答 `0x0000`，数据集被丢弃——N 系列服务同样如此。这是框架的默认行为，不是私有 UID 的规则，但在这里咬得最疼：接受 `"*"` 又不给处理器，你的 SCP 就变成了一个黑洞，还告诉每个对端"数据已存储"。

**私有类是"每条上下文一个类"，不是"整条关联一个类"。** 接受它并不涉及角色选择，所以用在 C-GET 下的私有类仍然需要自己的 `RoleSelections` 条目，否则实例没法从同一条关联回来。

## 另见 {#see-also}

- [UID](/zh/gonetdicom/concepts/uids)——DICOM 弧，以及"私有"的准确定义
- [表示上下文](/zh/gonetdicom/concepts/presentation-contexts)——这些例子用到的扁平写法与逐类写法
- [协商](/zh/gonetdicom/presentation/negotiation)——结果码 3 和 4，私有语法会得到哪一个
