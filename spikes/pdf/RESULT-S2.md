# S2 result: pagination torture (orphan headings, tall figure)

Date 2026-12-11. Same toolchain as S1 (Playwright 1.66.0, Chromium 160.0.8195.19, pdfjs-dist 6.5.438). Throwaway code in `spikes/pdf/`; every generated HTML and PDF is in `spikes/pdf/out/s2/<variant>-<maxheight>/doc-NNN.{html,pdf}` (gitignored), per-doc JSON in `out/s2-*.json`.

## Decision

1. **`h2 { break-after: avoid }` works in Chromium 160 for heading -> text.** 0 orphans in 40 docs, against 2 in the control run without it (so the checker does see them). The wrapper-div fallback also gives 0 of 40, so it is verified as a working fallback but not needed. Plan decision 8 stands.
2. **The plan's tall-figure rule has a bug: `max-height: 250mm` makes "heading directly followed by the tall figure" impossible.** A heading block (about 9.6 mm) plus a 250 mm figure is 259.6 mm, 0.6 mm more than the 259 mm content box. Result: 40 of 40 docs have an orphan heading with `break-after: avoid`, with the wrapper, and with both. Worse, `break-after: avoid` then drops the heading alone onto the page before the figure (a page holding only a heading) instead of leaving it where it was.
   - Fix measured: figure cap **249 mm** passes (h2 directly before the figure, 0/40), but that leaves no room for a caption or an h2 -> h3 chain. With **h2 + h3 + figure + in-figure caption, a 240 mm cap still fails 40/40 and 230 mm passes 0/40** (with `break-after: avoid` alone and with the wrapper).
   - So: **set the global figure cap to 230 mm** (tall 1920 x 3740 prints 118 mm wide, 66% of the text width, 413 dpi, still native pixels), replacing 250 mm in plan section 5 and the "Tall image decision" numbers (250 mm -> 230 mm, 128 mm -> 118 mm, 380 dpi -> 413 dpi). A taller cap only works when nothing sits directly above the image, which the renderer cannot know.
3. **The caption under a figure must be inside it** (`<figure><img><figcaption>`) so it counts in the unbreakable unit. As a separate paragraph after a page-high figure, the caption went to the next page in 40 of 40 docs at caps 245 and 249 (a one-line caption needs about 6 mm). The "italic note directly under an image is its caption, `break-before: avoid`" rule from sample 01 would otherwise have to pull the whole figure with it, which cannot fit for tall images. Print renderer rule: an image paragraph immediately followed by an italic-only paragraph becomes a `<figure>` with `<figcaption>`.
4. The explicit-`break-before: page` fallback from the plan's S2 row is not needed.

## What ran

```
cd spikes/pdf
node s2-run.mjs none:250 avoid:250 wrap:250 both:250          # 40 docs each
node s2-run.mjs avoid:249 avoid:245 wrap:245 both:245         # figure cap sweep, h2 directly above figure
node s2-run.mjs chainavoid:240 chainavoid:230 chainwrap:230   # h2 -> h3 -> figure with figcaption
node s2-fig.mjs                                               # the tall image alone, pushed down 0..39 lines
node s2-show.mjs <variant>-<mm> ...                           # compact per-doc view
```

Generator (`s2-run.mjs`): A4, print CSS from the plan (margins 18 / 20 / 16 mm, printable box 178 x 259 mm), body 10.5 pt / 1.5. Document `n` (n = 0..39) is:

```
FILL001 ... FILL(30+n)        one-line divs, each exactly 15.75 pt (one body line-height)
<h2>HDGA(n)</h2> <p>PARA(n) 3 lines</p>                    heading -> text
<h2>HDGB(n)</h2> <figure><img checkout-fullpage-tall.png></figure>   heading -> tall figure
<p>CAPB(n) caption</p>
```

So each doc pushes both headings 5.56 mm further down than the previous one, and the sweep starts 30 lines (167 mm) in, so the page-1 bottom (about 46.6 lines) is crossed inside the 40 docs: heading A sits within 18 mm of the bottom at n = 11..13, and heading B sweeps the page-1 bottom for n = 0..10. Figure CSS: `max-width: 100%; max-height: <cap>mm; break-inside: avoid` on `figure` and `img`; `page.pdf({preferCSSPageSize, printBackground, tagged, outline})`.

Variants: `none` (control: no heading rule), `avoid` (`h2 { break-after: avoid }`), `wrap` (`<div class="keep">` around heading + next block, `.keep { break-inside: avoid }`), `both`, `chainavoid` / `chainwrap` (h2 -> h3 -> figure with figcaption, `h2, h3 { break-after: avoid }` or wrapper).

## The first checker (`s2-check.mjs`)

