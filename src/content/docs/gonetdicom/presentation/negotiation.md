---
title: "Negotiation"
---

An association begins with one exchange and no second chance. The requestor sends
an A-ASSOCIATE-RQ that states everything it wants — every SOP Class, every
encoding, every extension — and the acceptor answers each item with a yes, a no,
or a yes-in-a-different-encoding. There is no counter-offer and no renegotiation:
a context that was not proposed cannot be added later, so a peer that wants a new
class has to open a new association.

That shape is why negotiation is worth reading about before writing an SCU. Most
"it connects but the C-STORE fails" bugs are a context that was never proposed,
or was proposed in a syntax the peer does not take.

## What the request carries {#what-request-carries}

Four things travel in the A-ASSOCIATE-RQ, and each has a matching field on the
Go side:

| On the wire | In `ae.Config` | Negotiable? |
|---|---|---|
| Called / Calling AE Title | `Dial`'s `calledAE`, `Config.AETitle` | no — the acceptor accepts or rejects the whole association |
| Protocol version | fixed to version 1 | no — a version-1-only peer rejects anything else |
| Maximum PDU length | `MaxPDULength` | yes, but only downward: each side states what it can receive |
| Presentation contexts | `PresentationContexts` | yes, one answer each |
| User information items | `RoleSelections`, `AsyncOperationsWindow`, `ExtendedNegotiations`, `CommonExtendedNegotiations`, `UserIdentity` | yes, one answer each |

An empty `PresentationContexts` proposes Verification alone, which is why a bare
`ae.Dial` can C-ECHO and nothing else. Context IDs may be left zero: they are
assigned from 1 in steps of two, and an even ID or a duplicate is
`ae.ErrPresentationContexts` rather than something the peer has to notice.

## The order the acceptor decides in {#acceptor-order}

gonetdicom's SCP works through the request in a fixed order, and the order is
what makes a rejection diagnosable:

1. **Protocol version.** Bit 0 must be set (PS3.8 9.3.2). Version 2 bits are the
   sender's business; a requestor that announces both still speaks version 1.
2. **AE titles.** An empty Calling AE Title is rejected as
   calling-AE-title-not-recognized — there is nothing to echo back in the AC. A
   Called AE Title not in `AETitle`/`AlternativeAETitles` is rejected as
   called-AE-title-not-recognized, unless `AllowAnyCalledAETitle` is set.
   `RequiredCallingAETitles`, when non-empty, narrows the first check.
3. **Admission.** `ServerConfig.Admit`, if set, decides whether there is room for
   this peer at all. It runs before user identity on purpose: a quota decision
   should not spend verification work on a peer it is about to bounce.
4. **User identity.** If the request carries a User Identity item and
   `OnUserIdentity` is set, the handler's verdict is final; `false` rejects the
   association.
5. **Presentation contexts**, one at a time (below).
6. **Role selection**, per context, which can turn an otherwise acceptable
   context into result 1 when the two sides' claims cannot be reconciled.

Steps 1–4 end the association with A-ASSOCIATE-RJ, which carries a source and a
reason. Step 5 ends nothing: a refused context is reported in the AC and the
association proceeds with whatever was accepted. Only when *every* context is
refused does the SCU see `ae.ErrNoContext`.

## Per context: three answers {#three-answers}

For each proposed context the acceptor asks two questions, and the two failures
have different fixes:

- **Does any class I serve match the abstract syntax?** No → **result 3**
  (abstract syntax not supported). The peer does not serve that class; nothing
  about the request can fix it.
- **Do our transfer syntaxes intersect?** No → **result 4** (transfer syntaxes
  not supported). This one is fixable: propose a syntax the peer listed.

A class can be served but refused per context, which is how
`ServerConfig.AcceptedContexts` lets one server parse CT and forward everything
else: implicit VR for the classes it decodes, `"*"` for the rest.

Verification is accepted whatever the configuration says. It answers C-ECHO,
which is how a peer asks "are you the endpoint I think you are" — refusing it
turns a liveness probe into a context error the caller has to interpret. Listing
it explicitly in `AcceptedContexts` still overrides the syntaxes it accepts.

## Choosing the transfer syntax {#choosing-syntax}

PS3.8 9.1.5.2 gives the choice to the acceptor, and gonetdicom picks from **its
own** preference list, not the requestor's:

```go
// The scanner's preference, most preferred first.
AcceptedTransferSyntaxes: []string{
	string(uid.ExplicitVRLittleEndian),
	pdu.ImplicitVRLittleEndian,
},
```

A requestor that lists deflated first still gets explicit VR little endian from
that server. It is not a bug and not a negotiation: the acceptor picks the first
syntax in its own list that the requestor also offered.

