---
title: "The information model"
---

An information model is the shape of the data a query is asked against: which
entities exist, which attribute identifies one, and which levels a query may
name. It is what makes "find the series" a well-formed request rather than a
string match over a database.

DICOM has a handful of them, and the confusing part is that a Query/Retrieve
message states one **as its abstract syntax**. A C-FIND for studies does not
propose "CT Image Storage"; it proposes the Study Root Query/Retrieve
Information Model, and the CT images come back as rows of that query’s answer.

## Entities, keys, levels {#entities}

Everything patient-related decomposes into four entities, and each has exactly
one attribute that identifies it:

| Level | Entity | Unique key |
|---|---|---|
| `PATIENT` | one person in this archive | Patient ID `(0010,0020)` |
| `STUDY` | one order / one exam | Study Instance UID `(0020,000D)` |
| `SERIES` | one acquisition, one series | Series Instance UID `(0020,000E)` |
| `IMAGE` | one instance | SOP Instance UID `(0008,0018)` |

The unique key does two jobs. It is what a match returns — a row that names its
subject — and it is the only attribute a retrieval can work from. Series
Instance UID cannot be guessed from a patient name, so a C-MOVE that does not
carry the key of its level has nothing to move.

`ae.QueryLevel` is that pair, and `ae.QueryHierarchy` is a model's list of them,
root first. gonetdicom tables the three models worth tabling:

```go
h, ok := ae.QueryHierarchyFor(model) // model is the affected SOP Class UID
level, ok := h.Level("SERIES")
fmt.Println(level.UniqueKey) // (0020,000E)
```

| Model | Levels | Notes |
|---|---|---|
| Patient Root | patient, study, series, image | the full hierarchy |
| Study Root | study, series, image | no patient key; the common one in practice |
| Patient/Study Only | patient, study | retired, still spoken by old peers |

The specialised models — Composite Instance Root, Hanging Protocol, Colour
Palette, Inventory, the Relevant Patient Information models — are deliberately
absent from that table, and `QueryHierarchyFor` answers `false` for them rather
than guessing a structure. An unknown model is the handler's business, not the
framework's: `QueryModelValidator` still checks the level allow-list and skips
the hierarchy checks it cannot make, because inventing a hierarchy is how a
validator turns a legal request into `0xA900`.

## Matching is not retrieving {#matching-retrieving}

C-FIND may match on anything. A STUDY-level query by Patient Name is legal, and
answering it is the handler's problem. C-MOVE and C-GET may not: they have to be
told which entity to move, which means the unique key.

That asymmetry is the one rule gonetdicom checks for you, in
`ae.QueryModelValidator`:

```go
cfg := ae.ServerConfig{
	OnCFind: findHandler,
	OnCMove: moveHandler,
	IdentifierValidator: ae.QueryModelValidator(ae.LevelStudy, ae.LevelSeries, ae.LevelImage),
}
```

A C-FIND whose identifier names a level the model does not define, or a C-MOVE
whose identifier omits the unique key, is answered `0xA900` (identifier does not
match SOP Class) and the handler never runs. Presence is all the check claims: a
value of `"*"` is not a missing key, and whether a value identifies anything is
still the handler's answer to give.

## SOP Class, service class, DIMSE {#classes}

Three groupings stack, and mixing them up produces configuration that compiles
and negotiates and then never gets a message:

- a **SOP Class** is the type of an object — CT Image Storage, Modality
  Worklist, Storage Commitment;
- a **service class** is the set of DIMSE operations that answer for a SOP Class
  — Storage answers C-STORE, Query/Retrieve answers C-FIND / C-MOVE / C-GET;
- a **DIMSE service** is one operation, with one request and (usually) many
  responses.

`ae.ServiceClassOf` maps a UID to the middle one, and `SOPClasses()` goes back:

```go
if ae.ServiceClassOf(u) == ae.ServiceClassStorage {
	// one of the 170 storage classes in ae.AllStorageSOPClasses
}
for _, u := range ae.ServiceClassStorage.SOPClasses() { … }
// or, for a generic storage SCP:
cfg.AcceptedAbstractSyntaxes = ae.AllStorageSOPClasses
```

`ServiceClassUnknown` is a value, not an error: a private SOP Class or a
transfer syntax has no service class, and saying so is the honest answer.
`Has` is the per-UID test when you have the class in hand.

## What each service does {#services}

| Service | Request | Answers | Used for |
|---|---|---|---|
| C-ECHO | one | one | liveness, AE title check |
| C-STORE | one dataset | one | sending an instance |
| C-FIND | one identifier | many matches, then a final | querying |
| C-GET | one identifier | responses *and* inbound C-STOREs | retrieval on the same association |
| C-MOVE | one identifier | responses; stores go to a third party | retrieval to another AE |
| N-GET / N-SET / N-CREATE / N-DELETE | one | one | managing an object |
| N-ACTION | one | one, plus an optional N-EVENT-REPORT back | asking for something to happen |
| N-EVENT-REPORT | one | one | the push half of Storage Commitment |

The C- line is DIMSE-C (composite object operations); the N- line is DIMSE-N
(normalised, one instance at a time). The split matters at negotiation time: a
normalised service is proposed under its own SOP Class, so an SCP that accepts
Storage Commitment has to list that class even though the instances it commits
to arrive over C-STORE on other classes.

C-GET is the odd one in the table, and it is why role selection exists: the
answer is instances, and they arrive as C-STORE requests on the association the
query came in on, so both sides have to be both SCU and SCP for those classes.
See [role selection](/gonetdicom/presentation/role-selection).

## In a handler {#in-a-handler}

The model arrives as `QueryModel`, the affected SOP Class UID of the request:

```go
OnCFind: func(ctx context.Context, req ae.FindRequest) iter.Seq2[ae.FindMatch, error] {
	h, known := ae.QueryHierarchyFor(req.QueryModel)
	// a model with no table is still a legal query; only the level is known
	…
}
```

A handler that switches on `QueryModel` is doing the right thing: the same
C-FIND handler serves Patient Root and Study Root by looking up the hierarchy
rather than by assuming one. A handler that assumes Study Root will answer a
Patient Root query with the wrong level names, which the peer sees as a malformed
response rather than as a wrong answer.

## See also {#see-also}

- [UIDs](/gonetdicom/concepts/uids) — the numbers these models and classes are named by
- [Presentation contexts](/gonetdicom/concepts/presentation-contexts) — proposing a model as an abstract syntax
- [Role selection](/gonetdicom/presentation/role-selection) — what C-GET needs and why
