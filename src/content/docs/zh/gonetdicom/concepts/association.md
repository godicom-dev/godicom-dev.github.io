---
title: "关联"
---

关联是一次 DICOM 对话：一条已就"谁在跟谁说话、可以承载哪些服务、用什么编码"达成一致的 TCP 连接，之后双方想跑多少次操作就跑多少次，最后以一次握手结束，而不是关掉套接字。

## 关联是什么 {#what-an-association-is}

套接字和 DIMSE 消息之间是 ACSE，即关联控制服务元素，它在一个往返里做三件事：给两个应用实体点名、提议表示上下文并记录哪些被接受、协商决定后续会话形状的项（最大 PDU 长度、角色选择、用户身份、异步操作）。

DICOM 之所以高效全靠这个：一次工作列表查询、二十个 C-STORE 和一次 C-MOVE 走同一条关联，握手只付一次。也正因为如此，关联不适合承载无状态的东西——协商好的上下文就是后面整段对话能用的词汇表。

## 请求方与接受方 {#requestor-and-acceptor}

两端代码不同，因为它们职责不同。

请求方调用 `ae.Dial`：发 A-ASSOCIATE-RQ、读应答，返回 `*ae.Association` 或一个错误。接受方应答一条连接：用 `ae.Serve` 从监听器接受连接并逐条应答，或用 `ae.AcceptFromConn` 应答一条已经存在的连接——TLS 已终止的套接字，或测试里的连接。

角色是按上下文算的，不是按关联算的。`AcceptedContext.AsSCU` 与 `AsSCP` 说明这一端在那条上下文上能做什么，协商了角色选择时两者可以同时为真（见[表示上下文](/zh/gonetdicom/concepts/presentation-contexts)）。

## 生命周期 {#the-lifecycle}

```go
ctx, cancel := context.WithTimeout(context.Background(), 30*time.Second)
defer cancel()

assoc, err := ae.Dial(ctx, ae.Config{AETitle: "STORESCU"}, "127.0.0.1:11112", "ANY-SCP")
if err != nil {
	return err // the handshake failed: nothing was established
}
defer assoc.Close()

if err := assoc.CEcho(ctx); err != nil {
	return err
}
if err := assoc.Release(ctx); err != nil {
	return err
}
return nil
```

结束一条关联有四个调用，含义各不相同：

| 调用 | 发出 | 什么时候用 |
|---|---|---|
| `Release(ctx)` | A-RELEASE-RQ，等 A-RELEASE-RP | 活干完了——唯一礼貌的结束方式 |
| `Abort()` | A-ABORT | 对话必须立刻停，并且希望对端丢弃状态 |
| `Close()` | 不发 | 只想关掉套接字（在 release 之后，或放在 `defer` 里） |

`Release` 同时是一个承诺：PS3.8 7.2.2 规定请求方一旦提出释放，就不得再发除 A-ABORT 之外的任何原语。gonetdicom 从另一侧守住这条——还有操作在等应答时，`Release` 会以 `ae.ErrOperationInFlight` 失败，而不是把释放压在一条未完成的请求上。

## 结束方式，以及你会看到什么 {#ending-one}

一条关联有四种"不是你主动结束"的结局，各有各的错误，因为善后方式不同：

| 错误 | 原因 | 怎么办 |
|---|---|---|
| `ae.ErrRejected` | 对端发了 A-ASSOCIATE-RJ | 看错误里的 result/source/reason；通常是策略或身份不匹配 |
| `ae.ErrAborted` | 对端发了 A-ABORT | 对端放弃了；在途的东西都丢了 |
| `ae.ErrReleased` | 请求还在等的时候对端释放了 | 释放照章执行了，等待中的操作报这个错，而不是去等一个永远不会到的应答 |
| `ae.ErrIdleTimeout` | `Config.IdleTimeout` 内没等到 PDU | 限制的是这次等待，不是关联：套接字没被碰过，下一次调用仍可继续读 |

`ErrIdleTimeout` 值得单独理解。它是对等待的设限，不是对关联的判决：读侧自己持有它当时读到一半的 PDU，所以字节流仍然保持分帧，对端最终发来的东西下一次调用还能读——或者由 `Release` 跳过。

## 一次一个操作 {#one-operation-at-a-time}

一个 `*ae.Association` 同时只承载一个 DIMSE 操作。每个方法先发请求，再一直读到最后一个应答，所以两个操作并行会在同一条连接上交错 PDU，两端都无法把应答和请求对上。要开第二个会以 `ae.ErrOperationInFlight` 失败，错误里点名正在占用关联的那个操作。

要并行就开并行关联。这不是实现上的限制，而是协议本身的：异步操作窗口就是为了放宽这一点，而 gonetdicom 一律把窗口答成 1/1，因为分发循环一次只服务一条消息——答更大的值等于在 A-ASSOCIATE-AC 里撒谎。

有三个调用是刻意的例外，都可以从别的 goroutine 安全调用，因为它们的存在就是为了碰到一个已经阻塞的操作：`CCancel`、`Abort`、`Close`。

## 同时服务很多连接 {#serving-many}

对大多数程序来说 `ae.Serve(ctx, ln, cfg)` 就是整个 SCP，而它不返回句柄。一旦你需要"运维"一个 SCP——谁连着、把某个对端切断、关数据库前等最后一个处理器返回——就该持有 `ae.Server`：

```go
ctx, cancel := context.WithCancel(context.Background())
srv := ae.NewServer(cfg)
go srv.Serve(ctx, ln)

// Who is connected right now.
for _, a := range srv.Associations() {
	log.Printf("%s: %s", a.RemoteAddr(), a.Info().CallingAETitle)
}

// Stop: closes the listener and every association, and Serve returns only
// after the last handler has returned.
cancel()
```

`*Server` 维护着它正在服务的关联登记表，`srv.Associations()` 读的就是它。取消传给 `Serve` 的 context 会关掉监听器和所有还在跑的关联，并且 `Serve` 会等最后一个关联 goroutine 结束才返回——这是 `net/http` 的 `Shutdown` 的对应物，也是该持有 server 而不是调包级函数的原因。

## 另见 {#see-also}

- [应用实体](/zh/gonetdicom/concepts/application-entity)——请求里的那两个 Title
- [表示上下文](/zh/gonetdicom/concepts/presentation-contexts)——握手到底协商了什么
- [SCU](/zh/gonetdicom/scu) 与 [SCP](/zh/gonetdicom/scp)——两端在代码里的样子
