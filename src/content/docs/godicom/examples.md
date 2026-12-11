---
title: "godicom examples"
---

Save each Go example separately as `main.go`. Initialize a module and add the dependency once. For file-based examples, pass the indicated paths after the command.

```bash
go mod init dicom-example
go get github.com/godicom-dev/godicom@v0.41.0
go run main.go
```

## General examples {#by-task}

### Compare selected metadata {#compare}

Reports changed values and distinguishes a missing tag from an empty value. Pass two DICOM paths.

```go
package main

import (
    "fmt"
    "github.com/godicom-dev/godicom"
    "log"
    "os"
)

func main() {
    if len(os.Args) != 3 { log.Fatal("usage: go run main.go left.dcm right.dcm") }
    left, err := godicom.ReadFile(os.Args[1], &godicom.ReadOptions{StopBeforePixels: true})
    if err != nil { log.Fatal(err) }
    right, err := godicom.ReadFile(os.Args[2], &godicom.ReadOptions{StopBeforePixels: true})
    if err != nil { log.Fatal(err) }
    for _, key := range []string{"PatientID", "Modality", "StudyInstanceUID"} {
     tag := godicom.MustTag(key)
     a, aOK := left.GetString(tag)
     b, bOK := right.GetString(tag)
     if a != b || aOK != bOK { fmt.Printf("%s: %q (present=%t) → %q (present=%t)\n", key, a, aOK, b, bOK) }
    }
}
```

### Round-trip a Unicode name in memory {#unicode}

Uses UTF-8 Specific Character Set and encodes a raw dataset without creating a file.

```go
package main

import (
    "fmt"
    "github.com/godicom-dev/godicom"
    "log"
    "github.com/godicom-dev/godicom/uid"
)

func main() {
    ds := godicom.NewDataset()
    ds.Set(godicom.NewElement(godicom.MustTag("SpecificCharacterSet"), godicom.VRCS, "ISO_IR 192"))
    ds.Set(godicom.NewElement(godicom.MustTag("PatientName"), godicom.VRPN, "王^小明"))
    encoded, err := ds.Encode(uid.ExplicitVRLittleEndian)
    if err != nil { log.Fatal(err) }
    reopened, err := godicom.DecodeDatasetStrict(encoded, uid.ExplicitVRLittleEndian)
    if err != nil { log.Fatal(err) }
    name, ok := reopened.GetString(godicom.MustTag("PatientName"))
    if !ok { log.Fatal("missing PatientName") }
    fmt.Println(name)
}
```

### Display the dataset tree {#tree}

Install the CLI and display nested sequence items. The tag filter can also search inside sequences.

```bash
go install github.com/godicom-dev/godicom/cmd/godicom@v0.41.0
godicom show image.dcm
godicom show -t TreatmentMachineName rtplan.dcm
```

## Images and waveforms {#image-processing}

### Decode the first pixel frame {#first-frame}

Pass an image file. Raw decoded bytes retain the source sample width and are ready for downstream processing.

```go
package main

import (
    "fmt"
    "github.com/godicom-dev/godicom"
    "github.com/godicom-dev/godicom/pixels"
    "log"
    "os"
)

func main() {
    if len(os.Args) != 2 { log.Fatal("usage: go run main.go image.dcm") }
    file, err := godicom.ReadFile(os.Args[1], nil)
    if err != nil { log.Fatal(err) }
    frame, err := file.PixelBytes(pixels.WithFrameIndex(0), pixels.WithRaw(true))
    if err != nil { log.Fatal(err) }
    fmt.Printf("decoded frame: %d bytes\n", len(frame))
}
```

### Decode waveform channels {#waveform}

Pass a waveform instance to print the first sample across channels in multiplex group zero.

```go
package main

import (
    "fmt"
    "github.com/godicom-dev/godicom"
    "github.com/godicom-dev/godicom/waveforms"
    "log"
    "os"
)

func main() {
    if len(os.Args) != 2 { log.Fatal("usage: go run main.go waveform.dcm") }
    file, err := godicom.ReadFile(os.Args[1], nil)
    if err != nil { log.Fatal(err) }
    group, err := waveforms.MultiplexArray(file.Dataset, 0)
    if err != nil { log.Fatal(err) }
    fmt.Println("first sample across channels:", group.Sample(0))
}
```

## Input and output {#input-output}

### List RT Plan beams {#rt-plan}

Pass an RT Plan file to list the Beam Name for each item in Beam Sequence.

```go
package main

import (
    "fmt"
    "github.com/godicom-dev/godicom"
    "log"
    "os"
)

func main() {
    if len(os.Args) != 2 { log.Fatal("usage: go run main.go rtplan.dcm") }
    file, err := godicom.ReadFile(os.Args[1], nil)
    if err != nil { log.Fatal(err) }
    beams, ok := file.GetSequence(godicom.MustTag("BeamSequence"))
    if !ok { log.Fatal("missing BeamSequence") }
    for _, beam := range beams.ItemsCopy() {
     name, _ := beam.GetString(godicom.MustTag("BeamName"))
     fmt.Println(name)
    }
}
```

### Read a DICOM file-set {#file-set}

Pass a DICOMDIR path to list the referenced files.

```go
package main

import (
    "fmt"
    "github.com/godicom-dev/godicom"
    "log"
    "os"
)

func main() {
    if len(os.Args) != 2 { log.Fatal("usage: go run main.go path/to/DICOMDIR") }
    fileSet, err := godicom.OpenFileSet(os.Args[1], nil)
    if err != nil { log.Fatal(err) }
    for _, instance := range fileSet.Instances() { fmt.Println(instance.Path()) }
}
```

### Rewrite a Part 10 file {#rewrite}

Use two different paths. The CLI reopens the output and checks the dataset element count.

```bash
godicom readcopy input.dcm output.dcm
```

## Metadata processing {#metadata-processing}

### Edit identifiers and remove private tags {#edit-identifiers}

Pass input and output paths. This edits a few fields, and remaining identifiers may still appear in other tags or pixels. Use a formal de-identification policy for data sharing.

```go
package main

import (
    "github.com/godicom-dev/godicom"
    "log"
    "os"
)

func main() {
    if len(os.Args) != 3 { log.Fatal("usage: go run main.go input.dcm output.dcm") }
    file, err := godicom.ReadFile(os.Args[1], nil)
    if err != nil { log.Fatal(err) }
    file.RemovePrivateTags()
    file.Delete(godicom.MustTag("PatientID"))
    file.Set(godicom.NewElement(godicom.MustTag("PatientName"), godicom.VRPN, "EXAMPLE^ONLY"))
    if err := file.SaveAs(os.Args[2], nil); err != nil { log.Fatal(err) }
}
```

### Register a private dictionary entry {#private-dictionary}

Uses an isolated dictionary. To apply it during reading, pass it via ReadOptions.Dictionary, composed with godicom.Standard().

```go
package main

import (
    "fmt"
    "github.com/godicom-dev/godicom"
    "log"
)

func main() {
    dict := godicom.NewPrivateDictionary()
    tag := godicom.Tag(0x00111001)
    if err := dict.Add("EXAMPLE", tag, godicom.VRLO, "Example private field"); err != nil { log.Fatal(err) }
    entry, ok := dict.Lookup(tag, "EXAMPLE")
    if !ok { log.Fatal("private dictionary entry not found") }
    fmt.Println(entry.Name)
}
```

## More Go examples {#go-examples}

[Executable Go package examples](https://pkg.go.dev/github.com/godicom-dev/godicom#pkg-examples) · [Pixel Data guide](/godicom/pixel-data) · [Waveform and file-set guide](/godicom/advanced)
