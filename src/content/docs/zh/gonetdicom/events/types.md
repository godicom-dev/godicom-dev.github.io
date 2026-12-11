---
title: "事件类型"
---

一台服务器就是一组处理器，每种它愿意应答的请求一个。本页是清单：什么会到达、以什么形状到达、你要交回什么。

## 全部处理器 {#the-set}

| `ServerConfig` 字段 | 处理器 | 你返回 |
|---|---|---|
| `Admit` | `func(ctx, AssocInfo) (release func(), err error)` | 这条关联能不能继续 |
| `OnUserIdentity` | `func(ctx, pdu.UserIdentityRQ) (ok bool, response []byte)` | 身份是否可接受 |
| `OnCStore` | `func(ctx, StoreEvent) uint16` | 一个 DIMSE 状态码 |
| `OnCFind` | `func(ctx, FindRequest) iter.Seq2[FindMatch, error]` | 匹配结果的迭代器 |
| `OnCGet` | `func(ctx, GetRequest) iter.Seq2[*RetrieveOp, error]` | 操作迭代器 |
| `OnCMove` | `func(ctx, MoveRequest) iter.Seq2[*RetrieveOp, error]` | 操作迭代器 |
| `OnNAction` | `func(ctx, ActionRequest) (ActionResult, *EventReportRequest)` | 一个结果，外加一个可选的回推报告 |
| `OnNEventReport` | `func(ctx, EventReportRequest) uint16` | 一个 DIMSE 状态码 |
| `OnNGet` | `func(ctx, NGetRequest) NGetResult` | 一个结果 |
| `OnNSet` | `func(ctx, SetRequest) SetResult` | 一个结果 |
| `OnNCreate` | `func(ctx, CreateRequest) CreateResult` | 一个结果 |
| `OnNDelete` | `func(ctx, DeleteRequest) DeleteResult` | 一个结果 |

