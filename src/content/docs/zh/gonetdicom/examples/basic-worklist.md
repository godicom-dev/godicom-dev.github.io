---
title: "基本工作列表管理"
---

## 工作列表服务端（SCP） {#scp}

把下面的程序保存为 main.go，在依赖 gonetdicom 的模块里运行 go run .。服务端监听本机 11112 端口，固定返回一条演示记录。实际业务可在 OnCFind 中按请求条件筛选记录。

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

## 查询客户端（SCU） {#scu}

这个完整的 SCU 程序连接 `127.0.0.1:11112` 上的工作列表服务端。将 `ANY-SCP` 改成对端 AE Title，并把设备和日期改成对端工作列表中已有的值。在依赖 gonetdicom 的 Go 模块中保存为 `main.go`，运行 `go run .`。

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

程序会打印 Pending 和最终 C-FIND 状态。Pending 响应携带匹配的数据集时，程序也会打印它。

