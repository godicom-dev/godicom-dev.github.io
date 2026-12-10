# Display System Management

Negotiate Display System and issue N-GET for its well-known instance. On the SCP, implement `OnNGet` to supply the display attributes.

```go
result, err := assoc.NGet(ctx, ae.NGetRequest{
    RequestedSOPClassUID:    string(uid.DisplaySystem),
    RequestedSOPInstanceUID: string(uid.DisplaySystemInstance),
})
```

[Association negotiation](../associations) · [Server handlers](../scp)
