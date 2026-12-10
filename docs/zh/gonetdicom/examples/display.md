# 显示系统管理

协商 Display System 后，对其已知实例发出 N-GET。SCP 通过 `OnNGet` 返回显示设备属性。

```go
result, err := assoc.NGet(ctx, ae.NGetRequest{
    RequestedSOPClassUID:    string(uid.DisplaySystem),
    RequestedSOPInstanceUID: string(uid.DisplaySystemInstance),
})
```

[关联协商](../associations) · [服务端处理函数](../scp)
