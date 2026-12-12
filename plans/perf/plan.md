# Frontend performance plan

Sources, both in this folder, read the cited finding before changing its code:
- `astra-review.md`: Astra 6.3, 90 findings `F01`–`F90`, ranked top 10 at the end.
- `neon-review.md`: Neon, 24 findings `N1`–`N24`, ranked top 10 and a don't-bother list at the end.

Both are static reviews. Every cost in them is inferred, so the first job is to measure.

Goal (user, 2026-12-13): "make it very responsive and fast", with no render cycles or event cycles that do no useful work. No behaviour or visual change except the bug fixes named below.

## agreed hot paths (both reviewers)

| # | area | findings | what to fix |
|---|---|---|---|
| 1 | Code-language decorations | F01, N4 | Stop walking the whole doc on every transaction. Map the set on `docChanged` and touch only changed ranges, or label in `renderHTML`. |
| 2 | Outline | F02–F07, N7 | Stable row keys (heading id or occurrence, not `pos`). Recompute only when the transaction touches a heading. Cache offsets and binary-search on scroll. Bind listeners once. Skip all work while hidden on mobile. |
| 3 | Shell vs save state | F13–F17, N1, N2, N22 | `Shell` no longer subscribes to save state; only the save chip does. No `GET /api/docs` after a PUT unless the title changed (patch the list locally). Memoise `Editor` and give it stable props. Overlay state is keyed by doc, not reset in an effect. |
| 4 | Editor selector work | F08–F11, F21, F22, F89, F12, N3, N9, N24 | Toolbar computes its flags in one pass and compares with `Object.is`. AI eligibility runs only while the menu is open. `useEditor` options are memoised. Slash hover dispatches no transaction. Placeholder and AI decorations stay put when unchanged. |
| 5 | Annotator | F36–F51, N14–N17 | Pan, zoom, crop and drawing batched to one update per frame. Transform instead of left/top. Static image on its own Konva layer. No z-order rewrite per change. Sliders preview locally and commit once at the end. The saver stops republishing identical state. Narrower store subscriptions. |
| 6 | Process maps and AI streaming | F24–F26, F52–F63, F61, N10, N12 | Typing a map instruction doesn't re-render the canvas. `SceneSvg` memoised by scene. AI deltas update only the card, at most once per frame. AI availability doesn't re-render every map node view. |
| 7 | Images, history, export | F28–F33, F35, F69–F81, N5, N21 | Plan and compose only visible or near-visible screenshots. Cache image metadata. One shared observer instead of one per image for note placement. History opens in one render without forced layout, caches previews, and dedupes diffs. The collapsed export tray renders no rows. |
| 8 | Bundle and paint | F82–F86, N19, N23 | Lazy-load the annotator (konva), swap dialog, flow editing UI, AI review and export panel. Restrict `optimizeLegibility` to headings. Fix dimensions on lazy images and outline thumbs. |

**Privacy bug, fix first (F34):** outline thumbnails load the original screenshot, so masked or blurred pixels can show in the outline. Thumbnails must use the edited, redacted composite, at thumbnail size. Add a test that a masked region is opaque in the thumbnail.

Honour both don't-bother lists: no editor-extension rebuild, no Zustand replacement, no node-view comparators without a profile showing they're needed, no StrictMode change, no server work.

## how to run it

1. **Harness and baseline first (lead, before any fix).** Add `npm run test:perf`, a Playwright suite against the production build with its own `DATA_DIR` and generated datasets:
   - one doc with 100 headings and 2,000 blocks
   - one with 50 screenshots, some edited, including masks
   - one with 10 process maps
   - one screenshot with 200 annotation items

   Instrument through a dev-only or `?perf` flag: React Profiler commit counts for Shell, Editor, Toolbar, Outline, EditorStage, FlowCanvas, HistoryDrawer and ExportTray; ProseMirror transaction counts; `headingsOf`, decoration-build and serialise call counts; Event Timing for keystrokes; frame times for scroll, annotation pan and slider drag, and map drag; network requests per save; initial JS size.

   Write the baseline table to `plans/perf/baseline.md` before changing code. Its scenarios: type 200 chars mid-doc; type above the headings; scroll the long doc; caret moves; open the slash menu and hover; one save cycle; annotation pan, zoom and slider; map instruction typing and drag; open History and switch versions; open the export tray; cold load.
2. **PR 1, core editing** (Astra recommends shipping ranks 1–4 together). Parallel Sonnet slices with disjoint files:
   - **A, editor core (rows 1 and 4):** `editor/extensions.ts`, `editor/Toolbar.tsx`, `editor/Editor.tsx`, `editor/ai/AiMenu.tsx`, `editor/slash/*`, placeholder plugin files
   - **B, outline and the F34 thumbnail privacy fix (row 2):** `editor/outline/*`, the outline CSS
   - **C, shell and save (row 3):** `App.tsx`, `sync/docSync.ts`, `editor/useDocSession.ts`, `api.ts`, the save chip

   Then integrate, rerun `test:perf`, and put the before and after table in the PR. Gate, merge.
3. **PR 2, surfaces.** Slices:
   - **D, annotator (row 5):** `annotate/*`
   - **E, process maps and AI streaming (row 6):** `editor/flow/*`, `editor/FlowView.tsx`, `editor/ai/AiCard.tsx`, `editor/ai/reviewController.ts`
   - **F, images, history and export (row 7):** `editor/ImageView.tsx`, the image hooks, `history/*`, `exports/*`

   The lead then does row 8 (lazy loading touches `App.tsx`, so it comes after C has merged) and the CSS. Rerun `test:perf`, then put the before/after table in the PR. Gate, merge.
4. **`test:perf` budgets go into `npm run verify`.** These are pass/fail checks based on the measured after-numbers with headroom, so regressions fail CI:
   - zero `Shell` and `Editor` renders per save
   - zero list GETs after a body-only save
   - zero outline row remounts when typing above headings
   - keystroke p95 under the measured figure plus a margin
   - annotation pan p95 frame time within 16.7 ms

## rules

- Follow `plans/phase75/session-rules.md`: hexagonal boundaries, parallel Sonnet agents with disjoint files, run records from every agent, no destructive actions (log them to `plans/deferred-destructive.md`), no codex-org.
- Each slice keeps all existing unit and e2e tests green, and adds a test or perf assertion for each fix.
- Before each PR merges, the full gate must pass: typecheck, `npm test`, `npm run verify` including `test:perf`.
- Progress goes in `plans/perf/progress.md`, with a `MERGED: PR #N sha` line per PR.
