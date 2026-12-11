---
title: "教程：写一个 SCP"
---

服务类提供者就是一个监听端口加一组处理器。本教程从零搭一个能存实例、能应答查询、能被干净地停掉的端点——这是任何真实档案端点在做别的事情之前的三件事。

每段代码都来自 `examples/` 下能跑的程序；那些示例在一个进程里同时启动两端，所以你可以看着关联发生。

## 1. 监听并服务 {#serve}

```go
func main() {
	ctx, stop := signal.NotifyContext(context.Background(), os.Interrupt)
	defer stop()

	ln, err := net.Listen("tcp", ":11112")
	if err != nil {
		log.Fatal(err)
	}

	err = ae.Serve(ctx, ln, ae.ServerConfig{
		AETitle: "MY_SCP",
	})
	log.Printf("serve: %v", err)
}
```

`AETitle` 是这个端点应答的名字。发来别的 Called AE Title 的对端会被以 called-AE-title-not-recognized 拒绝——除非你把这个标题加进 `AlternativeAETitles`，或者设 `AllowAnyCalledAETitle`，而后者值得避免：一个连错了服务的对端没有别的方式发现这件事。

`Serve` 是阻塞的。取消 `ctx` 会关闭监听器和仍然在跑的每条关联，而 `Serve` 要等最后一个处理器返回才返回——所以它后面那行 `log.Printf` 面对的是一个安静的服务器，这正是要这么写、而不是写 `select {}` 的原因。

## 2. 决定接受什么 {#accept}

什么都不同的 SCP 什么也协商不成。两种写法：

```go
// 扁平：这些类，共用同一份语法列表。
cfg.AcceptedAbstractSyntaxes = ae.AllStorageSOPClasses

// 逐类：解析 CT，其余原样转发。
cfg.AcceptedContexts = []ae.PresentationContext{
	{AbstractSyntax: string(uid.CTImageStorage), TransferSyntaxes: []string{pdu.ImplicitVRLittleEndian}},
	{AbstractSyntax: "*", TransferSyntaxes: []string{"*"}},
}
```

不管你怎么写，Verification 都会被接受，因为 C-ECHO 是对端核对"是不是连到了我以为的那个端点"的方式。没列出的类答结果码 3，关联继续；列出的类若语法与请求无交集，答结果码 4。

`"*"` 要小心：它承诺接受你未必读得懂的编码。对转发型 SCP 是对的，对会调 `Decode` 的处理器是错的。

## 3. 存储：不能撒谎的处理器 {#store}

```go
OnCStore: func(_ context.Context, ev ae.StoreEvent) uint16 {
	f, err := os.Create(filepath.Join(dir, ev.AffectedSOPInstanceUID+".dcm"))
	if err != nil {
		return dcmstatus.OutOfResources
	}
	defer func() { _ = f.Close() }()

	if _, err := io.Copy(f, ev.Stream()); err != nil {
		return dcmstatus.OutOfResources
	}
	return dcmstatus.Success
},
```

`ev.Stream()` 就是正在到达的数据集，所以 `io.Copy` 用固定大小的缓冲搬任意大小的实例。`ev.Bytes()` 给需要连续内存的解码器用小数据集；`ev.Decode()` 按协商语法解析并把错误返回而不是藏起来。消息体只能用一次——没读完的部分在处理器返回时丢弃。

你返回的状态码就是对端得到的全部回答。`Success` 意思是"这个实例现在我这儿了"，而且它不能是猜的：写失败就返回 `OutOfResources`，让发送方知道该重试，而不是以为档案库已经收下了。

**处理器为 nil 时会答 Success。** 如果你在 `AcceptedAbstractSyntaxes` 里接受了某个类却没设 `OnCStore`，这个类里的每个实例都会被确认然后扔掉。这个默认行为正是"两张清单要一起配，而不是从示例里抄一张"的理由。

## 4. 查询：C-FIND {#find}

```go
OnCFind: func(ctx context.Context, req ae.FindRequest) iter.Seq2[ae.FindMatch, error] {
	return func(yield func(ae.FindMatch, error) bool) {
		rows, err := archive.Search(ctx, req.IdentifierData)
		if err != nil {
			yield(ae.FindMatch{}, err) // 变成 0xC311
			return
		}
		for rows.Next() {
			ds := rows.Dataset()
			if !yield(ae.FindMatch{Status: dcmstatus.Pending, Identifier: ds}, nil) {
				return // 对端不再听了
			}
		}
	}
},
```

两条规则决定它能不能工作：

- **匹配必须是 `Pending`。** 状态码零是 `Success`，而它是终结的，所以忘了设状态的处理器会在第一个匹配上结束查询，对端看到零结果。
- **不带终结应答直接返回，等于 Success。** 循环结束后正是你想要的。