前两个在协商期间、任何 DIMSE 消息之前运行；其余每个请求运行一次，跑在关联自己的 goroutine 上。`Admit` 与 `OnUserIdentity` 在[协商](/zh/gonetdicom/presentation/negotiation#hooks)里讲过，本页余下部分讲 DIMSE 处理器。

## 请求：字节，加一份解码副本 {#requests}

每个携带数据集的请求都给两次：编码后的字节，和一份解码好的 `*godicom.Dataset`。两者都设置时以解码版为准，因为构造了它的处理器已经做过这个选择。

```go
type FindRequest struct {
	QueryModel     string // 受影响 SOP 类 UID——也就是信息模型
	Identifier     []byte
	IdentifierData *godicom.Dataset // 优先
	Priority       uint16
	MessageID      uint16
}
```

`MessageID` 值得一提：0 表示"分配一个"，而非零值正是另一个 goroutine 能在操作运行期间按 id 对它发 C-CANCEL 的方式。在 SCP 侧它是请求方选的 id，C-CANCEL 引用的就是它。

## C-STORE：只能读一次的消息体 {#c-store}

`StoreEvent` 是唯一**只能消费一次**的处理器输入。数据集在处理器运行之前不被读取，也从没有被拼成一个缓冲区：它一个 P-DATA 分片一个分片地到达，所以一次 500 MB 的存储只占一个分片的内存——只要处理器跟得上。

```go
OnCStore: func(ctx context.Context, ev ae.StoreEvent) uint16 {
	if err := saveToDisk(ev.AffectedSOPInstanceUID, ev.Stream()); err != nil {
		return status.OutOfResources
	}
	return status.Success
}
```

`Stream()` 给一个 `io.Reader`，大实例应该用它；`Bytes()` 全部读进内存；`Decode()` 按协商好的语法解析，并把错误返回而不是藏起来。三者都会消费这个消息体，处理器返回之后就无法再读了——没读完的部分由框架在应答发出前丢弃。

`FileMeta` 是对端发来的 Part 10 元信息（它也可能不发），`TransferSyntax` 是这条存储到达时所处上下文的语法——它不是对字节内容的陈述，对端也可能弄错。

## C-FIND：先匹配，后终结 {#c-find}

一个匹配必须自己说明自己是匹配：

```go
yield(ae.FindMatch{Status: status.Pending, Identifier: ds}, nil)
```

`Status` 为零就是 `Success`，而它是**终结**的。一个不设 `Status` 就 yield 匹配的处理器会在第一个匹配上结束查询，对端看到的是"查询成功、零结果"。SCP 无法推断意图，因为"带数据集的 Pending"和"Success"是两个不同的答案，不是同一个意思的两种写法。

不带终结应答直接返回，会以 Success 结束操作——pynetdicom 在生成器耗尽时做的是同一件事。

## C-GET 与 C-MOVE：先计划，后操作 {#retrieve}

两者都由同一个 `*RetrieveOp` 迭代器服务，而且第一项必须是 `Plan`：

```go
OnCGet: func(ctx context.Context, req ae.GetRequest) iter.Seq2[*ae.RetrieveOp, error] {
	return func(yield func(*ae.RetrieveOp, error) bool) {
		instances := archive.Find(ctx, req.IdentifierData)
		if !yield(&ae.RetrieveOp{Plan: &ae.RetrievePlan{Total: len(instances)}}, nil) {
			return
		}
		for _, inst := range instances {
			op := &ae.RetrieveOp{Store: &ae.StoreRequest{
				AffectedSOPClassUID:    inst.SOPClassUID,
				AffectedSOPInstanceUID: inst.SOPInstanceUID,
				Source:                 inst,
			}}
			if !yield(op, nil) {
				return
			}
			if op.Outcome.Status != status.Success {
				// 这次存储是框架执行的，结果也是它报的
			}
		}
	}
}
```

`Total` 不是顺手加的便利：Pending 应答要带"剩余子操作数"，终结应答要带全部四个计数，而 PS3.4 要求它们彼此自洽——不提前知道总数就写不出真话。

C-MOVE 的 `Plan` 还要带 `Destination` 和 `Contexts`。目标要在第一次存储之前就知道，因为子操作跑在**另一条**关联上；上下文同理，因为 A-ASSOCIATE-RQ 必须在第一个 C-STORE 能提议之前列全所有表示上下文。

`Outcome` 由框架在 `yield` 返回前写入，所以处理器在自己的 goroutine 上读到真实的 C-STORE 状态，不需要锁也不需要 future。这个回写就是取代 pynetdicom 那个关联句柄的东西。

## N 系列服务 {#n-services}

规范化服务是一请求一应答，所以处理器返回的是应答而不只是一个状态码：

```go
OnNAction: func(ctx context.Context, req ae.ActionRequest) (ae.ActionResult, *ae.EventReportRequest) {
	// …… 完成存储承诺 ……
	return ae.ActionResult{Status: status.Success, ActionTypeID: req.ActionTypeID}, nil
}
```

第二个返回值是存储承诺的推送：非 nil 的 `*EventReportRequest` 会在 N-ACTION-RSP 之后从同一条关联发回去。这是处理器唯一会让一条它没被要求发的消息上线的地方，也是 `OnNAction` 返回两个值的原因。

## 关联，以值的形式 {#assoc-info}

没有处理器会拿到 `*Association`——这是刻意的缺席，因为能读 socket 的处理器就能破坏"一次一个操作"的规则。它拿到的是上下文里的 `ae.AssocInfo`：

```go
info, ok := ae.AssocFromContext(ctx)
if !ok {
	return status.ProcessingFailure // 不可信：没有身份可审计
}
log.Printf("C-STORE %s from %s at %s", ev.AffectedSOPInstanceUID,
	info.CallingAETitle, info.RemoteAddr)
```

字段分两层：关联级的（`CallingAETitle`、`CalledAETitle`、`RemoteAddr`、`RemoteImplementationClassUID`、`AsyncOperationsWindow`），以及每个消息的 `AbstractSyntax`、`PresentationContextID`、`TransferSyntax`。值缺席时应当按不可信处理：要认证对端的处理器，查不到就应该拒绝。

## 错误变成状态码 {#errors}

迭代器的 `yield(zero, err)` 是处理器在报失败，框架用该服务的处理失败码作答：

| 服务 | 处理器错误变成 |
|---|---|
| C-FIND | `0xC311`（无法处理） |
| C-GET | `0xC411` |
| C-MOVE | `0xC511` |

C-STORE 没有迭代器：状态码由你自己返回，而 `0xC211`（无法理解）是 pynetdicom 在存储处理器抛异常时给的答案。

没通过 `IdentifierValidator` 的标识符根本到不了处理器——它在派发之前就被答以 `0xA900`，这是 PS3.4 给 SCP 的义务，不该让每个处理器重新实现一遍。

## 另见 {#see-also}

- [处理器](/zh/gonetdicom/events/handlers)——这些类型所遵循的契约
- [SCP —— 提供服务](/zh/gonetdicom/scp)——服务器怎么配、怎么跑
- [信息模型](/zh/gonetdicom/concepts/information-model)——`QueryModel` 命名的到底是什么
