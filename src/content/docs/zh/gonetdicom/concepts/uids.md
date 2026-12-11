---
title: "UID"
---

DICOM 用数字而不是名字来命名东西。一个 SOP 类、一张图像、某个端点的厂商实现——每一样都是一个 **UID**：由数字和点组成的字符串，最长 64 个字符，不需要查注册表就能保证唯一。

这个"不需要协调"就是全部设计意图。`1.2.840.10008.5.1.4.1.1.2` 对全世界任何实现都表示"CT 图像存储"，而这个网络里没有名字服务、没有 DNS、也没有版本协商。运行时什么都不用商量，因为这个数字事先已经商量好了。

## 字符串的形状 {#syntax}

四条规则，全部出自 PS3.5 9.1，全部由 `uid.Validate` 检查：

| 规则 | 为什么重要 |
|---|---|
| 1 到 64 个字符 | 线上的长度字段有上限，64 就是天花板 |
| 只有数字和点 | 没有字母、没有空格、没有区域设置 |
| 分量不能为空 | `1.2.` 和 `1..2` 都不是 UID |
| 分量不能有前导零 | `1.02` 和 `1.2` 会变成同一个 UID 的两种写法 |

```go
if err := uid.Validate(s); err != nil {
	return fmt.Errorf("SOP Instance UID: %w", err)
}
// s 已经是 uid.UID 时
if !u.IsValid() { … }
```

前导零这一条最容易踩：用 `fmt.Sprintf("%s.%d", prefix, n)` 拼出来的 UID 没问题，但把计数器补零到固定宽度（`"%03d"`）会拼出 `1.2.3.007`，有的对端接受，有的不接受。要么改用哈希后缀，要么就别补零。

线上传输时，UID 会用 NUL 字节补齐到偶数长度（PS3.5 9.1），在数据集里也是这样存的。这个生态里所有读取端都会把补齐去掉，所以从 `godicom` 或从"被接受的表示上下文"里拿到的 UID 都是未补齐的形式；写回去时会重新补齐。只有你自己处理裸字节时才会碰到补齐本身。

## 三种用途 {#three-jobs}

同一套语法承载三种互不相干的命名，能把它们分清，"理解 UID"这件事就完成了一大半。

**SOP 类**——这是哪一类对象，以及由哪个服务来应答。`1.2.840.10008.5.1.4.1.1.2` 是一张 CT 图像；发一张 CT 的 C-STORE 用这个 UID 提议上下文，查 CT 实例的 C-FIND 也一样。

**SOP 实例**——是哪一张。每张图像、每份报告、每个工作列表条目各一个，而且必须在所有会见到它的系统之间唯一。两个数据集带同一个实例 UID 就是同一个对象，这就是为什么复制数据集必须生成新的实例 UID。

**传输语法**——字节怎么编码：字节序、每个元素是否声明 VR、像素是否压缩。`1.2.840.10008.1.2` 是隐式 VR 小端，`1.2.840.10008.1.2.4.70` 是 JPEG 无损。

gonetdicom 的配置里还会出现三种 UID，但它们不是对象：**信息模型**（C-FIND 面向哪套查询层级，见[信息模型](/zh/gonetdicom/concepts/information-model)）、**服务类**（Storage Commitment 的 `1.2.840.10008.1.3.10`，它是被"承诺"的对象，不是被存储的对象），以及像 Storage Commitment 那样的**众所周知的实例** UID。

## 注册与私有 {#registered-private}

`1.2.840.10008` 是 DICOM 自己的弧，`uid.UID.IsPrivate` 判的就是"是否不以它开头"。这条弧展开是 ISO（1）→ ISO 成员体（2）→ 美国（840）→ DICOM（10008），所以私有 UID 就是在别人（厂商，或者你）的弧下发的号。

