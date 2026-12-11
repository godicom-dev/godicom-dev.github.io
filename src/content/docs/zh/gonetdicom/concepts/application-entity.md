---
title: "应用实体"
---

任何在网络上收发 DICOM 的东西都是应用实体：一段有名字、在交换中担一个角色、并且对端可以据此校验身份的软件。名字就是 AE Title。这页讲 Title 用来做什么、gonetdicom 在哪里读写它，以及它不是什么。

## 什么是应用实体 {#what-an-ae-is}

应用实体是一次 DICOM 关联的一端——某个主机上的这个程序，此时要么是发起请求的服务类用户（SCU），要么是应答的服务类提供者（SCP）。同一个程序常常两者兼有：一个存储转发节点以 SCP 身份收到 C-STORE，再以 SCU 身份把它发出去，两个方向用同一个 AE Title。

"是不是应用实体"不是某个包或某个类型的属性。在 gonetdicom 里，出站的应用实体是一个 `ae.Config` 加一次 `Dial`；入站的应用实体是一个 `ae.ServerConfig` 加一个监听器。除此之外不需要别的东西存在。

## 主叫与被叫 Title {#calling-and-called-titles}

关联请求里带两个 Title，它们回答的是不同的问题：

- **主叫**（calling）AE Title 说明是谁在问；
- **被叫**（called）AE Title 说明问的是哪个服务。

被叫 Title 不是地址。它是由对端解析的名字，所以一台主机可以在同一个端口上提供多个应用实体——在 `127.0.0.1:11112` 上同时跑存储 SCP 和工作列表 SCP，靠的是请求里的 Title，不是端口。

## 配置 Title {#configuring-the-title}

作为 SCU，主叫 Title 放在 `ae.Config.AETitle`，被叫 Title 是 `ae.Dial` 的最后一个参数：

```go
assoc, err := ae.Dial(ctx, ae.Config{AETitle: "MWLSCU"}, "127.0.0.1:11112", "ANY-SCP")
if err != nil {
	return err
}
defer assoc.Close()
```

作为 SCP，`ae.ServerConfig.AETitle` 是这个服务应答的 Title，旁边的三个字段决定它还接受什么：

| 字段 | 作用 |
|---|---|
| `AlternativeAETitles` | 这个服务另外应答的 Title |
| `AllowAnyCalledAETitle` | 任何被叫 Title 都应答 |
| `RequiredCallingAETitles` | 主叫 Title 不在名单里就拒绝 |

三个字段里只有 `RequiredCallingAETitles` 是按身份拒绝而不是按名字路由。它是过滤器，不是认证——见下文。

## 读对端身份 {#peer-identity}

DIMSE 处理器拿不到关联对象，拿到的是一个携带 `ae.AssocInfo` 快照的 context，用 `ae.AssocFromContext` 取出：

```go
func onStore(ctx context.Context, req ae.StoreRequest) ae.StoreResult {
	info, ok := ae.AssocFromContext(ctx)
	if !ok {
		// No association behind this dispatch: refuse rather than answer.
		return ae.StoreResult{Status: status.OutOfResources}
	}
	log.Printf("C-STORE from %q at %s (%s)",
		info.CallingAETitle, info.RemoteAddr, info.RemoteImplementationClassUID)
	// ...
}
```

`AssocInfo` 还带被叫 Title、消息到达时的抽象语法与表示上下文 ID、以及协商出来的传输语法——回答"这是打给我哪个服务的"和"这些字节是什么编码"都不用把状态穿进处理器。

实现标识两个字段（`RemoteImplementationClassUID`、`RemoteImplementationVersionName`）来自对端的 A-ASSOCIATE-RQ 用户信息。它们标的是软件而不是机构：gonetdicom 默认宣告 `ae.ImplementationClassUID` 和 `ae.ImplementationVersionName`，所以一行日志就能看出畸形请求是哪家的栈发的。

## Title 不是凭证 {#not-a-credential}

AE Title 是一句自称。任何客户端都能填任何主叫 Title，所以 Title 无法证明是谁连上来的——`RequiredCallingAETitles` 只是提高了配错的代价，仅此而已。真正的认证只有两条路：TLS 客户端证书（`ae.Config.TLS`），或用户身份协商（SCU 侧的 `ae.Config.UserIdentity`、SCP 侧的 `ae.ServerConfig.OnUserIdentity`），而两者都要额外决定凭证存在关联之外的什么地方。

Title 的用处是所有比这更轻的事：把请求路由到正确的服务、写一行按对端自称记录主叫的审计日志、拒绝明显配错的对端。就这样用，并且把 `AssocInfo` 当成不可信输入——一对陌生的（地址，Title）应当在设备登记表里查不到，而不是查得到。

## 另见 {#see-also}

- [表示上下文](/zh/gonetdicom/concepts/presentation-contexts)——一次关联能装什么，由对端怎么决定
- [关联](/zh/gonetdicom/concepts/association)——Title 出现的那个交换本身
- [SCU](/zh/gonetdicom/scu) 与 [SCP](/zh/gonetdicom/scp)——两个角色在代码里的样子