迭代器让数据库游标成为合法实现：框架写完每个应答才来要下一项，所以结果集从不整体存在；而 `yield` 返回 false 就是该停的信号——C-CANCEL 或关联被释放正好在这里到达。

在这些之前，`IdentifierValidator` 可以用 `0xA900` 拒掉格式不对的标识符。`ae.QueryModelValidator` 检查层级，并且对 C-MOVE、C-GET 检查唯一键是否存在：

```go
cfg.IdentifierValidator = ae.QueryModelValidator(ae.LevelStudy, ae.LevelSeries, ae.LevelImage)
```

## 5. 检索 {#retrieve}

C-GET 在它正在服务的关联上存储，所以它需要对存储类的 SCU 角色：

```go
RoleSelections: []pdu.RoleSelection{
	ae.BuildRole(string(uid.CTImageStorage), true, true),
},
OnCGet: func(ctx context.Context, req ae.GetRequest) iter.Seq2[*ae.RetrieveOp, error] {
	return func(yield func(*ae.RetrieveOp, error) bool) {
		found := archive.Find(ctx, req.IdentifierData)
		if !yield(&ae.RetrieveOp{Plan: &ae.RetrievePlan{Total: len(found)}}, nil) {
			return
		}
		for _, inst := range found {
			op := &ae.RetrieveOp{Store: &ae.StoreRequest{
				AffectedSOPClassUID:    inst.SOPClassUID,
				AffectedSOPInstanceUID: inst.SOPInstanceUID,
				Source:                 inst,
			}}
			if !yield(op, nil) {
				return
			}
			// op.Outcome.Status 是对端答的，由框架实测
		}
	}
},
```

C-MOVE 有两处不同：存储走**第二条**关联，所以计划必须在第一个 C-STORE 能发出之前就说明目标和上下文：

```go
OnCMove: func(ctx context.Context, req ae.MoveRequest) iter.Seq2[*ae.RetrieveOp, error] {
	return func(yield func(*ae.RetrieveOp, error) bool) {
		stores := archive.Stores(ctx, req.IdentifierData)
		plan := &ae.RetrievePlan{
			Total: len(stores),
			// 目标来自 MoveDestinations，或按请求现查
			Contexts: ae.StoreContexts(stores),
		}
		if !yield(&ae.RetrieveOp{Plan: plan}, nil) {
			return
		}
		for i := range stores {
			if !yield(&ae.RetrieveOp{Store: &stores[i]}, nil) {
				return
			}
		}
	}
},
```

`ServerConfig.MoveDestinations` 把 AE 标题映射到地址，请求里的 Move Destination 就是拿它解析的；查不到的目标答 `0xA801`。自己查端点的处理器则改设 `Plan.Destination`。

## 6. 规范化服务 {#n-services}

N-ACTION 是一请求一应答，外加一个"在同一条关联上推回去"的选项：

```go
OnNAction: func(ctx context.Context, req ae.ActionRequest) (ae.ActionResult, *ae.EventReportRequest) {
	// 存储承诺：核实实例，然后报告
	return ae.ActionResult{Status: dcmstatus.Success, ActionTypeID: req.ActionTypeID},
		&ae.EventReportRequest{
			AffectedSOPClassUID:    req.RequestedSOPClassUID,
			AffectedSOPInstanceUID: req.RequestedSOPInstanceUID,
			EventTypeID:            1,
			EventInformationData:   report,
		}
}
```

第二个返回值非 nil 时，会在 N-ACTION-RSP 之后作为 N-EVENT-REPORT 发出。这是处理器唯一会让一条它没被要求发的消息上线的地方；另一种做法——另开一条关联——是 `AsyncDestination`。

## 7. 守住它 {#guarding}

上面这些都不阻止对端随时来连。四个设置负责这件事：

```go
cfg := ae.ServerConfig{
	AETitle:                   "MY_SCP",
	MaxConcurrentAssociations: 64,   // 超出后回 transient RJ（local-limit-exceeded）
	MaxDatasetSize:            512 << 20, // 单个消息，命令集加数据集
	HandshakeTimeout:          30 * time.Second, // 有真实默认值；≤0 表示不限
	IdleTimeout:               2 * time.Minute,  // 每次读写，0 表示不限
	Admit: func(ctx context.Context, info ae.AssocInfo) (func(), error) {
		if !quota.Take(info.CallingAETitle) {
			return nil, ae.RejectLocalLimit(fmt.Errorf("quota for %s", info.CallingAETitle))
		}
		return func() { quota.Put(info.CallingAETitle) }, nil
	},
}
```

