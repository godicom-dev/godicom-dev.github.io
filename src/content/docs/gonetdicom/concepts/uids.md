---
title: "UIDs"
---

DICOM names things with numbers instead of words. A SOP Class, a single image, a
network endpoint's vendor — each is a **UID**: a string of digits and dots, at
most 64 characters, that is unique without a registry lookup.

That last property is the whole design. `1.2.840.10008.5.1.4.1.1.2` means "CT
Image Storage" to every implementation in the world, on a network with no name
service, no DNS, and no version negotiation. Nothing has to be agreed at run
time because the number was agreed in advance.

## The shape of the string {#syntax}

Four rules, all from PS3.5 9.1, all enforced by `uid.Validate`:

| Rule | Why it matters |
|---|---|
| 1 to 64 characters | the length field on the wire is bounded, and 64 is the ceiling |
| digits and dots only | no letters, no spaces, no locale |
| non-empty components | `1.2.` and `1..2` are not UIDs |
| no leading zeros | `1.02` and `1.2` would be two spellings of one UID |

```go
if err := uid.Validate(s); err != nil {
	return fmt.Errorf("SOP Instance UID: %w", err)
}
// or, when s is already a uid.UID
if !u.IsValid() { … }
```

The leading-zero rule is the one that bites: a UID built by `fmt.Sprintf("%s.%d",
prefix, n)` is fine, but one built by padding a counter to a fixed width
(`"%03d"`) produces `1.2.3.007`, which some peers accept and some do not. Pad
with a hash suffix instead, or do not pad.

On the wire a UID is padded to an even length with a NUL byte (PS3.5 9.1), and
it is stored that way in a dataset as well. Every reader in this ecosystem trims
that padding, so a UID you get back from `godicom` or from an accepted
presentation context is the unpadded form; writing one back re-pads it. You only
meet the padding if you handle raw bytes yourself.

## Three jobs {#three-jobs}

The same syntax carries three unrelated kinds of name, and telling them apart is
most of what "understanding UIDs" means.

**SOP Class** — what kind of object this is, and which service answers for it.
`1.2.840.10008.5.1.4.1.1.2` is a CT image; a C-STORE of one is proposed under
that UID, and so is a C-FIND that asks for CT instances.

**SOP Instance** — which object. One per image, report, or worklist item, and it
must be unique across every system that will ever see it. Two datasets with the
same instance UID are the same object, which is why copying a dataset means
generating a new one.

**Transfer Syntax** — how the bytes are encoded: byte order, whether each element
states its VR, whether the pixels are compressed. `1.2.840.10008.1.2` is implicit
VR little endian; `1.2.840.10008.1.2.4.70` is JPEG Lossless.

Three more kinds turn up in gonetdicom's configuration but are not objects: an
**information model** (which query hierarchy a C-FIND addresses, see
[the information model](/gonetdicom/concepts/information-model)), a **service class** (Storage
Commitment's `1.2.840.10008.1.3.10`, which is committed *to*, not stored), and a
**well-known instance** such as Storage Commitment's single instance UID.

## Registered and private {#registered-private}

`1.2.840.10008` is DICOM's own arc, and `uid.UID.IsPrivate` is exactly "does not
start with that". The arc decomposes as ISO (1) → ISO member body (2) → USA
(840) → DICOM (10008), so a private UID is one issued under some other
organisation's arc — a vendor's, or yours.

Private is not "invalid". A private SOP Class is a legitimate abstract syntax, a
private transfer syntax is a legitimate encoding, and gonetdicom will negotiate
both if you name them. What you lose is everything the standard says about them:
no service class, no DIMSE operations implied, no dictionary entry. See
[private presentation contexts](/gonetdicom/presentation/private-contexts).

## Looking one up {#lookup}

`godicom/uid` carries the PS3.6 registry as generated Go constants, so the
compiler checks the name you meant:

```go
ctx := uid.CTImageStorage // 1.2.840.10008.5.1.4.1.1.2
```

For a UID that arrives at run time — from a peer, a file, a config value — use
`uid.Lookup`, which says whether the registry knows it at all:

```go
info, ok := uid.Lookup(godicom.UID(abstractSyntax))
if !ok {
	// a private class, or a typo; not an error in itself
}
if info.IsTransferSyntax && info.IsCompressed {
	// the dataset needs a codec, not just a decoder
}
```

The second result is the important one. An unknown UID returns `ok == false`
rather than a zero `Info`, because a zero `Info` reads like a registered UID that
happens to be no transfer syntax — the two answers are different and the caller
has to be able to tell them apart.

`uid.LookupKeyword` goes the other way, for a keyword that arrives as a string:

```go
u, ok := uid.LookupKeyword("CTImageStorage")
```

Prefer the constant when the keyword is known at compile time: the compiler
checks it, and this does not.

## Making a new one {#generating}

A SOP Instance UID has to be unique without coordination, so it has to contain
enough entropy:

```go
sopInstanceUID := uid.MustGenerateUID() // 1.2.826.0.1.3680043.8.498.<random>
```

The default root, `uid.RootUID`, is `1.2.826.0.1.3680043.8.498.` — the Medical
Connections root, the same default pydicom uses, so a UID from either library
is in the same namespace. Three options change the shape:

- `uid.WithPrefix(p)` puts the random suffix under your own arc. `p` must end
  with a dot and be at most 54 characters, which leaves room for at least ten
  random digits inside the 64 the standard allows. The suffix is drawn below
  10^(64−len(p)), so its length varies from one call to the next, and the result
  is truncated at 64 if it would overshoot.
- `uid.WithUUIDPrefix()` produces `2.25.<uuid4 as an integer>`, the form PS3.5
  Annex B.2 defines for UUID-derived UIDs. It carries 122 random bits and needs
  no root of your own.
- `uid.WithEntropy(srcs...)` derives the suffix from the sources instead of from
  `crypto/rand`, which makes the UID reproducible — useful for de-identification,
  wrong for anything that has to be unique.

`ae.NewInstanceUID()` is the same thing for code that only imports `gonetdicom`.
But note that most UIDs are not yours to invent: an implementation class UID is
registered once per product, and reusing somebody else's is a lie about what the
software is.

## In gonetdicom's API {#in-gonetdicom}

Abstract syntaxes and transfer syntaxes are `string` in `ae.Config` and
`ae.ServerConfig`, not `uid.UID`, because they are wire values that also have to
accept private and unknown UIDs. `ae.UIDStrings` is the bridge for the common
case:

```go
PresentationContexts: []ae.PresentationContext{{
	AbstractSyntax:   string(uid.CTImageStorage),
	TransferSyntaxes: ae.UIDStrings(uid.ImplicitVRLittleEndian, uid.ExplicitVRLittleEndian),
}},
```

The conversion is not ceremony. `uid.UID` is a distinct type, so passing one
where a string belongs is a compile error rather than a silently different
namespace — which is what you want when the value is going onto a wire.

## See also {#see-also}

- [The information model](/gonetdicom/concepts/information-model) — SOP Classes grouped by the service that answers them
- [Private presentation contexts](/gonetdicom/presentation/private-contexts) — UIDs outside the DICOM arc
- [godicom — datasets](/godicom/datasets) — how a UID is stored inside a dataset
