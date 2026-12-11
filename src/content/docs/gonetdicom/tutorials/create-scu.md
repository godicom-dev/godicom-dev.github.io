---
title: "Tutorial: write an SCU"
---

This walks from an empty `main.go` to a service class user that can ask a peer
whether it is alive, query it, and send it an instance. Every snippet is
excerpted from a program in `examples/` that runs — the whole point of those
examples is that both ends of the association start in one process, so you can
follow along without a second machine.

The stages build on each other. If you only need the first one, stop after it:
a working C-ECHO already proves the AE title, the address, and the firewall.

## 1. Dial, echo, release {#echo}

```go
func main() {
	ctx, stop := signal.NotifyContext(context.Background(), os.Interrupt)
	defer stop()

	assoc, err := ae.Dial(ctx, ae.Config{AETitle: "MY_SCU"}, "pacs.example:11112", "PACS")
	if err != nil {
		log.Fatalf("dial: %v", err)
	}
	defer func() { _ = assoc.Release(context.Background()) }()

	if err := assoc.CEcho(ctx); err != nil {
		log.Fatalf("C-ECHO: %v", err)
	}
	fmt.Println("ok")
}
```

Four things are worth naming, because each one is a decision you are making:

- **`AETitle` is you**, the calling title. It is a claim, not a credential —
  the peer may check it, and this library tells it the truth about what you said.
- **`"PACS"` is the called title.** It has to be the name the peer answers to, or
  the association is rejected with `ae.ErrRejected` and the error says
  called-AE-title-not-recognized.
- **No `PresentationContexts`** means Verification only, which is exactly what
  C-ECHO needs. This is why the first stage is short: nothing else is negotiated.
- **`Release`, not `Close`.** `Release` asks the peer to end the association and
  waits for its answer; `Close` drops the socket. Use `Release` in normal
  operation and `Abort` only when the association is already broken.

`Dial` does the whole handshake, so a successful return means the peer accepted
at least one context. A refused context does not fail the association — see the
next stage.

## 2. Propose a context for the service you want {#contexts}

Every operation except C-ECHO needs a presentation context for its SOP Class —
and for Query/Retrieve, that SOP Class is the **information model**, not the
object type:

```go
const queryModel = ae.StudyRootQueryRetrieveInformationModelFind

cfg := ae.Config{
	AETitle: "MY_SCU",
	PresentationContexts: []ae.PresentationContext{{
		AbstractSyntax:   queryModel,
		TransferSyntaxes: []string{pdu.ImplicitVRLittleEndian},
	}},
}
```

Leaving `ID` zero is fine: `Dial` assigns odd IDs from 1, and an even ID or a
duplicate is an error before anything goes on the wire.

After `Dial` returns, check what you actually got:

```go
for _, c := range assoc.Contexts() {
	log.Printf("accepted: %s in %s (as SCU: %v)", c.AbstractSyntax, c.TransferSyntax, c.AsSCU)
}
for _, r := range assoc.RejectedContexts() {
	log.Printf("refused: %s result %d", r.AbstractSyntax, r.Result)
}
```

Result 3 means the peer does not serve that class; result 4 means it serves the
class but not in any syntax you proposed — and 4 is the one you can fix, by
adding a syntax. If everything was refused, `Dial` returns `*ae.NoContextError`
instead of an association, and the error carries the same list.

## 3. Query: C-FIND {#find}

The identifier is a `*godicom.Dataset` whose attributes are the query: return
keys with an empty value, matching keys with the value you want.

```go
query := godicom.NewDataset()
query.Set(godicom.NewDataElement(godicom.MustTag("QueryRetrieveLevel"), godicom.VRCS, "STUDY"))
query.Set(godicom.NewDataElement(godicom.MustTag("PatientName"), godicom.VRPN, "DOE^JOHN"))
query.Set(godicom.NewDataElement(godicom.MustTag("StudyInstanceUID"), godicom.VRUI, ""))

matches, err := assoc.CFind(ctx, ae.FindRequest{
	QueryModel:     queryModel,
	IdentifierData: query,
})
if err != nil {
	return err
}
for _, m := range matches {
	if m.Identifier == nil {
		continue // the terminal response carries counts, not an identifier
	}
	name, _ := m.Identifier.GetString(godicom.MustTag("PatientName"))
	uid, _ := m.Identifier.GetString(godicom.MustTag("StudyInstanceUID"))
	fmt.Printf("%-20s %s\n", name, uid)
}
```

