---
title: "Waveforms, file-sets, overlays, and SR"
---

## Waveforms {#waveforms}

DICOM waveforms live in `WaveformSequence`. Each item describes a multiplex group with its own channel count, sample interpretation, and sampling frequency. Use the waveform helpers to decode samples before plotting or exporting them. Check the group and channel indices before combining data from different groups.

```go
waveform, err := waveforms.MultiplexArray(file.Dataset, 0)
if err != nil {
    return err
}
fmt.Println(waveform.Sample(0))
```

[Waveform examples and supported operations](https://github.com/godicom-dev/godicom#waveforms)

## File-sets and DICOMDIR {#file-sets}

Use the file-set API when opening a directory with a DICOMDIR or creating an interchange file-set. A DICOMDIR indexes the files it references. Keep those files and their relative paths together when moving the file-set.

```go
fileSet, err := godicom.OpenFileSet("DICOMDIR", nil)
if err != nil {
    return err
}
for _, instance := range fileSet.Instances() {
    fmt.Println(instance.Path())
}
```

[DICOMDIR examples](https://github.com/godicom-dev/godicom#dicomdir)

## Overlays and structured reports {#overlays-and-sr}

Overlays are bit planes associated with an image. Use the overlay helpers to read them along with their dimensions and origin. Use the `sr` package when working with DICOM coded terminology.

[Overlay examples](https://github.com/godicom-dev/godicom#overlays) · [Structured terminology examples](https://github.com/godicom-dev/godicom#coded-terminology-sr)
