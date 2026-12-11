---
title: "gonetdicom service examples"
---

## Run an example {#run-an-example}

Run the loopback programs from the gonetdicom repository root. In the code excerpts, `assoc` is an association opened with `ae.Dial` and a negotiated presentation context for the target service.

## Service code examples {#example-applications}

- [Basic Worklist Management](/gonetdicom/examples/basic-worklist) <span id="worklist"></span>
- Query/Retrieve
  - [Query/Retrieve (Find)](/gonetdicom/examples/qr-find) <span id="find"></span>
  - [Query/Retrieve (Get)](/gonetdicom/examples/qr-get) <span id="get"></span>
  - [Query/Retrieve (Move)](/gonetdicom/examples/qr-move) <span id="move"></span>
- [Storage](/gonetdicom/examples/storage) <span id="storage"></span>
- [Verification](/gonetdicom/examples/verification) <span id="verification"></span>

The N-services — display system management, MPPS, and print management — have
no example program in the repository yet, so there is nothing here to point at.
The DIMSE-N calls themselves are documented on the [SCU](/gonetdicom/scu) page.

## DICOMweb {#dicomweb}

Run the HTTP storage, query, and retrieval example.

```bash
go run ./examples/dicomweb
```

[DICOMweb](/gonetdicom/dicomweb)
