# S1 result: Chromium PDF determinism, image fidelity, compositing cost

Date 2026-12-11. Windows 11, Node 24.19.0, Playwright 1.66.0 (Chromium 160.0.8195.19, headless shell), pdfjs-dist 6.5.438, @napi-rs/canvas 1.2.1, marked 18.4.1 for md to html.
Throwaway code in `spikes/pdf/` (own npm project; outputs in `spikes/pdf/out/`, gitignored).

## Decision

**S1 passes. The plan's determinism design holds, with one addition.** Two exports of the same document differ in the two date fields, and, when the second render happens in an already-used browser process, also in 47 single-byte tag-tree ids. Both are fixed-width and are normalised in place (same byte length, xref untouched). After that, three exports from two different browser states are byte-identical (one `sha256`), reopen cleanly in pdfjs, and the 4K image is embedded losslessly at 3840 x 2160. No fallback needed (not "identical rasters + text only"); compositing in the page is fast enough (no Node fallback needed).

Addition to plan decision 4: the in-place patch must do **two** things, not one:
1. `/CreationDate` and `/ModDate` -> fixed `D:20260101000000+00'00'` (or the version's timestamp, same 23 chars).
2. Renumber the tag-tree node ids `(node00000154)` by rank to `(node00000001)...` (same 8 digits, order preserving), or print one throwaway page first in each browser process (warm-up) so the counter state is stable. Doing the renumber is cheap (47 token writes) and does not depend on process history, so use it; the warm-up is a second belt.

## What ran

```
cd spikes/pdf
npm install                      # playwright 1.66.0, pdfjs-dist 6.5.438, @napi-rs/canvas 1.2.1, marked
npx playwright install chromium
node s1-render.mjs               # A, B (2 s later, new context, same browser), C (2 s later, fresh browser process)
node s1-diff.mjs                 # byte diff, classified by enclosing PDF object  -> out/s1-diff.txt
node s1-patch.mjs                # date patch, id renumber, pdfjs reopen, image extraction -> out/s1-patch.txt
node s1-pool.mjs                 # 12 renders in one browser (sequential, same page, concurrent) + 3 fresh processes
node s1-jpeg.mjs                 # JPEG embedded as original bytes?
node s1-composite.mjs            # 3840x2160 compositing in a page vs Node
```

Input: `assignment/samples/02-webhook-delivery-runbook/document.md` through `marked` (gfm), `<base href>` on the sample folder so `./images/x.png` resolves, plan print CSS (A4, margins 18/20/16 mm, `preferCSSPageSize`). Options: `page.pdf({ preferCSSPageSize: true, printBackground: true, tagged: true, outline: true })`.
Output: 7 pages, 1,516,121 bytes, `page.pdf` 1.0-1.1 s (page already loaded).

## 1. Byte diff

| Pair | Same length | Differing ranges | Differing bytes |
| --- | --- | --- | --- |
| A vs B (same browser process, new context, 2 s later) | yes (1,516,121) | 49 | 51 |
| A vs C (fresh browser process, 4 s later) | yes | 2 | 4 |

A vs C (full list): obj 1 (the `/Info` dictionary, `/Creator (Chromium) /Producer (Skia/PDF m160)`): bytes [100..102) in `/CreationDate (D:20261211133749+00'00')` and [135..137) in `/ModDate`, the seconds field ("49" vs "56"). Nothing else.

A vs B, the 49 ranges are:

| Ranges | Object | What | Change |
| --- | --- | --- | --- |
| 2 | obj 1 `/Info` | `/CreationDate`, `/ModDate` seconds digits (offsets 100..102, 135..137) | `49` vs `52` |
| 40 | obj 175, 177, 179, 181, 183 (`/S /TH`) and 186, 192, ... 296 (`/S /TD`), all `/Type /StructElem` in the table tag tree | the last digit of `/ID (node000001NN)` (TH) and of `/A [<</O /Table /Headers [(node000001NN)]>>` (TD), e.g. offsets 1399098, 1399385, ..., 1412363 | `node00000154` -> `node00000155`, `56` -> `57`, ... `62` -> `63` |
| 7 | obj 407, the name tree (`/Limits [(node00000154) (node00000162)] /Names [...]`) | the same ids in `/Limits` and `/Names` keys, offsets 1423691 ... 1423822 | same +1 |

No difference in page content streams, fonts, images, xref, trailer or `startxref`: **the file length and all object offsets are identical**, so in-place edits are safe. There is no `/ID` in the trailer and no XMP metadata stream (no extra hidden date).

Cause: Chromium's accessibility node ids go into the tagged-PDF tree as `node%08d`. The counter is per browser process: the first render in a process gets ids 154..162, every later render in that process gets 155..163 (all 5 distinct table-header ids shift by 1 and stay at +1 forever after).

Pool experiment (`s1-pool.mjs`, out/s1-pool.txt): 12 renders in one browser (6 new-context sequential, 3 on the same page, 3 concurrent): after date patching there are **2 distinct hashes of 12** (render 1 differs from renders 2-12). After date patch + id renumber: **1 distinct hash of 12**. Three renders in three fresh browser processes: 1 distinct hash (the same as render 1). Browser launch + close costs about 480 ms, so "fresh process per export" is a valid but unnecessary alternative.

## 2. In-place patch and proof it is not corrupted

Patch (`patchlib.mjs`): regex `/(CreationDate|ModDate) \(D:\d{14}...\)` replaced with `D:20260101000000+00'00'` (23 chars, same width as Chromium's), then ranks of `(nodeNNNNNNNN)` rewritten to `00000001..` (5 distinct ids, 47 tokens).

| Check | Result |
| --- | --- |
| Length preserved | pass (1,516,121) |
| Dates only: A == C | identical (same sha); A == B not identical (47 id bytes remain) |
| Dates + ids: A == B == C | **byte-identical**, `sha256 13763aa4bfc7c7930d8023a6851de7fe6935e45e5920ddb7102706d8fdfa4e27` |
| pdfjs reopen of patched file | pass: 7 pages, 8,923 extracted chars, outline 1 top-level entry, struct tree present, `CreationDate` reads back `D:20260101000000+00'00'` |
| Extracted text patched vs original | identical; contains "Webhook Delivery", "End-to-End Delivery Architecture", "Event Envelope Schema", "HMAC-SHA256" |

(pdfjs does not verify xref strictly, but since length and offsets never change, xref/`startxref` are untouched by construction.)

## 3. Embedded images (raw XObject parse + pdfjs operator list)

| obj | Pixels in PDF | Filter | Source |
| --- | --- | --- | --- |
| 7 | 2400 x 1100 | FlateDecode | webhook-architecture-flow.png (PNG decoded and re-deflated, lossless) |
| 15 | **3840 x 2160** | FlateDecode (24,883,200 B inflated = 3840 x 2160 x 3 RGB8) | **delivery-logs-4k.png** |
| 18 | 2560 x 1440 | FlateDecode | retry-policy-editor.png |
| 21 | 2560 x 1440 | DCTDecode, 304,518 B | incident-alert-timeline.jpg: **byte-identical to the source file** |

- **Requirement met: 3840 x 2160, not resampled.** Stronger: the inflated stream compared to the source PNG decoded with `@napi-rs/canvas` has **0 mismatching channel values, max delta 0**, so it is pixel-exact.
- pdfjs operator list agrees: `p4 3840x2160` (and p1 2400x1100, p5 and p6 2560x1440).
- Consequences for the plan: an unedited JPEG can be shown as embedded original bytes (test: stream bytes equal the file). PNGs are stored as raw RGB deflate (PDF is larger than the source: 650 KB stream for a 743 KB PNG here, fine). Transparent PNGs get an `/SMask` (not tested in this spike; sample 03's transparent diagram is for U8/S-later).
- Placement note for the PDF-structure test: the images are painted via normal `cm` + `Do`; the CTM tracking in `s2-check.mjs` recovers their page box in mm (used for S2).

## 4. Compositing 3840 x 2160 (in a page vs Node)

In-page (headless shell, `--enable-precise-memory-info`): fetch data URL, `createImageBitmap`, `drawImage` on a 3840 x 2160 canvas, stroke rect and text, 24 px mosaic over 1200 x 600 via `getImageData`, then `toBlob('image/png')`. Six runs, first cold.

| Phase | Time (warm) |
| --- | --- |
| decode (`fetch` + `createImageBitmap`) | 77-118 ms |
| `drawImage` | 9-10 ms |
| annotation + mosaic | 9-10 ms |
| `toBlob` PNG | 67-90 ms |
| **total** | **median 183 ms, p95 204 ms** (cold run 187 ms) |

Memory (working set of all headless-shell processes, shared pages double counted, so an upper bound): idle 186 MB, **peak during compositing 355 MB (+169 MB)**, 287 MB after (GC lag). JS heap grows by about 3 MB; the canvas backing store (3840 x 2160 x 4 = 33 MB) is GPU/process memory, not JS heap. Output PNG 949 KB.

Node `@napi-rs/canvas` 1.2.1 same work: load+draw 43 ms, annotate 22 ms, **PNG encode 563 ms (default level)**, total about 620 ms, process RSS ~260 MB. So the page is about 3x faster, mainly because Chromium encodes PNG much faster. Note for U8: the browser path and the Node path both exist in the plan; decide by where the compositor runs, but neither is a bottleneck (well inside the 60 s job timeout).

## Pass/fail

| Check | Result |
| --- | --- |
| Two exports differ only in date fields | **partial**: dates plus 47 tag-id bytes when the render is not the first in its browser process; dates only for fresh processes |
| All differences fixed-width and patchable in place | pass |
| Patched files byte-identical (A, B, C) | pass (one sha256) |
| Patched file reopens in pdfjs (pages, text, outline, struct tree) | pass |
| 4K image embedded at 3840 x 2160, not resampled | pass (pixel-exact) |
| JPEG embedded as original bytes | pass (byte-identical) |
| Composite 3840 x 2160 in page: time and memory | pass (about 185 ms, +170 MB peak) |

## Caveats

- One Chromium build (160.0.8195.19) and one OS. A different Chromium build or OS can change fonts, layout and byte content; determinism is claimed per pinned Playwright version and renderer image (the plan's cache key already includes the renderer version). The spike used system Arial; the real print CSS will use `@fontsource` fonts served locally, which should not change the conclusion but the determinism test (P-later) must prove it.
- Dates are patched by regex on the raw bytes. If a future Chromium adds an XMP stream or `/ID`, the regex misses it; the determinism test (3 exports, equal sha) is the tripwire.
- `node` ids: if the tag tree ever contains more than 99,999,999 ids the width changes; not a practical concern.