`"*"` in the preference list means "whatever was proposed first", which is the
right setting for a pass-through SCP that stores bytes without decoding them, and
the wrong one for a handler that calls `Decode`.

Whatever is chosen becomes the only syntax allowed on that context. The two
little-endian syntaxes are interchangeable except for the VR field, which is why
`ae.ErrTransferSyntaxMismatch` exists — see
[presentation contexts](/gonetdicom/concepts/presentation-contexts#little-endian-traps).

## What the answer tells you {#reading}

After `Dial` returns, the negotiated state is readable, and every getter is a
copy:

```go
for _, c := range assoc.Contexts() {
	fmt.Println(c.ID, c.AbstractSyntax, c.TransferSyntax, c.AsSCU, c.AsSCP)
}
for _, r := range assoc.RejectedContexts() {
	fmt.Println(r.ID, r.AbstractSyntax, r.Result) // 1, 2, 3 or 4
}
if w, ok := assoc.AsyncOperationsWindow(); ok {
	fmt.Println(w.MaxInvoked, w.MaxPerformed)
}
if info, ok := assoc.ExtendedNegotiation(sopClass); ok { … }
if ce, ok := assoc.CommonExtendedNegotiation(sopClass); ok { … }
resp := assoc.UserIdentityResponse() // nil unless the peer answered one
```

`RejectedContexts` keeps refusals rather than dropping them, because result 3 and
result 4 lead to different fixes and without the list both look like "no
context". When nothing at all was accepted, `*ae.NoContextError` carries the same
list — see [presentation contexts](/gonetdicom/concepts/presentation-contexts#reading-the-outcome).

## The optional items {#optional-items}

Four user-information items are negotiated separately from the contexts, and all
four share one property: **silence is an answer**.

- **Asynchronous operations.** PS3.8 9.3.3.3.2 requires an acceptor that received
  a window to answer with its own. gonetdicom answers 1/1 unless
  `ServerConfig.AsyncOperationsWindow` says otherwise, because the dispatch loop
  takes one message at a time; promising more would be a claim the server cannot
  keep.
- **Role selection** — [its own page](/gonetdicom/presentation/role-selection).
- **SOP Class extended negotiation.** The acceptor answers per SOP Class through
  `ServerConfig.ExtendedNegotiation(sopClass, info) ([]byte, bool)`. A class
  handled without extended semantics gets no item, and absence means "no
  extended negotiation here" rather than a refusal.
- **SOP Class common extended negotiation.** Same shape, through
  `ServerConfig.CommonExtendedNegotiation`, which confirms the requestor's
  statement about which Service Class a SOP Class belongs to. Nothing is not a
  refusal either: the class stays usable the plain DIMSE way.

## Where the application's say lands {#hooks}

Two hooks run during negotiation, and their order matters:

- `ServerConfig.Admit` runs after the AE titles are checked and **before** user
  identity and the contexts. It sees `AssocInfo` — calling title, remote address,
  peer implementation class UID — and returns a release func called when the
  association ends. Returning `ae.RejectLocalLimit(err)` rejects with
  transient / service-provider-presentation / local-limit-exceeded, which is what
  both reference stacks send when busy; any other error becomes
  transient / no-reason-given, so the peer retries instead of concluding the
  endpoint is gone. Admit runs under `HandshakeTimeout`, which is what makes a
  policy that queues instead of rejecting safe.
- `ServerConfig.OnUserIdentity` runs next, and only for a request that actually
  carried a User Identity item. `false` rejects the association with
  result=transient, source=ACSE, reason=no-reason-given — pynetdicom's answer.

Both run while the requestor is still waiting for an answer, so a rejection is
something the peer can act on. That is the difference from `Admit`'s sibling on
the serving side: nothing in a DIMSE handler can reject an association, because
by then the peer has been told it was accepted.

## Timeouts {#timeouts}

The whole handshake runs under one deadline, `ServerConfig.HandshakeTimeout`,
which is cleared before the association proper starts. On the SCU side,
`Config.DialTimeout` bounds the TCP connect and `Config.IdleTimeout` bounds each
later PDU read and write — the latter reports `ae.ErrIdleTimeout` and does not
damage the stream. See [associations](/gonetdicom/concepts/association#ending-one).

## See also {#see-also}

- [Presentation contexts](/gonetdicom/concepts/presentation-contexts) — what is being negotiated, and the two little-endian traps
- [Role selection](/gonetdicom/presentation/role-selection) — the user-information item that changes who may send what
- [Private presentation contexts](/gonetdicom/presentation/private-contexts) — UIDs the registry does not know
