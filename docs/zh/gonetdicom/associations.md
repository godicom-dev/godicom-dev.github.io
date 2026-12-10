# 应用实体与关联

## AE Title 和网络地址 {#ae-titles}

应用实体（AE）用 AE Title 标识自己。在建立出站关联时，通过 `ae.Config.AETitle` 设置 Calling AE Title，再将 Called AE Title 和 TCP 地址传给 `ae.Dial`。服务端通过 `ae.ServerConfig.AETitle` 设置自己的名称。

## 表示上下文 {#presentation-contexts}

每个表示上下文提议一种抽象语法和一种或多种传输语法。抽象语法标识服务或 SOP Class，传输语法决定数据集如何编码。建立关联后，用 `assoc.Contexts()` 查看被接受的上下文。

C-STORE 的抽象语法必须匹配实例的 SOP Class UID。发送已编码的字节时，协商的传输语法也必须与实际编码一致，`ae.ErrTransferSyntaxMismatch` 表示语法不匹配。C-GET 在同一关联上返回实例时，还要为入站 C-STORE 配置存储表示上下文和角色选择。

## 关联生命周期 {#lifecycle}

给拨号和操作设置上下文超时。交换结束后调用 `Release`，出错时用 `Abort` 清理。服务端把监听器传入 `ae.Serve`，并用上下文控制服务的生命周期。

[客户端示例](./scu) · [服务端示例](./scp)
