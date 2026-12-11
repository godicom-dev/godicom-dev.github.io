---
title: "教程：写一个 SCU"
---

本文从一个空的 `main.go` 走到一个能问对端"你还活着吗"、能查询、能把实例发出去的服务类使用者。每段代码都摘自 `examples/` 里能跑的程序——那些示例的全部意义就是让一条关联的两端在同一个进程里启动，所以你不用第二台机器也能跟着做。

几个阶段是递进的。只要第一个就够的话，做完就停：一次成功的 C-ECHO 已经证明了 AE 标题、地址和防火墙都没问题。

## 1. 连接、回声、释放 {#echo}

```go
func main() {
	ctx, stop := signal.NotifyContext(context.Background(), os.Interrupt)
	defer stop()

	assoc, err := ae.Dial(ctx, ae.Config{AETitle: "MY_SCU"}, "pacs.example:11112", "PACS")
	if err != nil {
		log.Fatalf("dial: %v", err)
	}
	defer func() { _ = assoc.Release(context.Background()) }()

	if err := assoc.CEcho(ctx); err != nil {
		log.Fatalf("C-ECHO: %v", err)
	}
	fmt.Println("ok")
}
```

有四处值得点名，因为每一处都是你在做的决定：

- **`AETitle` 是你自己**，主叫标题。它是自称，不是凭证——对端可能会校验它，而这个库会如实告诉对端你说了什么。
- **`"PACS"` 是被叫标题。** 它必须是对端应答的名字，否则关联被拒，错误里写着 called-AE-title-not-recognized。
- **不填 `PresentationContexts`** 就只提议 Verification，而 C-ECHO 正好只需要它。这就是第一阶段这么短的原因：别的都不用协商。
- **用 `Release`，不用 `Close`。** `Release` 请对端结束关联并等它的答复；`Close` 直接扔掉 socket。正常流程用 `Release`，只有关联已经坏了才用 `Abort`。

`Dial` 会走完整个握手，所以它成功返回就意味着对端至少接受了一条上下文。某条上下文被拒不等于关联失败——见下一节。

## 2. 为你要用的服务提议上下文 {#contexts}

除 C-ECHO 之外，每个操作都需要它那个 SOP 类的表示上下文——而 Query/Retrieve 的这个 SOP 类是**信息模型**，不是对象类型：

```go
const queryModel = ae.StudyRootQueryRetrieveInformationModelFind

cfg := ae.Config{
	AETitle: "MY_SCU",
	PresentationContexts: []ae.PresentationContext{{
		AbstractSyntax:   queryModel,
		TransferSyntaxes: []string{pdu.ImplicitVRLittleEndian},
	}},
}
```

`ID` 留 0 就行：`Dial` 会从 1 开始分配奇数 ID，而偶数 ID 或重复 ID 会在任何东西上线之前就报错。

`Dial` 返回之后，检查你实际拿到了什么：

```go
for _, c := range assoc.Contexts() {
	log.Printf("accepted: %s in %s (as SCU: %v)", c.AbstractSyntax, c.TransferSyntax, c.AsSCU)
}
for _, r := range assoc.RejectedContexts() {
	log.Printf("refused: %s result %d", r.AbstractSyntax, r.Result)
}
```

结果码 3 表示对端不提供这个类；结果码 4 表示它提供这个类，但不在你提议的任何语法里——4 才是你能修的那个，加一种语法就行。如果全部被拒，`Dial` 返回的是 `*ae.NoContextError` 而不是一条关联，错误里带着同一份清单。

## 3. 查询：C-FIND {#find}

标识符是一个 `*godicom.Dataset`，里面的属性就是这次查询：返回键给空值，匹配键给想要的值。

```go
query := godicom.NewDataset()
query.Set(godicom.NewDataElement(godicom.MustTag("QueryRetrieveLevel"), godicom.VRCS, "STUDY"))
query.Set(godicom.NewDataElement(godicom.MustTag("PatientName"), godicom.VRPN, "DOE^JOHN"))
query.Set(godicom.NewDataElement(godicom.MustTag("StudyInstanceUID"), godicom.VRUI, ""))

matches, err := assoc.CFind(ctx, ae.FindRequest{
	QueryModel:     queryModel,
	IdentifierData: query,
})
if err != nil {
	return err
}
for _, m := range matches {
	if m.Identifier == nil {
		continue // 终结应答带的是计数，不是标识符
	}
	name, _ := m.Identifier.GetString(godicom.MustTag("PatientName"))
	uid, _ := m.Identifier.GetString(godicom.MustTag("StudyInstanceUID"))
	fmt.Printf("%-20s %s\n", name, uid)
}
```

