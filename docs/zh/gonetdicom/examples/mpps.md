# 设备已执行步骤管理（MPPS）

用 N-CREATE 创建 MPPS 实例，检查结果后随检查进展用 N-SET 更新同一实例。`attributes` 是应用为本次检查填写的 MPPS 数据集。SCP 实现 `OnNCreate` 和 `OnNSet`。

```go
result, err := assoc.NCreate(ctx, ae.CreateRequest{
    AffectedSOPClassUID:    string(uid.ModalityPerformedProcedureStep),
    AffectedSOPInstanceUID: instanceUID,
    AttributeListData:      attributes,
})
```

[关联协商](../associations) · [服务端处理函数](../scp)