`Admit` 在协商期间运行，所以它的拒绝是一条对端能据以行动的 A-ASSOCIATE-RJ。`MaxDatasetSize` 是硬上限而不是一个状态码：超了直接结束关联，因为没有任何 DIMSE 状态表示"太大了"。`RequiredCallingAETitles` 收窄"谁可以来找我"，而它是关于身份的声称而不是证明——这个区别重要时，配上 `OnUserIdentity` 或 TLS。

## 8. 当作服务来跑 {#operating}

`ae.Serve` 没有句柄：启动之后唯一的停止方式是 context。需要就关联提问题时，持有一个 `*Server`：

```go
srv := ae.NewServer(cfg)
go func() { _ = srv.Serve(ctx, ln) }()

for _, a := range srv.Associations() {
	log.Printf("%s: %s", a.RemoteAddr(), a.Info().CallingAETitle)
}
```

关联在接受连接时进入这张登记表，在连接结束时离开，所以登记表清空就意味着所有处理器都返回了——正是关数据库、刷队列或者退出的时机。取消 context 并等 `Serve` 返回给出同样的保证。

## 完整的程序 {#whole-program}

拼起来的一整个文件，已编译通过。`go run . -dir /var/lib/dicom` 会启动一个存储 SCP：应答 C-ECHO、接受所有存储类、并把每个实例原子地写盘：

```go
// Command scpserver runs a Storage SCP that writes every instance it receives to
// a directory, and stops cleanly on interrupt.
package main

import (
	"context"
	"flag"
	"io"
	"log"
	"net"
	"os"
	"os/signal"
	"path/filepath"

	"github.com/godicom-dev/gonetdicom/ae"
	dcmstatus "github.com/godicom-dev/gonetdicom/status"
)

func main() {
	addr := flag.String("addr", ":11112", "listen address")
	aet := flag.String("aet", "MY_SCP", "AE title this SCP answers to")
	dir := flag.String("dir", ".", "directory to write instances into")
	flag.Parse()

	if err := os.MkdirAll(*dir, 0o755); err != nil {
		log.Fatal(err)
	}

	ctx, stop := signal.NotifyContext(context.Background(), os.Interrupt)
	defer stop()

	ln, err := net.Listen("tcp", *addr)
	if err != nil {
		log.Fatal(err)
	}
	log.Printf("%s listening on %s, writing to %s", *aet, ln.Addr(), *dir)

	srv := ae.NewServer(ae.ServerConfig{
		AETitle:                  *aet,
		AcceptedAbstractSyntaxes: ae.AllStorageSOPClasses,
		OnCStore: func(_ context.Context, ev ae.StoreEvent) uint16 {
			// Write to a temporary name and rename, so an interrupted store
			// never leaves a half instance that looks complete.
			final := filepath.Join(*dir, ev.AffectedSOPInstanceUID+".dcm")
			f, err := os.CreateTemp(*dir, "store-*")
			if err != nil {
				log.Printf("store %s: %v", ev.AffectedSOPInstanceUID, err)
				return dcmstatus.OutOfResources
			}
			n, err := io.Copy(f, ev.Stream())
			cerr := f.Close()
			if err != nil || cerr != nil {
				_ = os.Remove(f.Name())
				log.Printf("store %s: %v", ev.AffectedSOPInstanceUID, err)
				return dcmstatus.OutOfResources
			}
			if err := os.Rename(f.Name(), final); err != nil {
				_ = os.Remove(f.Name())
				log.Printf("store %s: %v", ev.AffectedSOPInstanceUID, err)
				return dcmstatus.OutOfResources
			}
			log.Printf("stored %s (%d bytes, %s)", filepath.Base(final), n, ev.TransferSyntax)
			return dcmstatus.Success
		},
	})

	if err := srv.Serve(ctx, ln); err != nil {
		log.Fatalf("serve: %v", err)
	}
	// Serve has returned, so every handler has returned too.
	log.Printf("stopped, %d association(s) still registered", len(srv.Associations()))
}
```

这个文件里有两个值得照抄的习惯：存储先写临时名再改名，所以失败不会留下一个看起来完整的半截实例；最后一行是对关停的断言，因为 `Serve` 返回就意味着它排干的登记表确实是空的。

## 接下来 {#next}

- [教程：写一个 SCU](/zh/gonetdicom/tutorials/create-scu)——上面这一切的客户端一侧
- [处理器](/zh/gonetdicom/events/handlers)——这些迭代器所遵循的契约
- [事件类型](/zh/gonetdicom/events/types)——每个请求结构体，以及各自返回什么状态码
- [SCP 参考](/zh/gonetdicom/scp)——完整的配置面