两个细节，各能让人搭进去一个下午：

- **`QueryRetrieveLevel` 是必填的。** 没有它 SCP 会答 `0xA900`，而不做校验的处理器只能猜你想要什么。
- **`CFind` 会把整个结果集收下来。** 这让它好用，也让它不适合一次返回二十万个研究的查询——**服务端**是流式的，请求方是缓冲的。目前还没有流式版本；结果集真的大，这就是需要补的那个 API。

## 4. 发送：C-STORE {#store}

提供数据集有两种方式，差别不小。

**来自 `godicom.Dataset`**，由编码器写出协商好的语法：

```go
res, err := assoc.CStore(ctx, ae.StoreRequest{
	AffectedSOPClassUID:    "1.2.840.10008.5.1.4.1.1.7",
	AffectedSOPInstanceUID: sopInstanceUID,
	Data:                   ds,
})
```

**来自你手上已有的字节**——一个文件，或别的系统给的一块缓冲——这时语法是**你**在声明：

```go
res, err := assoc.CStore(ctx, ae.StoreRequest{
	AffectedSOPClassUID:    "1.2.840.10008.5.1.4.1.1.7",
	AffectedSOPInstanceUID: sopInstanceUID,
	Source:                 ae.FileSource{Path: path, Offset: 132 + metaLen, Size: size},
	TransferSyntax:         pdu.ImplicitVRLittleEndian,
})
```

`Source` 是在 C-STORE-RQ 发出的过程中被读的，所以 500 MB 的实例不必常驻内存。长度是必需的，因为 PDV 的长度在线上是显式的。

`TransferSyntax` 会与上下文协商出的语法核对，不一致就是 `ae.ErrTransferSyntaxMismatch`，而不是"尽力而为"。原因在两种小端语法：它们只差"每个元素是否声明 VR"，所以一个把隐式 VR 当"可转换"接受的接受方，收到隐式字节却按显式上下文解码时，会把 VR 当数据读。传 `Dataset` 可以整类避开这个 bug。

一定要看 `res.Status`。C-STORE 被应答了，不等于它成功了：

```go
if res.Status != dcmstatus.Success {
	log.Printf("peer refused %s: 0x%04X", sopInstanceUID, res.Status)
}
```

## 5. 检索 {#retrieve}

C-GET 把实例从你已经有的这条关联送回来，这意味着它需要**角色选择**——检索期间请求方得对存储类充当 SCP：

```go
cfg.RoleSelections = []pdu.RoleSelection{
	ae.BuildRole("1.2.840.10008.5.1.4.1.1.7", true, true),
}
```

它必须在交给 `Dial` 的那个 `Config` 里：角色是随关联一起协商的，事后再设这个字段对这条关联毫无影响。

还要给出站存储一个处理器，挂在请求上：

```go
responses, err := assoc.CGet(ctx, ae.GetRequest{
	QueryModel:     ae.StudyRootQueryRetrieveInformationModelGet,
	IdentifierData: query,
	OnCStore: func(_ context.Context, ev ae.StoreEvent) uint16 {
		// ev.Stream() 就是这个实例；用 io.Copy 写到某处
		return dcmstatus.Success
	},
})
```

C-MOVE 不需要角色：实例发给第三方，由 SCP 去连它。你这边只收到进度应答：

```go
responses, err := assoc.CMove(ctx, ae.MoveRequest{
	QueryModel:      ae.StudyRootQueryRetrieveInformationModelMove,
	MoveDestination: "ARCHIVE", // SCP 认识的一个 AE 标题
	IdentifierData:  query,
})
for _, r := range responses {
	log.Printf("0x%04X: %d remaining", r.Status, r.SubOperations.Remaining)
}
```

两种情况下，终结应答的 `SubOperations` 都带那四个计数；`Failed` 非零意味着操作虽然结束了，但有实例没送到。

## 6. 错误与一次会话的形状 {#errors}

