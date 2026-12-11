---
title: "Event types"
---

A server is a set of handlers, one per kind of request it is willing to answer.
This page is the catalogue: what arrives, in what shape, and what you hand back.

## The whole set {#the-set}

| `ServerConfig` field | Handler | You return |
|---|---|---|
| `Admit` | `func(ctx, AssocInfo) (release func(), err error)` | whether the association may proceed |
| `OnUserIdentity` | `func(ctx, pdu.UserIdentityRQ) (ok bool, response []byte)` | whether the identity is acceptable |
| `OnCStore` | `func(ctx, StoreEvent) uint16` | a DIMSE status |
| `OnCFind` | `func(ctx, FindRequest) iter.Seq2[FindMatch, error]` | an iterator of matches |
| `OnCGet` | `func(ctx, GetRequest) iter.Seq2[*RetrieveOp, error]` | an iterator of operations |
| `OnCMove` | `func(ctx, MoveRequest) iter.Seq2[*RetrieveOp, error]` | an iterator of operations |
| `OnNAction` | `func(ctx, ActionRequest) (ActionResult, *EventReportRequest)` | a result, plus an optional report to push back |
| `OnNEventReport` | `func(ctx, EventReportRequest) uint16` | a DIMSE status |
| `OnNGet` | `func(ctx, NGetRequest) NGetResult` | a result |
| `OnNSet` | `func(ctx, SetRequest) SetResult` | a result |
| `OnNCreate` | `func(ctx, CreateRequest) CreateResult` | a result |
| `OnNDelete` | `func(ctx, DeleteRequest) DeleteResult` | a result |