Two details that cost people an afternoon:

- **`QueryRetrieveLevel` is mandatory.** Without it the SCP answers `0xA900` and
  a handler that does not validate would have to guess what you meant.
- **`CFind` collects the whole result set.** That is what makes it convenient and
  what makes it wrong for a query that returns 200,000 studies — the *server*
  streams, the requestor buffers. There is no `CFindSeq` yet; if you need one,
  that is the gap to file.

## 4. Send: C-STORE {#store}

Two ways to supply the dataset, and the difference matters.

**From a `godicom.Dataset`**, where the encoder writes the negotiated syntax:

```go
res, err := assoc.CStore(ctx, ae.StoreRequest{
	AffectedSOPClassUID:    "1.2.840.10008.5.1.4.1.1.7",
	AffectedSOPInstanceUID: sopInstanceUID,
	Data:                   ds,
})
```

**From bytes you already have** — a file, a buffer from another system — where
*you* are stating the syntax:

```go
res, err := assoc.CStore(ctx, ae.StoreRequest{
	AffectedSOPClassUID:    "1.2.840.10008.5.1.4.1.1.7",
	AffectedSOPInstanceUID: sopInstanceUID,
	Source:                 ae.FileSource{Path: path, Offset: 132 + metaLen, Size: size},
	TransferSyntax:         pdu.ImplicitVRLittleEndian,
})
```

`Source` is read as the C-STORE-RQ goes out, so a 500 MB instance never has to be
resident. The length is mandatory because a PDV's length is explicit on the wire.

`TransferSyntax` is checked against the context's negotiated syntax, and a
mismatch is `ae.ErrTransferSyntaxMismatch` rather than a best effort. The reason
is the two little-endian syntaxes: they differ only in whether each element
states its VR, so an acceptor that takes implicit VR as "convertible" and then
receives implicit bytes on an explicit context decodes VRs as data. Passing a
`Dataset` avoids the whole class of bug.

Always look at `res.Status`. A C-STORE that was answered is not a C-STORE that
succeeded:

```go
if res.Status != dcmstatus.Success {
	log.Printf("peer refused %s: 0x%04X", sopInstanceUID, res.Status)
}
```

## 5. Retrieve {#retrieve}

C-GET brings the instances back over the association you already have, which
means it needs **role selection** — the requestor has to be an SCP for the
storage classes during the retrieval:

```go
cfg.RoleSelections = []pdu.RoleSelection{
	ae.BuildRole("1.2.840.10008.5.1.4.1.1.7", true, true),
}
```

That has to be in the `Config` you hand to `Dial`: roles are negotiated with the
association, so setting the field afterwards changes nothing about this one.

and a handler for the inbound stores, on the request itself:

```go
responses, err := assoc.CGet(ctx, ae.GetRequest{
	QueryModel:     ae.StudyRootQueryRetrieveInformationModelGet,
	IdentifierData: query,
	OnCStore: func(_ context.Context, ev ae.StoreEvent) uint16 {
		// ev.Stream() is the instance; io.Copy it somewhere
		return dcmstatus.Success
	},
})
```

C-MOVE does not need roles: the instances go to a third party, and the SCP dials
it. Your side only receives progress responses:

```go
responses, err := assoc.CMove(ctx, ae.MoveRequest{
	QueryModel:      ae.StudyRootQueryRetrieveInformationModelMove,
	MoveDestination: "ARCHIVE", // an AE title the SCP knows
	IdentifierData:  query,
})
for _, r := range responses {
	log.Printf("0x%04X: %d remaining", r.Status, r.SubOperations.Remaining)
}
```

In both cases the final response's `SubOperations` carries the four counts, and a
non-zero `Failed` means some instances did not make it even though the operation
finished.

## 6. Errors and the shape of a session {#errors}

