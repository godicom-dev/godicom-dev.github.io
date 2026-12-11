---
title: "Role selection"
---

An association has a direction per presentation context. By default the requestor
is SCU — it sends requests — and the acceptor is SCP — it answers them, and that
is the end of it. Role selection is the user-information item that lets a context
be used both ways, and C-GET is the reason it exists: the answer to a C-GET is
instances, and they arrive as **C-STORE requests on the association the query came
in on**. The requestor has to become an SCP for the duration.

Nothing else in DIMSE needs it. A C-MOVE opens a second association to the
destination and is an SCU there, which is why C-MOVE works with the default roles
and C-GET does not.

## The default {#default-roles}

Without any role selection item, both sides assume the default:

| | requestor | acceptor |
|---|---|---|
| SCU (sends requests) | yes | no |
| SCP (answers them) | no | yes |

`ae.AcceptedContext.AsSCU` and `.AsSCP` report what was decided, and the defaults
above are what you read when nothing was negotiated. So a check like "may I send
a C-STORE on this context" is `c.AsSCU`, and "will the peer send me one" is
`c.AsSCP`.

## Proposing {#proposing}

The item is one per SOP Class, and its two booleans are the **proposer's** claim
about itself:

```go
cfg.RoleSelections = []pdu.RoleSelection{
	// "I can be SCU and SCP for CT images."
	ae.BuildRole(string(uid.CTImageStorage), true, true),
}
```

`ae.BuildRole(sopClass, scuRole, scpRole)` is the constructor, and it is worth
not confusing the two booleans with the outcome: proposing `(true, true)` says
what you are able to do, not what will be granted.

An SCU that proposes C-GET without a matching role item gets an association with
the default roles, and the first C-STORE the peer tries to send back has no
context to travel on.

## What the acceptor answers {#accepting}

`ServerConfig.RoleSelections` states the same two booleans for the acceptor, and
the pair is resolved through a table — pynetdicom's `SCP_SCU_ROLES`, ported cell
for cell:

| requestor claims | acceptor claims | outcome |
|---|---|---|
| SCU + SCP | SCU + SCP | both directions |
| SCU + SCP | SCP only | inverted: requestor SCP, acceptor SCU |
| SCU only | SCU + SCP | default |
| SCU + SCP | neither | context rejected (result 1) |

Four outcomes are possible, and they are the whole of it:

- **default** — requestor SCU, acceptor SCP;
- **both** — each side is both;
- **inverted** — the requestor is SCP only and the acceptor SCU only, which is
  what a storage-class reversal looks like;
- **rejected** — no direction is left, so the context is answered with result 1
  (user rejection) and the association continues with the other contexts.

The table has a few cells pynetdicom marks *invalid* — pairs no well-formed
proposal produces, such as a requestor offering SCU-only against an acceptor
offering SCP-only. Those reject the context rather than falling back to the
default, because silently picking a direction neither side asked for is worse
than saying no.

Two rules keep the answer honest:

- **The acceptor cannot grant what was not proposed.** `replyRole` only echoes a
  role the requestor claimed: if the request proposed `SCU=false`, the answer
  cannot say `SCU=true`, because PS3.8 has no way to express "you are an SCU now"
  to a party that did not ask.
- **Silence falls back to the default, not to a refusal.** A requestor that
  proposed roles for a class the acceptor has no `RoleSelections` entry for gets
  the default roles and no reply item. That is the protocol's rule, and it is why
  an SCP that supports C-GET has to configure `RoleSelections` explicitly: doing
  nothing is not the same as agreeing.

## Reading the result {#reading}

```go
for _, c := range assoc.Contexts() {
	if c.AbstractSyntax == string(uid.CTImageStorage) {
		fmt.Println(c.AsSCU, c.AsSCP) // what I may do on this context
	}
}
```

`Contexts()` returns copies, so the values cannot change under you. A class whose
negotiation was rejected does not appear there at all — it is in
`RejectedContexts()` with result 1, which the SCU can tell apart from result 3 (no
such class) and 4 (no such syntax).

## On the serving side {#serving}

An SCP that answers C-GET sends its stores back on the association it is serving,
as SCU. That is the case `RoleSelections` is for, and it is configured by SOP
Class, not globally:

```go
cfg := ae.ServerConfig{
	AETitle: "QRSCP",
	RoleSelections: []pdu.RoleSelection{
		// "For CT images I can also act as SCU, so you may accept my stores."
		ae.BuildRole(string(uid.CTImageStorage), true, true),
	},
	OnCGet: getHandler,
}
```

The same item on the other side is the requestor's. Both have to say yes for the
stores to flow: the SCU proposes `(true, true)` so it can be an SCP, and the SCP
answers `(true, true)` so it can be an SCU. If only one side says so, the table
above decides — and for C-GET the deciding row is the one that rejects.

## Two things it is not {#not}

- **Not authentication.** A role says who may send what; it says nothing about who
  the peer is. Use user identity or TLS for that.
- **Not per association.** It is per SOP Class per context, so a peer may be an
  SCU for CT and an SCP for MR on the same association.

## See also {#see-also}

- [Negotiation](/gonetdicom/presentation/negotiation) — where the item is carried, and the order the acceptor decides in
- [Presentation contexts](/gonetdicom/concepts/presentation-contexts) — the contexts the roles apply to
- [The information model](/gonetdicom/concepts/information-model) — why C-GET is the odd one
