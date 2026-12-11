---
title: "Tutorial: write an SCP"
---

A service class provider is a listener plus a set of handlers. This tutorial
builds one that stores instances, answers a query, and can be stopped cleanly —
the three things a real archive endpoint does before anything else matters.

Every snippet is from a program under `examples/` that runs; the examples start
both ends in one process so you can watch the association happen.

## 1. Listen and serve {#serve}

```go
func main() {
	ctx, stop := signal.NotifyContext(context.Background(), os.Interrupt)
	defer stop()

	ln, err := net.Listen("tcp", ":11112")
	if err != nil {
		log.Fatal(err)
	}

	err = ae.Serve(ctx, ln, ae.ServerConfig{
		AETitle: "MY_SCP",
	})
	log.Printf("serve: %v", err)
}
```

`AETitle` is the name this endpoint answers to. A peer that sends a different
Called AE Title is rejected with called-AE-title-not-recognized — unless you add
that title to `AlternativeAETitles` or set `AllowAnyCalledAETitle`, and the latter
is worth avoiding: a peer pointed at the wrong service has no other way to notice.

`Serve` blocks. Cancelling `ctx` closes the listener and every association still
running, and `Serve` returns only after the last handler has returned — so the
`log.Printf` after it runs against a quiet server, which is the point of writing
it that way instead of `select {}`.

## 2. Decide what you accept {#accept}

An SCP that accepts nothing negotiates nothing. Two ways to say what you take:

```go
// Flat: these classes, each with the same syntax list.
cfg.AcceptedAbstractSyntaxes = ae.AllStorageSOPClasses

// Per class: parse CT, forward everything else untouched.
cfg.AcceptedContexts = []ae.PresentationContext{
	{AbstractSyntax: string(uid.CTImageStorage), TransferSyntaxes: []string{pdu.ImplicitVRLittleEndian}},
	{AbstractSyntax: "*", TransferSyntaxes: []string{"*"}},
}
```

Verification is accepted whatever you write, because C-ECHO is how a peer checks
that it reached the endpoint it meant. A class you do not list is answered with
result 3 and the association continues; a class you list with syntaxes that do not
intersect the request is answered with result 4.

Be careful with `"*"`: it promises to accept encodings you may not be able to
read. It is right for a pass-through SCP and wrong for a handler that calls
`Decode`.

## 3. Store: the handler that must not lie {#store}

```go
OnCStore: func(_ context.Context, ev ae.StoreEvent) uint16 {
	f, err := os.Create(filepath.Join(dir, ev.AffectedSOPInstanceUID+".dcm"))
	if err != nil {
		return dcmstatus.OutOfResources
	}
	defer func() { _ = f.Close() }()

	if _, err := io.Copy(f, ev.Stream()); err != nil {
		return dcmstatus.OutOfResources
	}
	return dcmstatus.Success
},
```

`ev.Stream()` is the dataset as it arrives, so `io.Copy` moves an instance of any
size through a fixed buffer. `ev.Bytes()` is for a small dataset that a decoder
needs contiguous; `ev.Decode()` parses with the negotiated syntax and returns the
error rather than hiding it. The body is single-use — whatever you leave unread is
discarded when the handler returns.

The status you return is the whole answer to the peer. `Success` means "I have
this instance now", and it must not be a guess: return `OutOfResources` when the
write failed, and the sender will know to retry rather than assume the archive has
it.

**A nil handler answers Success.** If you accept a class in
`AcceptedAbstractSyntaxes` but leave `OnCStore` unset, every instance in it is
acknowledged and thrown away. That default is the reason to configure the two
lists together rather than copying one from an example.

## 4. Query: C-FIND {#find}

```go
OnCFind: func(ctx context.Context, req ae.FindRequest) iter.Seq2[ae.FindMatch, error] {
	return func(yield func(ae.FindMatch, error) bool) {
		rows, err := archive.Search(ctx, req.IdentifierData)
		if err != nil {
			yield(ae.FindMatch{}, err) // becomes 0xC311
			return
		}
		for rows.Next() {
			ds := rows.Dataset()
			if !yield(ae.FindMatch{Status: dcmstatus.Pending, Identifier: ds}, nil) {
				return // the peer stopped listening
			}
		}
	}
},
```

Two rules decide whether this works:

- **A match must be `Pending`.** Status zero is `Success`, which is terminal, so a
  handler that forgets it ends the query on the first match and the peer sees zero
  results.
- **Returning without a terminal response means Success.** That is what you want
  after the loop.