"私有"不等于"非法"。私有 SOP 类是完全合法的抽象语法，私有传输语法是完全合法的编码，只要你在配置里点名，gonetdicom 两种都会协商。你失去的是标准对它们说过的一切：没有服务类、没有隐含的 DIMSE 操作、没有字典条目。见[私有表示上下文](/zh/gonetdicom/presentation/private-contexts)。

## 查一个 UID {#lookup}

`godicom/uid` 把 PS3.6 注册表变成了生成的 Go 常量，所以你写下的名字由编译器检查：

```go
ctx := uid.CTImageStorage // 1.2.840.10008.5.1.4.1.1.2
```

运行时才到达的 UID——来自对端、文件或配置值——用 `uid.Lookup`，它会告诉你注册表到底认不认识它：

```go
info, ok := uid.Lookup(godicom.UID(abstractSyntax))
if !ok {
	// 私有类，或者打错了；这本身不是错误
}
if info.IsTransferSyntax && info.IsCompressed {
	// 这个数据集需要编解码器，不只是解码器
}
```

第二个返回值才是关键。未知 UID 返回 `ok == false`，而不是一个零值 `Info`，因为零值 `Info` 读起来像是"注册过、但不是传输语法"——这是两个不同的答案，调用方必须能区分。

`uid.LookupKeyword` 走反方向，用于关键字以字符串形式到达的场合：

```go
u, ok := uid.LookupKeyword("CTImageStorage")
```

能在编译期写死的关键字就用常量：常量有编译器检查，这个没有。

## 生成一个新的 {#generating}

SOP 实例 UID 必须在无协调的前提下唯一，所以必须带足够的熵：

```go
sopInstanceUID := uid.MustGenerateUID() // 1.2.826.0.1.3680043.8.498.<随机>
```

默认根 `uid.RootUID` 是 `1.2.826.0.1.3680043.8.498.`——Medical Connections 的根，也是 pydicom 的默认根，所以两个库生成的 UID 在同一个命名空间里。三个选项能改变形状：

- `uid.WithPrefix(p)` 把随机后缀放在你自己的弧下。`p` 必须以点结尾、最多 54 个字符，这样在标准允许的 64 位里至少还剩十个随机数字。后缀取自 10^(64−len(p)) 以下，所以每次调用的长度都不一样；万一超了 64 会被截断。
- `uid.WithUUIDPrefix()` 生成 `2.25.<uuid4 的整数形式>`，即 PS3.5 附录 B.2 为 UUID 派生 UID 定义的形式。它自带 122 位随机性，不需要你自己有根。
- `uid.WithEntropy(srcs...)` 从给定来源派生后缀而不是用 `crypto/rand`，于是 UID 可复现——去标识化时有用，任何需要唯一性的场合都是错的。

`ae.NewInstanceUID()` 是同一件事，给只 import `gonetdicom` 的代码用。但注意大多数 UID 不是你能自己发明的：实现类 UID 每个产品注册一次，借用别人的就是在谎报软件是什么。

## 在 gonetdicom 的 API 里 {#in-gonetdicom}

`ae.Config` 和 `ae.ServerConfig` 里的抽象语法、传输语法都是 `string` 而不是 `uid.UID`，因为它们是线上值，必须也能接受私有和未知 UID。`ae.UIDStrings` 是常见情况下的桥：

```go
PresentationContexts: []ae.PresentationContext{{
	AbstractSyntax:   string(uid.CTImageStorage),
	TransferSyntaxes: ae.UIDStrings(uid.ImplicitVRLittleEndian, uid.ExplicitVRLittleEndian),
}},
```

这个转换不是形式主义。`uid.UID` 是独立类型，把它塞进 string 的位置是编译错误，而不是悄悄换了一个命名空间——当这个值要上线传输时，这正是你想要的。

## 另见 {#see-also}

- [信息模型](/zh/gonetdicom/concepts/information-model)——按应答服务给 SOP 类分组
- [私有表示上下文](/zh/gonetdicom/presentation/private-contexts)——DICOM 弧之外的 UID
- [godicom —— 数据集](/zh/godicom/datasets)——UID 在数据集里怎么存
