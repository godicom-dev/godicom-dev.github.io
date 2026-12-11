---
title: "Associations"
---

An association is a DICOM conversation: a TCP connection that has agreed on who
is talking to whom, which services it may carry, and in what encoding — then
stays open for as many operations as both sides want, and ends with a handshake
rather than a closed socket.

## What an association is {#what-an-association-is}

Between the socket and the DIMSE messages sits ACSE, the association control
service element, and it does three things in one round trip: it names the two
Application Entities, it proposes presentation contexts and records which were
accepted, and it negotiates the items that shape the rest of the session (maximum
PDU length, role selection, user identity, asynchronous operations).

Everything that makes DICOM efficient depends on this: a worklist query, twenty
C-STOREs and a C-MOVE all travel on one association, paying the handshake once.
It is also why an association is a poor place to be stateless — the negotiated
contexts are the vocabulary the rest of the conversation is limited to.

## Requestor and acceptor {#requestor-and-acceptor}

The two ends have different code because they have different jobs.

The requestor calls `ae.Dial`, which sends A-ASSOCIATE-RQ, reads the answer, and
returns an `*ae.Association` or an error. The acceptor answers a connection: with
`ae.Serve` it accepts connections from a listener and answers each one, or with
`ae.AcceptFromConn` it answers a connection it already has — a TLS-terminated
socket, or a test.

Roles are per context, not per association. `AcceptedContext.AsSCU` and `AsSCP`
say what this end may do on that context, and both can be true when role
selection was negotiated (see [presentation contexts](/gonetdicom/concepts/presentation-contexts)).

## The lifecycle {#the-lifecycle}

```go
ctx, cancel := context.WithTimeout(context.Background(), 30*time.Second)
defer cancel()

assoc, err := ae.Dial(ctx, ae.Config{AETitle: "STORESCU"}, "127.0.0.1:11112", "ANY-SCP")
if err != nil {
	return err // the handshake failed: nothing was established
}
defer assoc.Close()

if err := assoc.CEcho(ctx); err != nil {
	return err
}
if err := assoc.Release(ctx); err != nil {
	return err
}
return nil
```

Four calls end an association, and they mean different things:

| Call | Sends | Use it when |
|---|---|---|
| `Release(ctx)` | A-RELEASE-RQ, waits for A-RELEASE-RP | the work is done — this is the only polite ending |
| `Abort()` | A-ABORT | the conversation has to stop now, and the peer should discard state |
| `Close()` | nothing | the socket is all you want to close (after a release, or in `defer`) |

`Release` is also a promise: PS3.8 7.2.2 says a requestor must not issue anything
but A-ABORT once it has asked to release. gonetdicom enforces that from the other
side — `Release` fails with `ae.ErrOperationInFlight` if an operation is still
waiting for its answer, rather than sending a release over a live request.

## Ending one, and what you see {#ending-one}

An association can end four ways that are not "you finished". Each has its own
error, because the recovery differs:

| Error | Cause | What to do |
|---|---|---|
| `ae.ErrRejected` | peer sent A-ASSOCIATE-RJ | read the result/source/reason in the message; usually a policy or identity mismatch |
| `ae.ErrAborted` | peer sent A-ABORT | the peer gave up; anything in flight is lost |
| `ae.ErrReleased` | peer released while a request was outstanding | the release was honoured, and the waiting operation reports this instead of an answer that will never come |
| `ae.ErrIdleTimeout` | no PDU within `Config.IdleTimeout` | the wait was bounded, not the association: the socket is untouched, so the next call can still read |

`ErrIdleTimeout` is the one worth understanding. It is a bound on the wait, not a
verdict: the read side owns the PDU it was in the middle of, so the stream stays
framed and whatever the peer eventually sends can be read by the next call — or
skipped by `Release`.

## One operation at a time {#one-operation-at-a-time}

An `*ae.Association` carries one DIMSE operation at a time. Each method sends its
request and then reads responses until the final one, so two of them running at
once would interleave PDUs on one connection and neither end could match an
answer to a request. Asking for a second one fails with `ae.ErrOperationInFlight`
and names the operation that holds the association.

Parallel work needs parallel associations. This is not a limitation of the
implementation but of the protocol: the asynchronous operations window exists to
relax it, and gonetdicom answers the window with 1/1 because the dispatch loop
serves one message at a time — promising more would be a lie in the
A-ASSOCIATE-AC.

Three calls are deliberate exceptions, all safe from another goroutine, because
all three exist to reach an operation that is already blocked: `CCancel`,
`Abort` and `Close`.

## Serving many {#serving-many}

`ae.Serve(ctx, ln, cfg)` is the whole SCP for most programs and has no handle. The
moment you need to operate one — "who is connected", "cut that peer off", "wait
for the last handler before closing the database" — hold an `ae.Server` instead:

```go
ctx, cancel := context.WithCancel(context.Background())
srv := ae.NewServer(cfg)
go srv.Serve(ctx, ln)

// Who is connected right now.
for _, a := range srv.Associations() {
	log.Printf("%s: %s", a.RemoteAddr(), a.Info().CallingAETitle)
}

// Stop: closes the listener and every association, and Serve returns only
// after the last handler has returned.
cancel()
```

A `*Server` keeps a registry of the associations it is serving, which is what
`srv.Associations()` reads. Cancelling the context passed to `Serve` closes the
listener and every association still running, and `Serve` returns only after the
last association goroutine has ended — the counterpart of `net/http`'s
`Shutdown`, and the reason to hold the server rather than call the package-level
function.

## See also {#see-also}

- [Application entities](/gonetdicom/concepts/application-entity) — the two titles in the request
- [Presentation contexts](/gonetdicom/concepts/presentation-contexts) — what the handshake negotiates
- [SCU](/gonetdicom/scu) and [SCP](/gonetdicom/scp) — both ends in code
