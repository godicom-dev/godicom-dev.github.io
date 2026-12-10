# Application entities and associations

## AE titles and network addresses {#ae-titles}

An Application Entity (AE) has a title used in DICOM association requests. For an outgoing connection, set the calling title in `ae.Config.AETitle` and pass the called title and TCP address to `ae.Dial`. For an SCP, set its title in `ae.ServerConfig.AETitle`.

## Presentation contexts {#presentation-contexts}

Each presentation context proposes an abstract syntax and one or more transfer syntaxes. The abstract syntax identifies the service or SOP class. The transfer syntax determines how the dataset is encoded. After dialing, use `assoc.Contexts()` to see which contexts were accepted.

For C-STORE, the accepted abstract syntax must match the instance's SOP Class UID. If you send already encoded bytes, the accepted transfer syntax must also match those bytes. `ae.ErrTransferSyntaxMismatch` reports a mismatch. If a C-GET operation returns instances on the same association, configure storage presentation contexts and role selection for the inbound C-STORE operations.

## Association lifecycle {#lifecycle}

Use a context with a timeout for dialing and operations. Call `Release` after completing the exchange, and use `Abort` to clean up on error. Servers use `ae.Serve` with a listener and a context that controls server lifetime.

[Client examples](./scu) · [Server examples](./scp)
