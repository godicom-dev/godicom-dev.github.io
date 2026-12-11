---
title: "处理器"
---

处理器是挂在 `ae.ServerConfig` 上的函数。它跑在关联自己的 goroutine 上，一次处理一个消息，而且它应该返回，而不是活得比关联更久。本页其余内容都是这两个事实的推论。

## 为什么是迭代器 {#iterator}

C-FIND、C-GET 和 C-MOVE 的处理器返回 `iter.Seq2` 而不是切片。理由不是风格：切片是一个"整个答案已经存在"的承诺，而对于面向档案库的查询，这个承诺就是一次带进度条的内存泄漏。

```go
OnCFind: func(ctx context.Context, req ae.FindRequest) iter.Seq2[ae.FindMatch, error] {
	return func(yield func(ae.FindMatch, error) bool) {
		for hit := range archive.Query(ctx, req.IdentifierData) {
			if !yield(ae.FindMatch{Status: status.Pending, Identifier: hit}, nil) {
				return // 对端不再听了
			}
		}
	}
}
```

`iter.Seq2[V, E]` 就是 `func(yield func(V, E) bool)`，即 Go 版的生成器：框架 range 的时候函数体才运行，一次产出一项，而 `yield` 返回 false 就是处理器该返回的信号。三个性质自然得到，一个都不需要额外实现：

- **背压。** 框架先把上一项编码写完才来要下一项，所以处理器跑不过 socket。用 channel 就得有缓冲区，而缓冲区大小会变成一个调参旋钮和一个泄漏来源。
- **取消。** 对端取消或关联结束时，框架停止 range，处理器在下一个 `yield` 返回。没有需要记得去轮询的 `is_cancelled()`。
- **不起 goroutine。** 迭代器函数体由消费者调用，所以没被 range 的处理器根本不会运行，关联结束时也没有任何东西残留在跑。

## 检索产出的是操作 {#operations}

C-GET 与 C-MOVE 返回 `iter.Seq2[*RetrieveOp, error]`，每一项说明下一步该做什么：`Plan`（永远是第一项）、`Store`（执行这次 C-STORE）、或 `Result`（发这个应答）。框架在恢复迭代器之前，把 `Store` 的结果写回同一个结构体：

```go
for _, inst := range instances {
	op := &ae.RetrieveOp{Store: &ae.StoreRequest{ /* …… */ }}
	if !yield(op, nil) {
		return
	}
	if op.Outcome.Status != status.Success {
		// 由框架实测，读它不需要锁也不需要 future
	}
}
```

这个回写就是取代 pynetdicom `event.assoc` 的东西。在 pynetdicom 里，处理器调用 `event.assoc.send_c_store(...)`，然后**告诉框架自己做了什么**；在这里，框架执行存储、再告诉处理器结果。所以终结应答里的计数是事实而不是声明——这也是 `RetrievePlan.Total` 必须正确、以及处理器无法谎报成功子操作数的原因。

`Plan.Total == 0` 意思是"没事可做"：操作以零计数答 Success，迭代器不会再被要任何东西。

## 计划是协议要求 {#plan}

Pending 应答要带"剩余子操作数"，终结应答要带四个计数且其和必须符合 PS3.4 的要求。两者不提前知道总数都写不出真话，这就是第一项是 `Plan`、而先返回 `Store` 会被当作错误而不是简写的原因。

C-MOVE 的计划还要多带两样，都是因为它的存储跑在**第二条**关联上：`Destination`，以及子操作将使用的 `Contexts`。A-ASSOCIATE-RQ 必须在第一个 C-STORE 能被提议之前列全所有表示上下文，所以这份清单没法在迭代过程中才发现。这是切片能做、迭代器做不到的唯一一件事。

## 取消是一个 cause {#cancel}

每个处理器都拿到 `context.Context`，操作停止时框架带着 cause 取消它：

