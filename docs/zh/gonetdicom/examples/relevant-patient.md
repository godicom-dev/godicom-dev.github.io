# 相关患者信息查询

选择相关患者信息 SOP Class，并按该服务构造查询标识符。SCP 通过同一模型上的 `OnCFind` 处理查询。

```go
matches, err := assoc.CFind(ctx, ae.FindRequest{
    QueryModel:     ae.GeneralRelevantPatientInformationQuery,
    IdentifierData: identifier,
})
```

[关联协商](../associations) · [服务端处理函数](../scp)