The first two run during negotiation, before any DIMSE message; the rest run once
per request, on the association's own goroutine. `Admit` and `OnUserIdentity` are
covered in [negotiation](/gonetdicom/presentation/negotiation#hooks); the DIMSE handlers
are what the rest of this page is about.

## Requests: bytes and a decoded copy {#requests}

Every request that carries a dataset offers it twice: the encoded bytes, and a
decoded `*godicom.Dataset`. The decoded form wins when both are set, because a
handler that builds one has already made the choice.

```go
type FindRequest struct {
	QueryModel     string // the affected SOP Class UID — the information model
	Identifier     []byte
	IdentifierData *godicom.Dataset // takes precedence
	Priority       uint16
	MessageID      uint16
}
```

`MessageID` is worth knowing about: zero means "allocate one", and a non-zero
value is how another goroutine can C-CANCEL this operation by id while it is
running. On the SCP side it is the id the peer chose, which is what a C-CANCEL
will refer to.

## C-STORE: a body you read once {#c-store}

`StoreEvent` is the only handler input that is **single-use**. The dataset is not
read before the handler runs, and it was never assembled into one buffer: it
arrives one P-DATA fragment at a time, so a 500 MB store costs one fragment of
memory for as long as the handler keeps up.

```go
OnCStore: func(ctx context.Context, ev ae.StoreEvent) uint16 {
	if err := saveToDisk(ev.AffectedSOPInstanceUID, ev.Stream()); err != nil {
		return status.OutOfResources
	}
	return status.Success
}
```

`Stream()` gives an `io.Reader` and is what a large instance should use;
`Bytes()` drains to memory; `Decode()` parses with the negotiated syntax and
returns the error instead of hiding it. All three consume the body, and reading
after the handler returns is not possible — whatever is left unread is discarded
by the framework before the response goes out.

`FileMeta` is the Part 10 meta information when the peer sent one (it may not), and
`TransferSyntax` is the syntax of the context the store arrived on — not a
statement about the bytes, which the peer may have got wrong.

## C-FIND: matches, then a final response {#c-find}

A match has to say it is a match:

```go
yield(ae.FindMatch{Status: status.Pending, Identifier: ds}, nil)
```

`Status` zero is `Success`, which is **terminal**. A handler that yields matches
without setting `Status` ends the query on the first one, and the peer sees a
successful query with no results. The SCP cannot infer the intent, because
"Pending with a dataset" and "Success" are different answers, not two spellings
of one.

Returning without a terminal response ends the operation with Success — the same
thing pynetdicom does when the generator is exhausted.

## C-GET and C-MOVE: a plan, then operations {#retrieve}

Both are served by one iterator of `*RetrieveOp`, and the first item must be a
`Plan`:

```go
OnCGet: func(ctx context.Context, req ae.GetRequest) iter.Seq2[*ae.RetrieveOp, error] {
	return func(yield func(*ae.RetrieveOp, error) bool) {
		instances := archive.Find(ctx, req.IdentifierData)
		if !yield(&ae.RetrieveOp{Plan: &ae.RetrievePlan{Total: len(instances)}}, nil) {
			return
		}
		for _, inst := range instances {
			op := &ae.RetrieveOp{Store: &ae.StoreRequest{
				AffectedSOPClassUID:    inst.SOPClassUID,
				AffectedSOPInstanceUID: inst.SOPInstanceUID,
				Source:                 inst,
			}}
			if !yield(op, nil) {
				return
			}
			if op.Outcome.Status != status.Success {
				// the framework performed this store and reports what happened
			}
		}
	}
}
```

`Total` is not a convenience: a Pending response carries Number of Remaining
Sub-operations and the final one carries all four counts, and PS3.4 requires them
to agree — which cannot be written truthfully without knowing the total up front.

A C-MOVE `Plan` also carries `Destination` and `Contexts`. The destination is
needed before the first store because the sub-operations run on a second
association; the contexts are needed for the same reason, since an
A-ASSOCIATE-RQ has to name every presentation context before the first C-STORE
can be proposed.

`Outcome` is written by the framework before `yield` returns, so the handler
reads the real C-STORE status on its own goroutine with no lock and no future.
That write-back is what replaces pynetdicom's association handle.

## The N-services {#n-services}

The normalised services are one request and one response, so a handler returns
the response rather than just a status:

```go
OnNAction: func(ctx context.Context, req ae.ActionRequest) (ae.ActionResult, *ae.EventReportRequest) {
	// ... commit to storage ...
	return ae.ActionResult{Status: status.Success, ActionTypeID: req.ActionTypeID}, nil
}
```

The second return value is the Storage Commitment push: a non-nil
`*EventReportRequest` is sent back on the same association after the N-ACTION-RSP.
That is the one place a handler causes a message it was not asked for, and it is
the whole reason `OnNAction` returns two values.

## The association, as a value {#assoc-info}

No handler receives the `*Association` — a deliberate absence, since a handler
that could read the socket could break the one-operation-at-a-time rule. What it
gets instead is `ae.AssocInfo` on the context:

```go
info, ok := ae.AssocFromContext(ctx)
if !ok {
	return status.ProcessingFailure // untrusted: no identity to audit
}
log.Printf("C-STORE %s from %s at %s", ev.AffectedSOPInstanceUID,
	info.CallingAETitle, info.RemoteAddr)
```

The fields are the association-level ones (`CallingAETitle`, `CalledAETitle`,
`RemoteAddr`, `RemoteImplementationClassUID`, `AsyncOperationsWindow`) plus, per
message, `AbstractSyntax`, `PresentationContextID` and `TransferSyntax`. An absent
value is safe to treat as untrusted: a handler authenticating its peer should
reject when the lookup fails.

## Errors become statuses {#errors}

An iterator's `yield(zero, err)` is the handler reporting failure, and the
framework answers with the service's processing-failure code:

| Service | Handler error becomes |
|---|---|
| C-FIND | `0xC311` (unable to process) |
| C-GET | `0xC411` |
| C-MOVE | `0xC511` |

C-STORE has no iterator: you return the status yourself, and `0xC211` (cannot
understand) is what pynetdicom answers when a store handler raises.

An identifier that fails `IdentifierValidator` never reaches the handler at all —
it is answered `0xA900` before dispatch, which is the SCP's obligation under
PS3.4 and not something each handler should reimplement.

## See also {#see-also}

- [Handlers](/gonetdicom/events/handlers) — the contract these types are used under
- [SCP — serving](/gonetdicom/scp) — how a server is configured and run
- [The information model](/gonetdicom/concepts/information-model) — what `QueryModel` names