The iterator is what makes a database cursor a legal implementation: the framework
writes each response before asking for the next item, so the result set never
exists as a whole, and a `yield` that returns false is your cue to stop — a
C-CANCEL or a released association arrives exactly there.

Before any of this, `IdentifierValidator` can refuse a malformed identifier with
`0xA900`. `ae.QueryModelValidator` checks the level and, for C-MOVE and C-GET, that
the unique key is present:

```go
cfg.IdentifierValidator = ae.QueryModelValidator(ae.LevelStudy, ae.LevelSeries, ae.LevelImage)
```

## 5. Retrieval {#retrieve}

C-GET stores on the association it is serving, so it needs the SCU role for the
storage classes:

```go
RoleSelections: []pdu.RoleSelection{
	ae.BuildRole(string(uid.CTImageStorage), true, true),
},
OnCGet: func(ctx context.Context, req ae.GetRequest) iter.Seq2[*ae.RetrieveOp, error] {
	return func(yield func(*ae.RetrieveOp, error) bool) {
		found := archive.Find(ctx, req.IdentifierData)
		if !yield(&ae.RetrieveOp{Plan: &ae.RetrievePlan{Total: len(found)}}, nil) {
			return
		}
		for _, inst := range found {
			op := &ae.RetrieveOp{Store: &ae.StoreRequest{
				AffectedSOPClassUID:    inst.SOPClassUID,
				AffectedSOPInstanceUID: inst.SOPInstanceUID,
				Source:                 inst,
			}}
			if !yield(op, nil) {
				return
			}
			// op.Outcome.Status is what the peer answered, measured here
		}
	}
},
```

C-MOVE differs in two places: the stores go to a **second** association, and the
plan therefore has to name the destination and the contexts before the first
C-STORE can go out:

```go
OnCMove: func(ctx context.Context, req ae.MoveRequest) iter.Seq2[*ae.RetrieveOp, error] {
	return func(yield func(*ae.RetrieveOp, error) bool) {
		stores := archive.Stores(ctx, req.IdentifierData)
		plan := &ae.RetrievePlan{
			Total:  len(stores),
			// Destination from MoveDestinations, or looked up per request.
			Contexts: ae.StoreContexts(stores),
		}
		if !yield(&ae.RetrieveOp{Plan: plan}, nil) {
			return
		}
		for i := range stores {
			if !yield(&ae.RetrieveOp{Store: &stores[i]}, nil) {
				return
			}
		}
	}
},
```

`ServerConfig.MoveDestinations` maps an AE title to an address, which is what the
request's Move Destination is resolved against; a destination that is not there is
answered `0xA801`. A handler that looks endpoints up itself sets
`Plan.Destination` instead.

## 6. The normalised services {#n-services}

N-ACTION is one request and one response, plus the option of pushing something
back on the same association:

```go
OnNAction: func(ctx context.Context, req ae.ActionRequest) (ae.ActionResult, *ae.EventReportRequest) {
	// Storage Commitment: verify the instances, then report
	return ae.ActionResult{Status: dcmstatus.Success, ActionTypeID: req.ActionTypeID},
		&ae.EventReportRequest{
			AffectedSOPClassUID:    req.RequestedSOPClassUID,
			AffectedSOPInstanceUID: req.RequestedSOPInstanceUID,
			EventTypeID:            1,
			EventInformationData:   report,
		}
}
```

A non-nil second value is sent as N-EVENT-REPORT after the N-ACTION-RSP. That is
the one place a handler causes a message it was not asked for; the alternative,
dialing a separate association, is `AsyncDestination`.

## 7. Guard it {#guarding}

Nothing above stops a peer from associating at will. Four settings do:

```go
cfg := ae.ServerConfig{
	AETitle:                   "MY_SCP",
	MaxConcurrentAssociations: 64,   // transient RJ (local-limit-exceeded) past this
	MaxDatasetSize:            512 << 20, // one message, command plus dataset
	HandshakeTimeout:          30 * time.Second, // defaults to a real value; ≤0 disables
	IdleTimeout:               2 * time.Minute,  // per read/write, 0 = no limit
	Admit: func(ctx context.Context, info ae.AssocInfo) (func(), error) {
		if !quota.Take(info.CallingAETitle) {
			return nil, ae.RejectLocalLimit(fmt.Errorf("quota for %s", info.CallingAETitle))
		}
		return func() { quota.Put(info.CallingAETitle) }, nil
	},
}
```

