# Relevant Patient Information Query

Select the relevant-patient SOP class and build the identifier for that service. On the SCP, use `OnCFind` for the same model.

```go
matches, err := assoc.CFind(ctx, ae.FindRequest{
    QueryModel:     ae.GeneralRelevantPatientInformationQuery,
    IdentifierData: identifier,
})
```

[Association negotiation](../associations) · [Server handlers](../scp)
