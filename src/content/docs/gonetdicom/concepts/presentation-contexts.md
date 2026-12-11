---
title: "Presentation contexts"
---

An association is a set of presentation contexts. Each one is a promise: "these
bytes are this service, in this encoding". Every DIMSE message travels on exactly
one of them, and the peer can refuse each separately, so a single association can
serve four services and refuse a fifth without anyone reconnecting.

## What one is {#what-one-is}

A presentation context has three parts:

- an **abstract syntax** — the SOP Class being spoken (a C-STORE of CT images is
  `1.2.840.10008.5.1.4.1.1.2`), which also says which service it is used under;
- a **list of transfer syntaxes** the requestor can handle for it;
- an **ID**, an odd number in 1..255. The odd rule is PS3.8 9.3.2.2 and leaves
  exactly 128 contexts, which is `ae.MaxPresentationContexts` — the ceiling on
  how many services one association can carry.

The acceptor answers each proposed context with one transfer syntax, not a list.
That single choice is the syntax every dataset on that context must be in.

## Proposing them {#proposing}

An SCU lists contexts in `ae.Config.PresentationContexts`. Leaving the field
empty proposes Verification alone, which is why a bare `ae.Dial` can C-ECHO a
peer and nothing else:

```go
cfg := ae.Config{
	AETitle: "STORESCU",
	PresentationContexts: []ae.PresentationContext{{
		ID:               1,
		AbstractSyntax:   string(uid.CTImageStorage),
		TransferSyntaxes: []string{string(uid.ImplicitVRLittleEndian), string(uid.ExplicitVRLittleEndian)},
	}},
}
```

Order within the list matters to the peer, not to you: PS3.8 9.1.5.2 lets the
acceptor choose, and gonetdicom's acceptor picks from its own preference order,
so list your syntaxes in the order you would prefer but expect the peer's answer
to be the one that counts.

## Accepting them {#accepting}

An SCP has two ways to say what it takes, and they answer different questions.

`ServerConfig.AcceptedAbstractSyntaxes` is the flat form: these classes, each
with the same list of syntaxes (`AcceptedTransferSyntaxes`, or
`ae.DefaultTransferSyntaxes` when empty — implicit VR little endian, explicit VR
little endian, deflated explicit VR little endian, explicit VR big endian, in
that order).

`ServerConfig.AcceptedContexts` is the per-class form, and it exists because a
store-and-forward SCP decodes some classes and relays others untouched: implicit
VR only for the ones it parses, `"*"` for the ones it stores as bytes. A `"*"`
abstract syntax sets the syntaxes for every class not named individually.

Two behaviours surprise people, both deliberate:

- **Verification is always accepted**, whatever the configuration says. It
  answers C-ECHO, which is how a peer asks whether this endpoint is the one it
  thinks it is; refusing it turns a liveness probe into a context error. Naming
  it explicitly still overrides which syntaxes it accepts.
- **Transfer syntaxes are chosen from the acceptor's order**, not the
  requestor's, so a peer that lists deflated first still gets implicit VR if the
  server prefers it.

## Reading the outcome {#reading-the-outcome}

After `Dial` returns, `assoc.Contexts()` is what the peer accepted and
`assoc.RejectedContexts()` is what it refused, each with the result code it gave
(PS3.8 Table 9-18):

| Result | Meaning | Fixed by |
|---|---|---|
| 1 | user rejection | nothing — the peer's policy said no |
| 2 | no reason given | nothing |
| 3 | abstract syntax not supported | nothing — this peer does not serve that class |
| 4 | transfer syntaxes not supported | proposing a syntax it does accept |

3 and 4 are worth telling apart. An acceptor that refuses everything ends the
association with `ae.ErrNoContext`, and the error carries the refusals, because
no `*Association` exists to ask:

```go
assoc, err := ae.Dial(ctx, cfg, addr, "PACS")
if err != nil {
	var noCtx *ae.NoContextError
	if errors.As(err, &noCtx) {
		for _, r := range noCtx.Rejected {
			log.Printf("refused %s: result %d", r.AbstractSyntax, r.Result)
		}
	}
	return err
}
```

## Role selection {#role-selection}

By default the requestor is SCU and the acceptor is SCP on every context. Role
selection lets a context be used in both directions, which is what C-GET needs:
the answer to C-GET arrives as C-STORE sub-operations, so the SCU has to become
an SCP for the duration.

```go
cfg.RoleSelections = []pdu.RoleSelection{
	ae.BuildRole(string(uid.CTImageStorage), true, true), // SCU and SCP
}
```

The negotiated result is on each accepted context as `AsSCU` and `AsSCP`. When
no role selection was negotiated the defaults hold: `AsSCU` true, `AsSCP` false.

## The two little-endian syntaxes {#little-endian-traps}

Implicit VR Little Endian and Explicit VR Little Endian are interchangeable in
every respect except one field: whether each element states its VR. So an
acceptor that offers only explicit VR will treat a requestor's implicit VR
context as convertible, and a requestor that hands over **pre-encoded bytes**
will put implicit VR bytes on a context announced as explicit VR. The receiver
decodes them under the context's syntax, so the VRs are read as data.

`ae.ErrTransferSyntaxMismatch` reports exactly that, and the fix is on the sending
side: put a `godicom.Dataset` in the request and let the encoder write the
negotiated syntax. Pre-encoded bytes are only accepted for the syntax they say
they are in.

## See also {#see-also}

- [Application entities](/gonetdicom/concepts/application-entity) — who is asking, and under what title
- [Associations](/gonetdicom/concepts/association) — the exchange these contexts live in
- [SCU](/gonetdicom/scu) — proposing contexts, and C-GET's inbound C-STORE
