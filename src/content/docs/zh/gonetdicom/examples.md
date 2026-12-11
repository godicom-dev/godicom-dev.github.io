---
title: "gonetdicom 服务示例"
---

## 运行示例 {#run-an-example}

回环程序在 gonetdicom 仓库根目录运行。代码片段中的 `assoc` 是用 `ae.Dial` 建立的关联，需先为目标服务协商表示上下文。

## 服务代码示例 {#example-applications}

- [基本工作列表管理](/zh/gonetdicom/examples/basic-worklist) <span id="worklist"></span>
- 查询与检索
  - [查询与检索（C-FIND）](/zh/gonetdicom/examples/qr-find) <span id="find"></span>
  - [查询与检索（C-GET）](/zh/gonetdicom/examples/qr-get) <span id="get"></span>
  - [查询与检索（C-MOVE）](/zh/gonetdicom/examples/qr-move) <span id="move"></span>
- [存储（C-STORE）](/zh/gonetdicom/examples/storage) <span id="storage"></span>
- [验证（C-ECHO）](/zh/gonetdicom/examples/verification) <span id="verification"></span>

N 类服务——显示系统管理、MPPS、打印管理——仓库里还没有对应的示例程序，所以这里没有可指的东西。DIMSE-N 调用本身写在 [SCU](/zh/gonetdicom/scu) 页面。

## DICOMweb {#dicomweb}

运行 HTTP 存储、查询和检索示例。

```bash
go run ./examples/dicomweb
```

[DICOMweb](/zh/gonetdicom/dicomweb)
