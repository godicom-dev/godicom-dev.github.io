---
title: "Application entities"
---

Everything that talks DICOM over a network is an Application Entity: a piece of
software with a name, a role in the exchange, and an identity the peer can
enforce. The name is the AE title. This page covers what the title is for, where
gonetdicom reads and writes it, and what it is not.

## What an AE is {#what-an-ae-is}

An Application Entity is one endpoint of a DICOM association — this program, on
this host, acting as either the Service Class User that asks or the Service Class
Provider that answers. The same program is often both: a store-and-forward node
receives C-STORE as an SCP and sends C-STORE onward as an SCU, with one AE title
for both directions.

Being an AE is not a property of a package or a type. In gonetdicom, an outgoing
AE is an `ae.Config` plus a `Dial` call; an incoming AE is an `ae.ServerConfig`
plus a listener. Nothing else has to exist for a program to be an AE.

## Calling and called titles {#calling-and-called-titles}

An association request carries two titles, and they answer different questions:

- the **calling** AE title says who is asking,
- the **called** AE title says which service is being asked for.

The called title is not an address. It is a name resolved by the peer, so one
host can serve several AEs on one port — a store SCP and a worklist SCP on
`127.0.0.1:11112` are distinguished by the title in the request, not by the port.

## Configuring the title {#configuring-the-title}

As an SCU, the calling title goes in `ae.Config.AETitle` and the called title is
the last argument to `ae.Dial`:

```go
assoc, err := ae.Dial(ctx, ae.Config{AETitle: "MWLSCU"}, "127.0.0.1:11112", "ANY-SCP")
if err != nil {
	return err
}
defer assoc.Close()
```

As an SCP, `ae.ServerConfig.AETitle` is the title the server answers to, and
three neighbouring fields decide what else it will accept:

| Field | Effect |
|---|---|
| `AlternativeAETitles` | further titles this server answers to |
| `AllowAnyCalledAETitle` | answer any called title at all |
| `RequiredCallingAETitles` | refuse a request whose calling title is not on the list |

`RequiredCallingAETitles` is the only one of the three that rejects on identity
rather than routing on it. It is a filter, not authentication — see below.

## Reading the peer's identity {#peer-identity}

A DIMSE handler does not receive an association object. It receives a context
carrying an `ae.AssocInfo` snapshot, read with `ae.AssocFromContext`:

```go
func onStore(ctx context.Context, req ae.StoreRequest) ae.StoreResult {
	info, ok := ae.AssocFromContext(ctx)
	if !ok {
		// No association behind this dispatch: refuse rather than answer.
		return ae.StoreResult{Status: status.OutOfResources}
	}
	log.Printf("C-STORE from %q at %s (%s)",
		info.CallingAETitle, info.RemoteAddr, info.RemoteImplementationClassUID)
	// ...
}
```

`AssocInfo` also carries the called title, the abstract syntax and presentation
context ID the message arrived on, and the negotiated transfer syntax — enough to
answer "which of my services did this come from" and "what encoding are these
bytes in" without threading state through the handler.

The implementation identification fields (`RemoteImplementationClassUID`,
`RemoteImplementationVersionName`) come from the peer's A-ASSOCIATE-RQ user
information. They name the software, not the institution: gonetdicom announces
`ae.ImplementationClassUID` and `ae.ImplementationVersionName` by default, so a
log line can tell you which vendor's stack sent a malformed request.

## The title is not a credential {#not-a-credential}

An AE title is a claim. Any client can send any calling title, so a title cannot
prove who connected — `RequiredCallingAETitles` raises the cost of a mistake and
nothing more. Real authentication is either TLS client certificates
(`ae.Config.TLS`) or User Identity Negotiation (`ae.Config.UserIdentity` on the
SCU, `ae.ServerConfig.OnUserIdentity` on the SCP), and both need a decision about
where the credential lives outside the association.

What the title is good for is everything short of that: routing a request to the
right service, writing an audit line that names the caller as it named itself,
and refusing a peer that is plainly misconfigured. Use it that way, and treat
`AssocInfo` as untrusted input — an unknown (address, title) pair should fail a
registry lookup rather than pass it.

## See also {#see-also}

- [Presentation contexts](/gonetdicom/concepts/presentation-contexts) — what an association may
  carry, and how the peer decides
- [Associations](/gonetdicom/concepts/association) — the exchange the title appears in
- [SCU](/gonetdicom/scu) and [SCP](/gonetdicom/scp) — the two roles in code
