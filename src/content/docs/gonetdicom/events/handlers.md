---
title: "Handlers"
---

A handler is a function on `ae.ServerConfig`. It runs on the association's own
goroutine, one message at a time, and it is expected to return rather than to
outlive the association. Everything else in this page follows from those two
facts.

## Why an iterator {#iterator}

The C-FIND, C-GET and C-MOVE handlers return `iter.Seq2` rather than a slice. The
reason is not style: a slice is a promise that the whole answer exists, and for a
query over an archive that promise is a memory leak with a progress bar.

```go
OnCFind: func(ctx context.Context, req ae.FindRequest) iter.Seq2[ae.FindMatch, error] {
	return func(yield func(ae.FindMatch, error) bool) {
		for hit := range archive.Query(ctx, req.IdentifierData) {
			if !yield(ae.FindMatch{Status: status.Pending, Identifier: hit}, nil) {
				return // the peer stopped listening
			}
		}
	}
}
```

`iter.Seq2[V, E]` is `func(yield func(V, E) bool)`, which is Go's spelling of a
generator: the body runs while the framework ranges, one item at a time, and
`yield` returning false is the handler's cue to return. Three properties fall out
and none of them had to be built:

- **Back-pressure.** The framework encodes and writes before it asks for the next
  item, so the handler cannot outrun the socket. A channel would need a buffer,
  and the buffer size would become a tuning knob and a leak vector.
- **Cancellation.** The framework stops ranging when the peer cancels or the
  association ends, and the handler returns at its next `yield`. There is no
  `is_cancelled()` to forget to poll.
- **No goroutine.** The iterator body is called by the consumer, so a handler
  that is never ranged never runs, and nothing is left running when the
  association ends.

## A retrieve yields operations {#operations}

C-GET and C-MOVE return `iter.Seq2[*RetrieveOp, error]`, and each item says what
should happen next: `Plan` (always first), `Store` (perform this C-STORE), or
`Result` (send this response). The framework writes the outcome of a `Store` back
into the same struct before resuming the iterator:

```go
for _, inst := range instances {
	op := &ae.RetrieveOp{Store: &ae.StoreRequest{ /* … */ }}
	if !yield(op, nil) {
		return
	}
	if op.Outcome.Status != status.Success {
		// measured by the framework, read with no lock and no future
	}
}
```

That write-back is what replaces pynetdicom's `event.assoc`. In pynetdicom the
handler calls `event.assoc.send_c_store(...)` and then *tells the framework what
it did*; here the framework performs the store and tells the handler. The
counts in the final response are therefore facts, not claims — which is why
`RetrievePlan.Total` has to be right, and why a handler cannot lie about how many
sub-operations succeeded.

`Plan.Total == 0` means "nothing to do": the operation answers Success with zero
counts, and the iterator is not asked for anything else.

## The plan is a protocol requirement {#plan}

A Pending response carries Number of Remaining Sub-operations, and the final one
carries all four counts with a sum PS3.4 requires to be consistent. Neither can be
written truthfully without knowing the total up front, which is why the first
item is a `Plan` and why returning a `Store` first is an error rather than a
shorthand.

C-MOVE's plan carries two more things, both because its stores run on a **second**
association: the `Destination`, and the `Contexts` the sub-operations will use.
An A-ASSOCIATE-RQ has to list every presentation context before the first
C-STORE can be proposed, so the list cannot be discovered while the iterator
runs. That is the one place a slice could do something an iterator cannot.

## Cancellation is a cause {#cancel}

Every handler gets a `context.Context`, and the framework cancels it with a cause
when the operation stops:

| What happened | `context.Cause(ctx)` |
|---|---|
| the peer sent C-CANCEL | `ae.ErrPeerCancelled` |
| the peer released the association | `ae.ErrPeerReleased` |
| the server is shutting down | `context.Canceled` |
| a deadline expired | `context.DeadlineExceeded` |

That is more than a boolean can say: "the viewer pressed cancel" and "we are
shutting down" want different cleanup. The limit is worth stating plainly — the
cause is observed at the **item boundary**, because that is the only place the
framework runs. A handler blocked inside one long call is not interrupted by the
cancel; only shutdown reaches it, through the association's own context. Design
handlers so that the unit of work between two `yield`s is small.

## Errors and statuses {#errors}

`yield(zero, err)` reports failure, and the framework answers with the service's
processing-failure code: `0xC311` for C-FIND, `0xC411` for C-GET, `0xC511` for
C-MOVE. The same table pynetdicom uses, and it keeps the rest of the arithmetic:

| Condition | Status |
|---|---|
| an identifier that will not encode | `0xC312` |
| more than 65535 sub-operations on C-GET | `0xC416` |
| a destination this SCP does not know | `0xA801` |
| a store failed although the handler said Success | `0xB000` + Failed SOP Instance UID List |

The last row is the measurement paying off: `0xB000` and the failed-instance list
are produced from the C-STORE statuses the framework actually received, so a
handler cannot accidentally report a clean retrieval when one instance was
refused.

## A panic is not an error path {#panic}

Handlers signal expected failures by returning a status or an error. A panic is
caught at the association boundary — one `recover` per association, not one per
handler — logged with its stack, and answered with A-ABORT. The association dies,
the server keeps serving other peers, and the peer is told the association is
over rather than left waiting.

That is deliberate: panicking through a status code would merge "my code is
broken" and "this request cannot be served" into one signal, and Go keeps those
apart. If a request is unanswerable, return an error.

## Rules that keep it cheap {#cost}

- **Do not retain the dataset.** `StoreEvent`'s body is single-use: `Stream`,
  `Bytes` and `Decode` consume it, and anything unread is discarded when the
  handler returns. Copy what you need, or write it out with `io.Copy`.
- **Do not buffer what you can stream.** For an outgoing store, `StoreRequest.Source`
  supplies the bytes from a file or a reader, and the length is mandatory because
  a PDV's length is explicit on the wire. `ae.FileSource` is the archive case: a
  Part 10 file minus its preamble and file meta group *is* the dataset.
- **Do not block forever.** The handler holds the association; there is no second
  goroutine reading it, so a handler waiting on something that never happens
  takes the association down with it.
- **Do not start goroutines that outlive the handler.** They will outlive the
  association too, and nothing will cancel them.

## Migrating an eager handler {#migrating}

A handler that already has the whole answer keeps working through the adapters:

```go
OnCFind: ae.FindMatches(matches),          // []FindMatch -> FindHandler
OnCGet:  ae.PlannedGet(getPlan),           // GetPlan     -> GetHandler
OnCMove: ae.PlannedMove(movePlan),         // MovePlan    -> MoveHandler
```

`ae.FindSeq` and `ae.PlannedOps` are the same idea one level down, for a handler
that wants to yield a list as one step of a larger iterator. The migration is one
line, and the eager version's memory profile comes back with it — which is the
honest trade: the contract does not force streaming, it only makes it possible.

## See also {#see-also}

- [Event types](/gonetdicom/events/types) — the request and result structs each handler receives
- [SCP — serving](/gonetdicom/scp) — configuring the server these handlers live in
- [Association](/gonetdicom/concepts/association) — why one operation at a time is the protocol
