---
title: "Basic Worklist Management"
---

## Worklist SCP {#scp}

Save this program as main.go in a module that depends on gonetdicom and run go run . It listens on loopback port 11112 and returns one demo record. Use OnCFind to filter records against the request in a real service.

```go
package main

import (
	"context"
	"log"
	"net"

	"github.com/godicom-dev/godicom"
	"github.com/godicom-dev/godicom/uid"
	"github.com/godicom-dev/gonetdicom/ae"
	"github.com/godicom-dev/gonetdicom/dimse"
)

func main() {
	step := godicom.NewDataset()
	step.Set(godicom.NewElement(godicom.MustTag("ScheduledStationAETitle"), godicom.VRAE, "CTSCANNER"))
	step.Set(godicom.NewElement(godicom.MustTag("ScheduledProcedureStepStartDate"), godicom.VRDA, "20181005"))
	step.Set(godicom.NewElement(godicom.MustTag("Modality"), godicom.VRCS, "CT"))

	worklist := godicom.NewDataset()
	worklist.Set(godicom.NewElement(godicom.MustTag("PatientName"), godicom.VRPN, "DEMO^PATIENT"))
	if err := worklist.SetSequence(godicom.MustTag("ScheduledProcedureStepSequence"),
		godicom.NewSequence([]*godicom.Dataset{step})); err != nil {
		log.Fatal(err)
	}

	listener, err := net.Listen("tcp", "127.0.0.1:11112")
	if err != nil {
		log.Fatal(err)
	}

	err = ae.Serve(context.Background(), listener, ae.ServerConfig{
		AETitle:                  "ANY-SCP",
		AcceptedAbstractSyntaxes: []string{string(uid.ModalityWorklistInformationModelFind)},
		OnCFind: ae.FindMatches([]ae.FindMatch{
			{Status: dimse.StatusPending, Identifier: worklist},
		}),
	})
	if err != nil {
		log.Fatal(err)
	}
}
```

## Worklist SCU {#scu}

This complete SCU queries an MWL provider on `127.0.0.1:11112`. Change `ANY-SCP` to the provider’s AE title and replace the station and date with values in its worklist. Save the program as `main.go` in a Go module that depends on gonetdicom, then run `go run .`.

```go
package main

import (
	"context"
	"fmt"
	"log"
	"time"

	"github.com/godicom-dev/godicom"
	"github.com/godicom-dev/godicom/uid"
	"github.com/godicom-dev/gonetdicom/ae"
)

func main() {
	if err := query(); err != nil {
		log.Fatal(err)
	}
}

func query() error {
	ctx, cancel := context.WithTimeout(context.Background(), 15*time.Second)
	defer cancel()

	model := string(uid.ModalityWorklistInformationModelFind)
	step := godicom.NewDataset()
	step.Set(godicom.NewElement(godicom.MustTag("ScheduledStationAETitle"), godicom.VRAE, "CTSCANNER"))
	step.Set(godicom.NewElement(godicom.MustTag("ScheduledProcedureStepStartDate"), godicom.VRDA, "20181005"))
	step.Set(godicom.NewElement(godicom.MustTag("Modality"), godicom.VRCS, "CT"))

	identifier := godicom.NewDataset()
	identifier.Set(godicom.NewElement(godicom.MustTag("PatientName"), godicom.VRPN, "*"))
	if err := identifier.SetSequence(godicom.MustTag("ScheduledProcedureStepSequence"),
		godicom.NewSequence([]*godicom.Dataset{step})); err != nil {
		return err
	}

	assoc, err := ae.Dial(ctx, ae.Config{
		AETitle: "MWLSCU",
		PresentationContexts: []ae.PresentationContext{{
			ID:               1,
			AbstractSyntax:   model,
			TransferSyntaxes: []string{string(uid.ImplicitVRLittleEndian)},
		}},
	}, "127.0.0.1:11112", "ANY-SCP")
	if err != nil {
		return fmt.Errorf("associate: %w", err)
	}
	defer assoc.Abort()

	matches, err := assoc.CFind(ctx, ae.FindRequest{
		QueryModel: model, IdentifierData: identifier,
	})
	for _, match := range matches {
		fmt.Printf("C-FIND query status: 0x%04x\n", match.Status)
		if match.Identifier != nil {
			fmt.Println(match.Identifier)
		}
	}
	if err != nil {
		return fmt.Errorf("C-FIND: %w", err)
	}
	return assoc.Release(ctx)
}
```

The program prints pending and final C-FIND statuses. A pending response may carry a matching dataset.

