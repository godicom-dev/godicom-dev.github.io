# gonetdicom service examples

## Run an example {#run-an-example}

Run the loopback programs from the gonetdicom repository root. In the code excerpts, `assoc` is an association opened with `ae.Dial` and a negotiated presentation context for the target service.

## Service code examples {#example-applications}

- [Basic Worklist Management](./examples/basic-worklist) <span id="worklist"></span>
- Query/Retrieve
  - [Query/Retrieve (Find)](./examples/qr-find) <span id="find"></span>
  - [Query/Retrieve (Get)](./examples/qr-get) <span id="get"></span>
  - [Query/Retrieve (Move)](./examples/qr-move) <span id="move"></span>
- [Storage](./examples/storage) <span id="storage"></span>
- [Verification](./examples/verification) <span id="verification"></span>

The N-services — display system management, MPPS, and print management — have
no example program in the repository yet, so there is nothing here to point at.
The DIMSE-N calls themselves are documented on the [SCU](./scu) page.

## DICOMweb {#dicomweb}

Run the HTTP storage, query, and retrieval example.

```bash
go run ./examples/dicomweb
```

[DICOMweb](./dicomweb)