`Admit` runs during negotiation, so its rejection is an A-ASSOCIATE-RJ the peer can
act on. `MaxDatasetSize` is a hard ceiling rather than a status: a message over it
ends the association, because there is no DIMSE status that means "too big".
`RequiredCallingAETitles` narrows who may address you at all, and it is a claim
about identity rather than proof — pair it with `OnUserIdentity` or TLS when the
difference matters.

## 8. Run it as a service {#operating}

`ae.Serve` has no handle: once started, the only way to stop it is the context.
When you need to ask questions about associations, hold a `*Server`:

```go
srv := ae.NewServer(cfg)
go func() { _ = srv.Serve(ctx, ln) }()

for _, a := range srv.Associations() {
	log.Printf("%s: %s", a.RemoteAddr(), a.Info().CallingAETitle)
}
```

An association enters that registry when its connection is accepted and leaves
when the connection is done, so a drained registry means every handler has
returned — the right moment to close a database, flush a queue, or exit. Cancelling
the context and waiting for `Serve` to return gives the same guarantee.

## The whole program {#whole-program}

Assembled and compiled as one file. `go run . -dir /var/lib/dicom` starts a
Storage SCP that answers C-ECHO, accepts every storage class, and writes each
instance atomically:

```go
// Command scpserver runs a Storage SCP that writes every instance it receives to
// a directory, and stops cleanly on interrupt.
package main

import (
	"context"
	"flag"
	"io"
	"log"
	"net"
	"os"
	"os/signal"
	"path/filepath"

	"github.com/godicom-dev/gonetdicom/ae"
	dcmstatus "github.com/godicom-dev/gonetdicom/status"
)

func main() {
	addr := flag.String("addr", ":11112", "listen address")
	aet := flag.String("aet", "MY_SCP", "AE title this SCP answers to")
	dir := flag.String("dir", ".", "directory to write instances into")
	flag.Parse()

	if err := os.MkdirAll(*dir, 0o755); err != nil {
		log.Fatal(err)
	}

	ctx, stop := signal.NotifyContext(context.Background(), os.Interrupt)
	defer stop()

	ln, err := net.Listen("tcp", *addr)
	if err != nil {
		log.Fatal(err)
	}
	log.Printf("%s listening on %s, writing to %s", *aet, ln.Addr(), *dir)

	srv := ae.NewServer(ae.ServerConfig{
		AETitle:                  *aet,
		AcceptedAbstractSyntaxes: ae.AllStorageSOPClasses,
		OnCStore: func(_ context.Context, ev ae.StoreEvent) uint16 {
			// Write to a temporary name and rename, so an interrupted store
			// never leaves a half instance that looks complete.
			final := filepath.Join(*dir, ev.AffectedSOPInstanceUID+".dcm")
			f, err := os.CreateTemp(*dir, "store-*")
			if err != nil {
				log.Printf("store %s: %v", ev.AffectedSOPInstanceUID, err)
				return dcmstatus.OutOfResources
			}
			n, err := io.Copy(f, ev.Stream())
			cerr := f.Close()
			if err != nil || cerr != nil {
				_ = os.Remove(f.Name())
				log.Printf("store %s: %v", ev.AffectedSOPInstanceUID, err)
				return dcmstatus.OutOfResources
			}
			if err := os.Rename(f.Name(), final); err != nil {
				_ = os.Remove(f.Name())
				log.Printf("store %s: %v", ev.AffectedSOPInstanceUID, err)
				return dcmstatus.OutOfResources
			}
			log.Printf("stored %s (%d bytes, %s)", filepath.Base(final), n, ev.TransferSyntax)
			return dcmstatus.Success
		},
	})

	if err := srv.Serve(ctx, ln); err != nil {
		log.Fatalf("serve: %v", err)
	}
	// Serve has returned, so every handler has returned too.
	log.Printf("stopped, %d association(s) still registered", len(srv.Associations()))
}
```

Two habits in that file are worth copying: the store writes to a temporary name
and renames, so a failure cannot leave a half instance that looks complete; and
the last line is a statement about the shutdown, because `Serve` returning means
the registry it drained is really empty.

## Where to go next {#next}

- [Tutorial: write an SCU](/gonetdicom/tutorials/create-scu) — the client side of everything above
- [Handlers](/gonetdicom/events/handlers) — the contract these iterators follow
- [Event types](/gonetdicom/events/types) — every request struct and the status each returns
- [SCP reference](/gonetdicom/scp) — the full configuration surface
