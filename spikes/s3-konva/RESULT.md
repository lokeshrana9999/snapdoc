# S3: Konva `sceneFunc` with shared `draw()` functions

Date: 2026-12-11. Timebox 45 min, used about 25.

## Outcome: PASS. Konva stays for interaction only; no fallback needed.

Run (repo root): `npx vitest run --config spikes/s3-konva/vitest.config.ts` (Chromium headless via Vitest browser mode). 4 of 4 tests pass.
Code under test: `packages/annotate/src/konva.ts` (the real adapter, not spike-only code).

| Question | Result |
| --- | --- |
| Does `sceneFunc` calling `tool.draw(context._context, item, env)` paint the same pixels as `compose()`? | Yes. 0 differing pixels, also after drag, resize and text edit (spike) and at scales 1 and 0.37, full and cropped (parity test, `packages/annotate/test/parity.browser.test.ts`). |
| Hit-testing | Works through a `hitFunc` that fills `tool.bounds()` (padded by half the stroke, at least 6 native px) via `context.fillShape(shape)`; no `fill` attr is needed. Z-order is respected (rect over mosaic picks the rect). Empty image area returns nothing, so click-to-deselect works. |
| Drag | Shape sits at (0,0), scale 1, `draggable`. During a drag Konva moves the shape; `commitTransform(shape)` folds `x/y` into `tool.translate()` and resets the shape to identity. |
| Transformer | Works on the custom shape because of `selfRectFunc` (returns `tool.bounds()` in local = native px). Dragging the bottom-right anchor changes `scaleX/scaleY/x/y`; `commitTransform` converts that to a new box through `tool.resize()` and resets scale to 1. Verified numerically at zoom 0.5 (+40/+20 device px = +80/+40 native px, top-left unchanged). |
| Inline text edit | A positioned `<textarea>` (font size = `item.size * zoom`, same font stack) stands in while the shape is hidden; each `input` calls `setShapeItem(shape, {...item, text})`, which redraws through `draw()`. Bounds grow with the text (explicit `\n` only). No Konva.Text needed. |

## Gotchas for U8 (found, all handled or easy)

1. **Anchors outside the stage cannot be grabbed.** Konva hit-tests on a canvas the size of the stage, so a Transformer anchor of an item that extends past the visible crop window is unreachable. U8 should pad the stage or let the user zoom out. The first run of the spike failed exactly this way (a rect running past the crop).
2. **Set `Konva.pixelRatio = 1` in tests and exports.** Default is `devicePixelRatio`; the parity test uses 1 so `stage.toCanvas({ pixelRatio: 1 })` is 1:1.
3. **Use `keepRatio: false` and `rotateEnabled: false`** on the Transformer: the model has no rotation, and `commitTransform` ignores rotation.
4. **Stage zoom/crop** is a stage `scale` plus `x/y = -crop * scale`; this yields the same matrix as `compose()` (`scale` then `translate(-crop)`), which is why parity is exact.
5. **Real mouse events for Transformer in tests:** dispatch `mousedown` on `stage.content`, then `mousemove`/`mouseup` on `window` (the Transformer listens on window while dragging). `stage.simulateMouseDown` does not exist in Konva 10.

6. **The base image shape and all item shapes must share one `Konva.Layer`.** Mosaic (opaque path aside) and transparent-source handling call `clearRect` on the canvas they draw on; with the image on a layer underneath, that would punch a transparent hole through to the page instead of replacing the pixels. `createBaseShape` and `createItemShape` shapes go in the same layer; put only the Transformer (and other chrome) on top.
7. **What a shape draws comes from `drawableItem()`** (same function as `compose()`): a malformed blur with a usable box shows as a solid box, unknown types and other invalid items have no shape. `createItemShape` returns null for those; `setShapeItem` with a non-drawable item makes the shape paint nothing.

## Not covered (deliberately)

- Touch input, multi-select, snapping to guides.
- Real keyboard handling inside the textarea (Enter, Escape, IME): U8.

## Fallback decision

None needed. The fallback (plain canvas with our own handles, about 2 h) stays documented in `plans/ambitious-plan.md` section 8 but is not taken.