| 发生了什么 | `context.Cause(ctx)` |
|---|---|
| 对端发了 C-CANCEL | `ae.ErrPeerCancelled` |
| 对端释放了关联 | `ae.ErrPeerReleased` |
| 服务器正在关闭 | `context.Canceled` |
| deadline 到期 | `context.DeadlineExceeded` |

这比一个布尔值能表达的多：「阅片医生按了取消」和「我们要关机了」需要的清理完全不同。它的边界也值得说清楚——cause 只在**项与项之间**被观察到，因为那是框架唯一运行的地方。卡在一次长调用里的处理器不会被取消打断，只有关机时通过关联自己的 context 才能到达它。所以要按"两次 `yield` 之间的工作量尽量小"来设计处理器。

## 错误与状态码 {#errors}

`yield(zero, err)` 报失败，框架用该服务的处理失败码作答：C-FIND 是 `0xC311`，C-GET 是 `0xC411`，C-MOVE 是 `0xC511`。这与 pynetdicom 用的是同一张表，其余算术也一致：

| 情况 | 状态码 |
|---|---|
| 标识符无法编码 | `0xC312` |
| C-GET 子操作数超过 65535 | `0xC416` |
| 这个 SCP 不认识的目标 | `0xA801` |
| 处理器说成功但有存储失败 | `0xB000` + 失败 SOP 实例 UID 列表 |

最后一行正是"实测"的回报：`0xB000` 和失败实例清单是由框架实际收到的 C-STORE 状态算出来的，所以处理器不会因为疏忽而在有一个实例被拒时报告一次干净的检索。

## panic 不是错误路径 {#panic}

处理器用返回状态码或 error 来表示预期内的失败。panic 在关联边界被捕获——每条关联一个 `recover`，不是每个处理器一个——连同调用栈记进日志，并以 A-ABORT 作答。这条关联死掉，服务器继续服务别的对端，而对端被告知关联结束，不会一直等下去。

这是刻意的：用状态码传递 panic 会把"我的代码坏了"和"这个请求服务不了"合并成一个信号，而 Go 是把两者分开的。请求答不了，就返回 error。

## 让它便宜的几条规矩 {#cost}

- **别留住数据集。** `StoreEvent` 的消息体只能用一次：`Stream`、`Bytes`、`Decode` 会消费它，没读的部分在处理器返回时丢弃。需要什么就复制出来，或者用 `io.Copy` 直接写出去。
- **能流就别缓存。** 对外发送时，`StoreRequest.Source` 从文件或 reader 供字节，而长度是必需的，因为 PDV 的长度在线上是显式的。`ae.FileSource` 对应档案库场景：一个 Part 10 文件去掉前导和文件元信息组，**就是**数据集。
- **别永久阻塞。** 处理器占着这条关联，没有第二个 goroutine 在替它读；所以一个等一件永远不会发生的事的处理器会把关联一起拖死。
- **别起活得比处理器更久的 goroutine。** 它们也会活得比关联更久，而且没有任何东西会取消它们。

## 迁移一个急切求值的处理器 {#migrating}

已经有完整答案的处理器通过适配器继续工作：

```go
OnCFind: ae.FindMatches(matches),          // []FindMatch -> FindHandler
OnCGet:  ae.PlannedGet(getPlan),           // GetPlan     -> GetHandler
OnCMove: ae.PlannedMove(movePlan),         // MovePlan    -> MoveHandler
```

`ae.FindSeq` 与 `ae.PlannedOps` 是同一思路低一层的版本，给"把一份列表当作更大迭代器的一步来 yield"的处理器用。迁移是一行，而急切版本的内存特征也跟着回来了——这才是诚实的取舍：契约不强迫流式，它只是让流式成为可能。

## 另见 {#see-also}

- [事件类型](/zh/gonetdicom/events/types)——每个处理器收到的请求与结果结构体
- [SCP —— 提供服务](/zh/gonetdicom/scp)——这些处理器所在的服务器怎么配
- [关联](/zh/gonetdicom/concepts/association)——为什么"一次一个操作"是协议而不是实现限制
