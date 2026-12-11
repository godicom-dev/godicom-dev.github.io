---
title: "Private presentation contexts"
---

A UID under `1.2.840.10008` belongs to DICOM. Anything else is **private**: an
abstract syntax someone else defined, or a transfer syntax someone else
invented, usually a vendor encoding an image or an object the standard does not
describe.

Negotiating one is not a special API, and that is the whole point of this page.
A private UID is a string like any other, so it goes in the same fields — what
differs is everything the standard would otherwise have told you.

## Negotiating one {#negotiating}

Both sides just name it:

```go
// SCU: propose a private SOP Class in a private syntax.
cfg.PresentationContexts = []ae.PresentationContext{
	{
		AbstractSyntax:   "1.2.826.0.1.3680043.9.7433.1.1", // vendor class
		TransferSyntaxes: []string{"1.2.826.0.1.3680043.9.7433.1.2"},
	},
}

// SCP: accept that class, in that syntax, and nothing else for it.
cfg.AcceptedContexts = []ae.PresentationContext{
	{
		AbstractSyntax:   "1.2.826.0.1.3680043.9.7433.1.1",
		TransferSyntaxes: []string{"1.2.826.0.1.3680043.9.7433.1.2"},
	},
}
```

Nothing validates the UID on the way out. A UID with a letter in it, or one
longer than 64 characters, is encoded and sent, and the peer answers result 3
with no explanation beyond "not supported". Run `uid.Validate` yourself if the
value comes from configuration.

## What you have to supply {#what-you-supply}

Four things the DICOM arc would have given you for free:

- **The transfer syntax.** `ae.DefaultTransferSyntaxes` is the four syntaxes
  godicom can decode, so a private syntax is never in it. Name it explicitly in
  `AcceptedTransferSyntaxes` or in the context's own list, or the acceptor
  answers result 4 to every proposal.
- **The decoding.** `godicom` cannot read a private encoding. A handler either
  passes the bytes on, or brings its own decoder — `StoreEvent.Bytes` gives it
  the raw dataset and `StoreEvent.TransferSyntax` says what those bytes are.
- **The service class.** `ae.ServiceClassOf` answers
  `ae.ServiceClassUnknown` for a private class. That is a value, not an error,
  and it means no `SOPClasses()` table, no status-code validation, and no help
  deciding which DIMSE operations the class answers.
- **The information model.** A private Query/Retrieve model has no entry in
  `ae.QueryHierarchyFor`, so `QueryModelValidator` checks the level allow-list
  and skips the hierarchy checks rather than inventing a structure — see
  [the information model](/gonetdicom/concepts/information-model).

## The pass-through form {#pass-through}

An SCP that stores bytes without decoding them does not need to know the class at
all. One context with `"*"` accepts every proposed abstract syntax, and `"*"` in
the syntax list takes whatever the requestor proposed first:

```go
cfg.AcceptedContexts = []ae.PresentationContext{
	{AbstractSyntax: "*", TransferSyntaxes: []string{"*"}},
}
```

That combination is honest for a relay and wrong for anything that parses:
`"*"` promises an encoding the server may not be able to read, and the lie only
surfaces when a handler calls `Decode`. Read the bytes with `StoreEvent.Stream`
and write them elsewhere — see [the SCU and SCP pages](/gonetdicom/scp).

## Two ways it goes wrong quietly {#traps}

**A context you accept but do not handle answers Success.** With no `OnCStore`
bound, a C-STORE on an accepted context is answered `0x0000` and the dataset is
discarded — the same for the N-services. That is the framework's default, not a
private-UID rule, but it bites hardest here: accepting `"*"` without a handler
turns your SCP into a black hole that tells every peer its data was stored.

**A private class is a class per context, not per association.** Accepting one
says nothing about role selection, so a private class used under C-GET still
needs a `RoleSelections` entry of its own if the stores are to come back on the
same association.

## See also {#see-also}

- [UIDs](/gonetdicom/concepts/uids) — the DICOM arc, and what "private" means precisely
- [Presentation contexts](/gonetdicom/concepts/presentation-contexts) — the flat and per-class forms these examples use
- [Negotiation](/gonetdicom/presentation/negotiation) — results 3 and 4, and which one a private syntax produces
