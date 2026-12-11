---
title: "godicom 示例"
---

Go 示例可分别保存成 `main.go`。先在示例目录初始化模块并安装依赖，再运行所需示例。涉及 DICOM 输入时，在命令后传入对应路径。

```bash
go mod init dicom-example
go get github.com/godicom-dev/godicom@v0.41.0
go run main.go
```

## 通用示例 {#by-task}

### 比较两个文件的元数据 {#compare}

传入两个 DICOM 文件路径。输出变化的字段，并区分标签缺失与空值。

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

### 在内存中往返读写 Unicode 人名 {#unicode}

设置 UTF-8 字符集，在内存中编码并读回裸数据集。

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

### 查看数据集层级 {#tree}

安装命令行工具并查看嵌套序列。标签筛选也可以搜索序列内部。

```bash
go install github.com/godicom-dev/godicom/cmd/godicom@v0.41.0
godicom show image.dcm
godicom show -t TreatmentMachineName rtplan.dcm
```

## 图像与波形 {#image-processing}

### 解码首帧像素 {#first-frame}

传入图像文件。解码后的原始字节保留样本位宽，可交给下游处理。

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

### 解码波形通道 {#waveform}

传入波形实例，打印第 0 个复用组各通道的首个采样值。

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

## 读写文件 {#input-output}

### 列出 RT Plan 射束 {#rt-plan}

传入 RT Plan 文件，逐项打印 Beam Sequence 中的射束名称。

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

### 读取 DICOM 文件集 {#file-set}

传入 DICOMDIR 路径，列出其中引用的文件。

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

### 重写 Part 10 文件 {#rewrite}

使用两个不同路径。命令会重新读取输出文件并检查元素数量。

```bash
godicom readcopy input.dcm output.dcm
```

## 元数据处理 {#metadata-processing}

### 修改标识并清除私有标签 {#edit-identifiers}

传入输入和输出路径。此示例只修改少量字段，其他标签和图像仍可能含有标识信息。共享数据时应采用正式的去标识化流程。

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

### 添加私有字典条目 {#private-dictionary}

使用独立的字典。读文件时可与 godicom.Standard() 组合后，通过 ReadOptions.Dictionary 传入。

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

## 更多 Go 示例 {#go-examples}

[Go 包里的可执行示例](https://pkg.go.dev/github.com/godicom-dev/godicom#pkg-examples) · [像素数据指南](/zh/godicom/pixel-data) · [波形和文件集指南](/zh/godicom/advanced)