| 你看到的 | 含义 |
|---|---|
| `ae.ErrRejected` | 对端说不；错误里带 result、source、reason |
| `*ae.NoContextError` | 它对每条上下文都说了不；`Rejected` 里有结果码 |
| 操作返回 `ae.ErrNoContext` | 这个类不在已接受的上下文里 |
| `ae.ErrOperationInFlight` | 你在一条关联上开了第二个操作 |
| `ae.ErrIdleTimeout` | `Config.IdleTimeout` 内没收到 PDU；关联仍然可用 |
| `ae.ErrReleased` | 你的操作还在等的时候对端释放了关联 |

`ErrOperationInFlight` 不是库的 bug。一个 `*Association` 只有一个读侧、没有消息分流器，两个并发操作会互相拿走对方的应答。一条关联上一次跑一个操作，要并发就再开一条关联。

所以一次会话有固定的形状：连接、按序做若干操作、释放。调用方可能久等的话，用带 deadline 的 `context` 包住它，并且 defer 那个 release，这样提前返回也能礼貌地结束关联。

## 完整的程序 {#whole-program}

上面那些片段拼起来、并真正编译过的一整个文件。把它放进一个依赖 `gonetdicom` 的模块的 `main.go`，`go run . -addr host:11112 -called PACS` 就会走完整个会话：

```go
// Command scuquery echoes a peer, queries it for studies, and prints the matches.
package main

import (
	"context"
	"flag"
	"fmt"
	"log"

	"github.com/godicom-dev/godicom"
	"github.com/godicom-dev/gonetdicom/ae"
	"github.com/godicom-dev/gonetdicom/pdu"
)

func main() {
	addr := flag.String("addr", "127.0.0.1:11112", "peer host:port")
	called := flag.String("called", "PACS", "called AE title")
	calling := flag.String("calling", "MY_SCU", "calling AE title")
	patient := flag.String("patient", "", "patient name to match (empty matches all)")
	flag.Parse()

	ctx := context.Background()

	cfg := ae.Config{
		AETitle: *calling,
		PresentationContexts: []ae.PresentationContext{{
			AbstractSyntax:   ae.StudyRootQueryRetrieveInformationModelFind,
			TransferSyntaxes: []string{pdu.ImplicitVRLittleEndian},
		}},
	}

	assoc, err := ae.Dial(ctx, cfg, *addr, *called)
	if err != nil {
		log.Fatalf("dial: %v", err)
	}
	defer func() { _ = assoc.Release(context.Background()) }()

	if err := assoc.CEcho(ctx); err != nil {
		log.Fatalf("C-ECHO: %v", err)
	}
	fmt.Printf("associated with %s at %s, %d context(s) accepted\n",
		*called, *addr, len(assoc.Contexts()))

	query := godicom.NewDataset()
	query.Set(godicom.NewDataElement(godicom.MustTag("QueryRetrieveLevel"), godicom.VRCS, "STUDY"))
	query.Set(godicom.NewDataElement(godicom.MustTag("PatientName"), godicom.VRPN, *patient))
	query.Set(godicom.NewDataElement(godicom.MustTag("StudyInstanceUID"), godicom.VRUI, ""))
	query.Set(godicom.NewDataElement(godicom.MustTag("StudyDate"), godicom.VRDA, ""))

	matches, err := assoc.CFind(ctx, ae.FindRequest{
		QueryModel:     ae.StudyRootQueryRetrieveInformationModelFind,
		IdentifierData: query,
	})
	if err != nil {
		log.Fatalf("C-FIND: %v", err)
	}

	shown := 0
	for _, m := range matches {
		if m.Identifier == nil {
			continue // the terminal response carries counts, not an identifier
		}
		name, _ := m.Identifier.GetString(godicom.MustTag("PatientName"))
		study, _ := m.Identifier.GetString(godicom.MustTag("StudyInstanceUID"))
		date, _ := m.Identifier.GetString(godicom.MustTag("StudyDate"))
		fmt.Printf("%-24s %-8s %s\n", name, date, study)
		shown++
	}
	fmt.Printf("%d study/studies\n", shown)
}
```

这个顺序本身就是要点：关联一次、用 C-ECHO 确认、按序执行操作、释放。本教程其余部分都是这四步的变体。

## 接下来 {#next}

- [教程：写一个 SCP](/zh/gonetdicom/tutorials/create-scp)——另一半，包括这些操作所对话的处理器契约
- [协商](/zh/gonetdicom/presentation/negotiation)——`Dial` 到底决定了什么，为什么
- [角色选择](/zh/gonetdicom/presentation/role-selection)——C-GET 少了就工作不了的那个项
- [SCU 参考](/zh/gonetdicom/scu)——所有操作和字段集中在一处