pdfjs `getTextContent()` gives every text item with its transform, converted to page number and mm from the top. Markers (`HDGA007`, `PARA007`, ...) are single tokens so they are never split across items. Images come from `getOperatorList()`: a CTM stack over `save/restore/transform`, and at each `paintImageXObject` the unit square is mapped to a page box in mm, with the image's pixel size from `page.objs`. Checks per document:

- orphan A: `PARA` first text on a later page than `HDGA`; orphan B: tall image on a later page than `HDGB`;
- figure painted exactly once, size 1920 x 3740 px (native, not resampled), box inside the content box (16..194 mm, 18..277 mm, 0.3 mm tolerance), height equals the cap within 0.6 mm;
- all filler lines present exactly once (nothing clipped or lost); caption on the figure's page.

Speed: about 0.8 s per document including `page.pdf` and the check (30-40 s per 40-doc variant; the 1920 x 3740 PNG dominates).

## Results (40 docs per row)

| Variant, cap | Orphan heading -> text | Orphan heading -> figure | Figure problems (clipped, outside box, wrong size, painted twice) | Caption left on next page |
| --- | --- | --- | --- | --- |
| none, 250 (control) | **2** (n = 12, 13) | 40 | 0 | 0 |
| avoid, 250 | 0 | **40** | 0 | 0 |
| wrap, 250 | 0 | **40** | 0 | 0 |
| both, 250 | 0 | **40** | 0 | 0 |
| avoid, 249 | 0 | 0 | 0 | 40 (separate caption paragraph) |
| avoid / wrap / both, 245 | 0 | 0 | 0 | 40 |
| chain (h2, h3, figcaption) avoid, 240 | 0 | **40** | 0 | 0 |
| chain avoid, **230** | 0 | **0** | 0 | 0 |
| chain wrap, **230** | 0 | **0** | 0 | 0 |
| figure alone, cap 250, pushed 0..39 lines | n/a | n/a | 0 (40/40 pass) | n/a |

Detail behind the rows:

- **Control**: heading A at 264 and 270 mm from the top with its paragraph on page 2 (n = 12, 13). Heading B stays on page 1 with the figure on page 2 in all 40 (the figure is 250 of 259 mm tall, so it can only start a page).
- **avoid/wrap at 250**: heading A moves with its paragraph (0/40). Heading B moves to the top of the next page and the figure still cannot join it, so every doc has a page with only a heading (page counts go from 2-3 to 3-4). `avoid` and `wrap` are indistinguishable here; `wrap` also moves heading A one doc earlier (n = 11 instead of n = 12) because it keeps the whole 3-line paragraph with the heading, while `avoid` needs only the first lines. Both are correct.
- **At 249**: heading B at 23 mm (baseline, top of page 2), figure box 27.5 to 276.5 mm on the same page, 1.5 mm from the content bottom. This is the largest cap that works with only an h2 above it. Caption paragraph does not fit (40/40 on the next page).
- **Chain**: h2 + h3 take 19.8 mm (figure top at 37.8 mm), so at 230 mm the figure ends at 268 mm and the in-figure caption fits. At 240 mm the group is too tall and the heading is orphaned in 40/40.
- **Figure alone**: n = 0: page 1, 18 to 268 mm, 128.3 x 250 mm. n = 1: still page 1 (23.5 to 273.6 mm). n >= 2: moves whole to page 2 at 18 mm. All 40: painted once, one page, inside the content box, 250.0 mm tall, 1920 x 3740 px embedded.
- Every variant: tall figure never clipped, never duplicated, never split; filler lines intact. `break-inside: avoid` on figure and image is solid.

## Pass/fail

| Check | Result |
| --- | --- |
| `break-after: avoid` leaves no heading -> text orphan (40 docs) | **pass** (0; control 2) |
| Wrapper fallback leaves no heading -> text orphan | pass (0), not needed |
| Heading -> 250 mm figure never orphaned | **fail** (40/40): geometry, not a Chromium bug |
| Heading chain -> figure never orphaned at cap 230 mm | pass (0/40, both methods) |
| 1920 x 3740 image, `max-height: 250mm; break-inside: avoid`, fits one page unclipped at native pixels | pass (40/40) |
| Checker detects orphans (control run) | pass |

## Notes for the plan

- Update plan section 5 ("Figures" and "Tall image decision") and the "Known limit": cap 230 mm; fitted width 118 mm.
- The checker works as a base for `test:pdf` and `test:pagination`: heading page vs first following text, image boxes from the CTM, native image size from `page.objs`. It does not yet handle: headings followed directly by a table or code block (use the first text of that block, same approach), multi-column layouts (none), and rotated images (none).
- Limits of this spike: one font (system Arial), one Chromium build; heading margins as in the spike CSS (h2 8 mm above, 3 mm below). Real print CSS with other fonts or bigger headings shifts the 230 mm margin of safety, so the cap should be asserted by the pagination test (any future heading size change that breaks it fails the test) rather than trusted.
