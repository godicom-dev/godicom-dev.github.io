---
title: "波形、文件集、叠加层与结构化报告"
---

## 波形 {#waveforms}

DICOM 波形存放在 `WaveformSequence`。每项描述一个复用组，包含通道数、样本解释和采样频率。绘图或导出前，先用波形 API 解码样本。合并不同组的数据前，核对组和通道的索引。

```go
waveform, err := waveforms.MultiplexArray(file.Dataset, 0)
if err != nil {
    return err
}
fmt.Println(waveform.Sample(0))
```

[波形示例与支持的操作](https://github.com/godicom-dev/godicom#waveforms)

## 文件集与 DICOMDIR {#file-sets}

打开带 DICOMDIR 的目录或创建交换用文件集时，使用文件集 API。DICOMDIR 索引其引用的文件。移动文件集时，要一并保留这些文件及其相对路径。

```go
fileSet, err := godicom.OpenFileSet("DICOMDIR", nil)
if err != nil {
    return err
}
for _, instance := range fileSet.Instances() {
    fmt.Println(instance.Path())
}
```

[DICOMDIR 示例](https://github.com/godicom-dev/godicom#dicomdir)

## 叠加层与结构化报告 {#overlays-and-sr}

叠加层是与图像关联的位平面。读取时，同时取出尺寸和原点。处理 DICOM 编码术语时，可使用 `sr` 包。

[叠加层示例](https://github.com/godicom-dev/godicom#overlays) · [编码术语示例](https://github.com/godicom-dev/godicom#coded-terminology-sr)
