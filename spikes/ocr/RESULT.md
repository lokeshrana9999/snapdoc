# S4 result: tesseract.js OCR on billing-redaction-screen.png

**Decision: PASS. P1.2 (smart redaction) ships.** 3/3 targets found at native 1x in about 2.7 s recognize (limit 8 s). The 2x upscale retry was not needed and is worse (IBAN lost, 2x slower).

## Command

```
cd spikes/ocr
npm install
node run.mjs --all     # runs 1x then 2x and reports both
node run.mjs --scales 1   # 1x only (default stops at the first passing scale)
```

Image: `assignment/samples/03-checkout-visual-audit/images/billing-redaction-screen.png` (2560x1440). No network at run time: `langPath` is `node_modules/@tesseract.js-data/eng/4.0.0` (`gzip: true`), `cachePath` is `out/cache`, and `tesseract.js-core` and the worker script come from `node_modules`. Versions: tesseract.js 7.0.0, @tesseract.js-data/eng 1.0.0, @napi-rs/canvas 1.2.1.

## Environment

- Node v24.19.0, win32 10.0.26300
- Intel i7-11800H, 16 threads (tesseract.js uses one worker; single-threaded recognize)

## Timings

| Run | Worker creation | recognize() | Found |
|---|---|---|---|
| 1x (native), `--all` run | 596 ms | 2836 ms | 3/3 |
| 1x, repeat | 446 ms | 2667 ms | 3/3 |
| 1x, repeat | 425 ms | 2613 ms | 3/3 |
| 2x upscale (5120x2880) | (same worker) | 5223 ms | 2/3 (IBAN missing) |

Worker creation is timed separately from `recognize()`. The 2x timing excludes the canvas upscale itself.

## Targets at 1x (boxes in native pixels, `x0,y0,x1,y1`)

| Target | Matched text | Box | Pattern |
|---|---|---|---|
| IBAN | `DE89 3704 0044 0532 0130 00` | 576,425 - 979,444 | `[A-Z]{2}\d{2}( ?[A-Z0-9]{4}){2,7}( ?[A-Z0-9]{1,4})?` over the joined words of one line (6 words merged into one box) |
| PAN / tax id | `AABCN4821K` | 574,652 - 724,692 | `[A-Z]{5}[0-9]{4}[A-Z]` |
| ERP webhook key | `erp_secret_7f3a91cob2e8441d` | 575,1021 - 930,1043 | `[a-z]+_secret_[A-Za-z0-9_]+` |

Debug image with the boxes drawn: `out/debug-1x.png` (and `out/debug-2x.png`). Viewed by eye: all three boxes sit on the right text (IBAN field, Tax ID field, ERP Webhook Key field).

## 2x upscale

PAN and key were found with the same boxes (within 1 px after dividing by 2). The IBAN was not matched (OCR read the prefix `DE89` as `DESY`, so the IBAN regex failed; the digit groups were fine). So 2x is not a fallback worth wiring in for this image; if a later sample fails at 1x, 2x is a possible retry but should not be the default.

## Caveats for the P1.2 implementation

- OCR misreads characters inside the key: the image says `erp_secret_7f3a91c0b2e8441d` (zero), OCR returned `...c0b...` as `cob`. Pattern matching on the character class tolerates this, but never compare the OCR text to the real secret. Use the key-like pattern to place a box, nothing more.
- Boxes are word level and a little loose: the PAN box is 40 px tall for about 22 px of text (it starts roughly 12 px above the glyphs). Add padding for blur, do not trust tight edges. Boxes are in the coordinate space of the image passed to the worker, so divide by the scale if upscaling.
- Word merging needs line-level grouping: the IBAN arrives as six words. Join the words of a line with single spaces, regex the joined text, map the match span back to words, union their boxes (done in `run.mjs`).
- v7 API note: `recognize(img, {}, { blocks: true })` is needed to get words and boxes; `data.blocks[].paragraphs[].lines[].words[]`.
- Cost: about 0.45 s to create the worker plus about 2.7 s per 2560x1440 screenshot on this machine; a browser worker was not measured here and may differ, so reserve headroom (the 8 s bar leaves about 3x). Load the 11 MB `eng.traineddata.gz` locally (the `4.0.0_best_int` 3 MB variant also ships in the package and is a smaller option to test in the browser).
- Other patterns in the plan (email, card with Luhn) were not exercised by this spike; only the three required targets were.