| What you see | What it means |
|---|---|
| `ae.ErrRejected` | the peer said no; the error carries result, source and reason |
| `*ae.NoContextError` | it said no to every context; `Rejected` has the result codes |
| `ae.ErrNoContext` from an operation | this class was not among the accepted contexts |
| `ae.ErrOperationInFlight` | you started a second operation on one association |
| `ae.ErrIdleTimeout` | no PDU within `Config.IdleTimeout`; the association is still usable |
| `ae.ErrReleased` | the peer released while your operation was waiting |

`ErrOperationInFlight` is not a bug in the library. An `*Association` has one
read side and no message demultiplexer, so two concurrent operations would take
each other's responses. Run operations one at a time on one association, and open
a second association for concurrency.

The session therefore has a shape: dial, one or more operations in sequence, then
release. Wrap it in a `context` with a deadline if the caller might wait, and
defer the release so an early return still ends the association politely.

## The whole program {#whole-program}

The pieces above, assembled and compiled as one file. Put it in `main.go` of a
module that requires `gonetdicom`, and `go run . -addr host:11112 -called PACS`
does the whole session:

```go
// Command scuquery echoes a peer, queries it for studies, and prints the matches.
package main

import (
	"context"
	"flag"
	"fmt"
	"log"

	"github.com/godicom-dev/godicom"
	"github.com/godicom-dev/gonetdicom/ae"
	"github.com/godicom-dev/gonetdicom/pdu"
)

func main() {
	addr := flag.String("addr", "127.0.0.1:11112", "peer host:port")
	called := flag.String("called", "PACS", "called AE title")
	calling := flag.String("calling", "MY_SCU", "calling AE title")
	patient := flag.String("patient", "", "patient name to match (empty matches all)")
	flag.Parse()

	ctx := context.Background()

	cfg := ae.Config{
		AETitle: *calling,
		PresentationContexts: []ae.PresentationContext{{
			AbstractSyntax:   ae.StudyRootQueryRetrieveInformationModelFind,
			TransferSyntaxes: []string{pdu.ImplicitVRLittleEndian},
		}},
	}

	assoc, err := ae.Dial(ctx, cfg, *addr, *called)
	if err != nil {
		log.Fatalf("dial: %v", err)
	}
	defer func() { _ = assoc.Release(context.Background()) }()

	if err := assoc.CEcho(ctx); err != nil {
		log.Fatalf("C-ECHO: %v", err)
	}
	fmt.Printf("associated with %s at %s, %d context(s) accepted\n",
		*called, *addr, len(assoc.Contexts()))

	query := godicom.NewDataset()
	query.Set(godicom.NewDataElement(godicom.MustTag("QueryRetrieveLevel"), godicom.VRCS, "STUDY"))
	query.Set(godicom.NewDataElement(godicom.MustTag("PatientName"), godicom.VRPN, *patient))
	query.Set(godicom.NewDataElement(godicom.MustTag("StudyInstanceUID"), godicom.VRUI, ""))
	query.Set(godicom.NewDataElement(godicom.MustTag("StudyDate"), godicom.VRDA, ""))

	matches, err := assoc.CFind(ctx, ae.FindRequest{
		QueryModel:     ae.StudyRootQueryRetrieveInformationModelFind,
		IdentifierData: query,
	})
	if err != nil {
		log.Fatalf("C-FIND: %v", err)
	}

	shown := 0
	for _, m := range matches {
		if m.Identifier == nil {
			continue // the terminal response carries counts, not an identifier
		}
		name, _ := m.Identifier.GetString(godicom.MustTag("PatientName"))
		study, _ := m.Identifier.GetString(godicom.MustTag("StudyInstanceUID"))
		date, _ := m.Identifier.GetString(godicom.MustTag("StudyDate"))
		fmt.Printf("%-24s %-8s %s\n", name, date, study)
		shown++
	}
	fmt.Printf("%d study/studies\n", shown)
}
```

The order is the lesson: associate once, verify with C-ECHO, run the operations
in sequence, release. Everything else in this tutorial is a variation on those
four steps.

## Where to go next {#next}

- [Tutorial: write an SCP](/gonetdicom/tutorials/create-scp) — the other half, including the handler
  contract these operations talk to
- [Negotiation](/gonetdicom/presentation/negotiation) — what `Dial` decided, and why
- [Role selection](/gonetdicom/presentation/role-selection) — the item C-GET cannot work
  without
- [SCU reference](/gonetdicom/scu) — every operation and field in one place
