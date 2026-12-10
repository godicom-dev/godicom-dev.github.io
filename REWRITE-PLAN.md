# Docs rewrite plan — mirroring pydicom and pynetdicom

Written after measuring both reference doc sets. Every page below names the
Python page it answers to, so "对照 py 的" is checkable rather than a feeling.

Numbers that set the target:

| | pages | words (prose) |
|---|---:|---:|
| pydicom user guide + tutorials | 37 | 22,923 |
| pynetdicom user + tutorials + examples + service_classes + apps | 63 | 48,747 |
| this site, godicom chapter | 10 | 5,459 |
| this site, gonetdicom chapter | 17 | 2,348 |

Disposition key: **keep** (content stands, move or trim), **rewrite** (the page
exists but its depth or framing is wrong), **new**, **drop** (do not copy).

## godicom — answers to pydicom `doc/guides/user` + `doc/tutorials`

| target page | pydicom source | disposition |
|---|---|---|
| `/godicom/` getting started | `index.rst`, `installation`, `quick_start` | rewrite |
| `/godicom/what-is-dicom` | `user/what_is_dicom` (331 w) | new |
| `/godicom/datasets` | `user/base_element` (1,259 w), `tutorials/dataset_basics` | rewrite |
| `/godicom/element-value-types` | `guides/element_value_types` (1,059 w) | new |
| `/godicom/private-elements` | `user/private_data_elements` (882 w) | new (data is in `datasets.md` today) |
| `/godicom/writing-files` | `user/writing_files` (564 w) | new (a section today) |
| `/godicom/pixel-data` | `user/working_with_pixel_data` (849 w) | rewrite |
| `/godicom/overlays` | `user/working_with_overlays` (451 w) | new (a section today) |
| `/godicom/waveforms` | `user/working_with_waveforms` (388 w) | new (a section today) |
| `/godicom/image-handlers` | `user/image_data_handlers` (683 w), `image_data_compression` (473 w) | rewrite of the codec pages, adapter-shaped |
| `/godicom/diagnostics` | pydicom has no counterpart (its `config` warning modes are the nearest) | keep |
| `/godicom/json` | `tutorials/dicom_json` (483 w) | keep, extend |
| `/godicom/logging` | no counterpart | keep |
| `/godicom/cli` | `guides/cli/*` (1,299 w across 5) | rewrite |
| `/godicom/advanced` | `reference/fileset`, `reference/sr`, `reference/waveforms` | rewrite, split by subject |
| `/godicom/best-practices` | `user/best_practices` (593 w) | new |
| tutorials: datasets, pixel data ×3, filesets, sr, json | `tutorials/*` (7,681 w) | new, 6 pages |
| `/godicom/reference` | `reference/index` (19 subject groups, autodoc) | keep as link table + add a task→API index |
| release notes | `release_notes/*` (37 pages) | new, generated from CHANGELOG.md |

Not copied: `decoding/`+`encoding/` plugin guides as written — they document
Python entry points. The equivalent is a codec matrix page, already partly
written under `goopenjpeg` / `golibjpeg` / `gorle`.

## gonetdicom — answers to pynetdicom `docs/user` + `tutorials` + `examples` + `service_classes`

| target page | pynetdicom source | disposition |
|---|---|---|
| `/gonetdicom/` getting started | `index.rst`, `user/installation` | rewrite |
| `/gonetdicom/concepts/uids` | `concepts_uids` (251 w) | new |
| `/gonetdicom/concepts/information-model` | `concepts_information_model` (498 w) | new |
| `/gonetdicom/concepts/application-entity` | `concepts_ae` (36 w) + `user/ae` (241 w) | new |
| `/gonetdicom/concepts/presentation-contexts` | `concepts_contexts` (327 w) | new |
| `/gonetdicom/concepts/association` | `concepts_association` (272 w) | new |
| `/gonetdicom/presentation/negotiation` | `presentation_introduction` + `_negotiation` + `_requestor` + `_acceptor` (1,078 w) | new, 1 page |
| `/gonetdicom/presentation/role-selection` | `presentation_role_selection` (417 w) | new |
| `/gonetdicom/presentation/private-contexts` | `presentation_private` (145 w) | new |
| `/gonetdicom/events/types` | `events_types` (429 w) | new |
| `/gonetdicom/events/handlers` | `events_handlers` (248 w) + repo `docs/adr/0002` | new |
| `/gonetdicom/scu` | `user/ae_scu` (832 w) | keep, deepen |
| `/gonetdicom/scp` | `user/ae_scp` (1,060 w) | keep, deepen |
| `/gonetdicom/associations` | `user/association_requesting` (712 w) + `_accepting` (436 w) | rewrite |
| `/gonetdicom/dicomweb` | no counterpart | keep |
| tutorial: write an SCU | `tutorials/create_scu` (2,356 w) | new |
| tutorial: write an SCP | `tutorials/create_scp` (1,726 w) | new |
| examples ×10 | `docs/examples/*` (3,317 w) | 6 rewrite against real programs; 4 blocked on programs that do not exist |
| service classes | `docs/service_classes/*` (23 pages, 19,783 w) | new, **6 pages only** — the services the code implements |
| `/gonetdicom/reference` | `reference/index` (36 modules) | keep as link table |
| changelog | `docs/changelog/*` (24 pages) | new, generated from CHANGELOG.md |

Not copied: `docs/apps/*` (14,411 w) — it documents pynetdicom's console
scripts. gonetdicom has no `cmd/`; the equivalent content is the example
programs, already counted above.

## Rules for every page

1. Both languages in the same commit. `npm run check` fails otherwise.
2. Code in a page must come from a program that runs. Anything citing
   `examples/<name>` cites a directory that exists.
3. Claims about behaviour get checked against the source, not against the
   pydicom page — pydicom documents Python objects that have no Go twin
   (numpy arrays, dynamic attributes, `config` globals).
4. A page that cannot be written honestly gets dropped, not stubbed.
