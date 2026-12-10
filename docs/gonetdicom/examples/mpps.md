# Modality Performed Procedure Step Management

Create an MPPS instance using N-CREATE. Update the same instance with N-SET as the procedure progresses. `attributes` is the MPPS dataset populated for the procedure. SCP applications supply `OnNCreate` and `OnNSet`.

```go
result, err := assoc.NCreate(ctx, ae.CreateRequest{
    AffectedSOPClassUID:    string(uid.ModalityPerformedProcedureStep),
    AffectedSOPInstanceUID: instanceUID,
    AttributeListData:      attributes,
})
```

[Association negotiation](../associations) · [Server handlers](../scp)
