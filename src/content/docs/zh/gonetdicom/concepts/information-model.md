---
title: "信息模型"
---

信息模型描述"查询所针对的数据长什么形状"：有哪些实体、哪个属性唯一标识一个实体、一次查询可以说哪几层。正因为有它，"查出这个序列"才是一个格式正确的请求，而不是一次对数据库的字符串匹配。

DICOM 里有好几种信息模型，最容易糊涂的地方是：Query/Retrieve 消息把模型**当作抽象语法**来声明。查研究的 C-FIND 提议的不是"CT 图像存储"，而是 Study Root 查询/检索信息模型，CT 图像是这次查询答案里的行。

## 实体、唯一键、层级 {#entities}

与患者相关的数据都能拆成四个实体，每个实体恰好有一个属性用来标识它：

| 层级 | 实体 | 唯一键 |
|---|---|---|
| `PATIENT` | 这个档案库里的一个人 | Patient ID `(0010,0020)` |
| `STUDY` | 一次开单 / 一次检查 | Study Instance UID `(0020,000D)` |
| `SERIES` | 一次采集、一个序列 | Series Instance UID `(0020,000E)` |
| `IMAGE` | 一个实例 | SOP Instance UID `(0008,0018)` |

唯一键干两件事。它是匹配结果要返回的东西——一行结果必须能说出自己是谁；也是检索唯一能依据的东西。Series Instance UID 没法从患者姓名推出来，所以一条不带本层唯一键的 C-MOVE 没有任何东西可搬。

`ae.QueryLevel` 就是这一对，`ae.QueryHierarchy` 是某个模型自根向下的层级列表。gonetdicom 只给三个值得列表的模型建了表：

```go
h, ok := ae.QueryHierarchyFor(model) // model 是请求的 Affected SOP Class UID
level, ok := h.Level("SERIES")
fmt.Println(level.UniqueKey) // (0020,000E)
```

| 模型 | 层级 | 备注 |
|---|---|---|
| Patient Root | 患者、研究、序列、图像 | 完整层级 |
| Study Root | 研究、序列、图像 | 没有患者键；实践中用得最多 |
| Patient/Study Only | 患者、研究 | 已退役，老对端仍在用 |

那些专用模型——Composite Instance Root、Hanging Protocol、Colour Palette、Inventory、以及几个 Relevant Patient Information 模型——是刻意不建表的，`QueryHierarchyFor` 对它们返回 `false` 而不是猜一套结构。不认识的模型是处理器的事，不是框架的：`QueryModelValidator` 仍然检查层级白名单，但跳过它做不了的层级结构检查——因为凭空编一套层级，正是验证器把合法请求变成 `0xA900` 的方式。

## 匹配不等于检索 {#matching-retrieving}

C-FIND 可以拿任何属性匹配。按患者姓名做 STUDY 层查询是合法的，能不能答是处理器的问题。C-MOVE 和 C-GET 不行：它们必须被告知搬哪个实体，也就是必须带唯一键。

这个不对称是 gonetdicom 替你检查的唯一一条规则，在 `ae.QueryModelValidator` 里：

```go
cfg := ae.ServerConfig{
	OnCFind: findHandler,
	OnCMove: moveHandler,
	IdentifierValidator: ae.QueryModelValidator(ae.LevelStudy, ae.LevelSeries, ae.LevelImage),
}
```

如果 C-FIND 的标识符写了模型没有定义的层级，或者 C-MOVE 的标识符漏了唯一键，应答就是 `0xA900`（标识符与 SOP 类不匹配），处理器根本不会运行。这个检查只声称"存在"：值是 `"*"` 不算缺键，而一个值到底指不指得着什么，仍然只有处理器能回答。

## SOP 类、服务类、DIMSE {#classes}

三层归类叠在一起，混了的话写出来的配置能编译、能协商，然后一个消息都收不到：

- **SOP 类**是对象的类型——CT 图像存储、检查工作列表、存储承诺；
- **服务类**是应答某个 SOP 类的那组 DIMSE 操作——Storage 应答 C-STORE，Query/Retrieve 应答 C-FIND / C-MOVE / C-GET；
- **DIMSE 服务**是单个操作，一个请求、通常多个应答。

`ae.ServiceClassOf` 把 UID 映射到中间那层，`SOPClasses()` 走回来：

```go
if ae.ServiceClassOf(u) == ae.ServiceClassStorage {
	// ae.AllStorageSOPClasses 里 170 个存储类之一
}
for _, u := range ae.ServiceClassStorage.SOPClasses() { … }
// 或者，写一个通用存储 SCP：
cfg.AcceptedAbstractSyntaxes = ae.AllStorageSOPClasses
```

`ServiceClassUnknown` 是一个值，不是错误：私有 SOP 类或传输语法没有服务类，如实说出来才是对的。手上已经有类时，逐个 UID 判断用 `Has`。

## 各服务做什么 {#services}

| 服务 | 请求 | 应答 | 用途 |
|---|---|---|---|
| C-ECHO | 一个 | 一个 | 存活探测、AE 标题核对 |
| C-STORE | 一个数据集 | 一个 | 发送一个实例 |
| C-FIND | 一个标识符 | 多个匹配，最后一个终结应答 | 查询 |
| C-GET | 一个标识符 | 应答，**外加**反向的 C-STORE | 在同一条关联上检索 |
| C-MOVE | 一个标识符 | 应答；实例发往第三方 | 检索到另一个 AE |
| N-GET / N-SET / N-CREATE / N-DELETE | 一个 | 一个 | 管理一个对象 |
| N-ACTION | 一个 | 一个，可选再回一个 N-EVENT-REPORT | 请求某事发生 |
| N-EVENT-REPORT | 一个 | 一个 | 存储承诺里推送的那一半 |

C- 系列是 DIMSE-C（复合对象操作），N- 系列是 DIMSE-N（规范化，一次一个实例）。这个划分在协商时就有影响：规范化服务用它自己的 SOP 类提议上下文，所以一个接受存储承诺的 SCP 必须列出那个类——尽管它要承诺的实例是通过别的类的 C-STORE 送来的。

表里最特别的是 C-GET，也正是角色选择存在的原因：它的应答就是实例，而这些实例以 C-STORE 请求的形式走回查询进来的这条关联，所以对这些类，两边都得同时是 SCU 和 SCP。见[角色选择](/zh/gonetdicom/presentation/role-selection)。

## 在处理器里 {#in-a-handler}

模型以 `QueryModel` 的形式到达，就是请求的 Affected SOP Class UID：

```go
OnCFind: func(ctx context.Context, req ae.FindRequest) iter.Seq2[ae.FindMatch, error] {
	h, known := ae.QueryHierarchyFor(req.QueryModel)
	// 没建表的模型仍然是合法查询；只是层级未知
	…
}
```

按 `QueryModel` 分支的处理器是对的：同一个 C-FIND 处理器通过查层级表同时服务 Patient Root 和 Study Root，而不是假设只有一种。假设 Study Root 的处理器会用错层级名去回答 Patient Root 查询，对端看到的是格式错乱的应答，而不是一个错的答案。

## 另见 {#see-also}

- [UID](/zh/gonetdicom/concepts/uids)——这些模型和类用什么数字命名
- [表示上下文](/zh/gonetdicom/concepts/presentation-contexts)——把模型当作抽象语法提议出去
- [角色选择](/zh/gonetdicom/presentation/role-selection)——C-GET 需要什么，为什么
