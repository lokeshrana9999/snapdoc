# Phases

Derived from [ambitious-plan.md](ambitious-plan.md) (section numbers below point there). Each phase is one GitHub issue. Hours are guesses, in agent-assisted hours. Deadline: submit by Mon 2026-12-14 15:00.

```
P0 (must be flawless)                      P1 (ships after freeze)
---------------------                      -----------------------
0 spikes+scaffold                          4.5 inline AI (markdown)
                                           5 version history
   |                                       6 smart redaction + tools
   +--> 1 markdown editor --+              7 editor craft + Trupeer look
   |                        +--> 3 PDF --> 4 queue + verify
   +--> 2 screenshot editor-+                 | tag p0-complete
                                              v
                                   4.5 inline AI --> 5, 6, 7 in parallel --> 8 submit
```

Rule: no P1 phase starts until tag `p0-complete` exists (target Sun 13:00). Phases 1 and 2 run as two parallel agent tracks joined by `packages/contracts`.

## Phase 0: spikes and scaffold (Fri evening, ~3 h, P0)

Goal: every risky assumption tested before app code; repo boots.

- Spikes S1-S6 (section 8), each timeboxed, throwaway code in `spikes/`, results in `docs/DECISIONS.md`:
  - S1 Chromium PDF byte stability, in-place date pinning, 4K image not resampled.
  - S2 `break-after: avoid` on 40 torture docs; tall figure not clipped.
  - S3 Konva `sceneFunc` with shared draw functions + Transformer + text edit.
  - S4 `tesseract.js` finds 3/3 targets on `billing-redaction-screen.png` in < 8 s.
  - S5 `remark-stringify` byte round-trip of the 3 samples.
  - S6 cold install (`better-sqlite3`, Chromium download) on a clean user.
- npm workspaces monorepo (`apps/web`, `apps/server`, `packages/markdown`, `packages/annotate`, `packages/contracts`), Node 24, TS strict.
- `packages/contracts` (zod API types) and both registry interfaces (`defineTool`, `defineBlock`) written first, by hand.
- Seed: samples copied to `data/` on first boot.

Done when: spike results recorded with any fallback taken; `npm install && npm start` serves the three samples.

## Phase 1: markdown editor (Sat, ~6 h, P0, track A)

Goal: Typora-style single-surface editor with lossless markdown and saves that never lose work. Plan items P0.2-P0.4.

- Own `mdast <-> ProseMirror` codec on `unified` + `remark-gfm`; block registry.
- Tiptap v3 surface: headings, lists (with `start`), task lists, links, blockquotes, inline and fenced code (shiki), tables.
- Image insert at cursor by upload, drag-drop, clipboard paste; content-hash file names under `./images/`.
- Crash-safe save: IndexedDB draft, revisioned `PUT` with `If-Match`, flush on `pagehide`, visible save state, two-tab conflict keeps both as versions.
- Untouched documents are never rewritten.

Done when: `npm run test:roundtrip` green on all 3 samples + 40 fixtures; edit, reload within 500 ms, nothing lost.

## Phase 2: screenshot editor (Sat, ~4 h, P0, track B)

Goal: click any image, annotate non-destructively, reopen and edit everything. Plan item P0.5.

- `EditLayer` schema 1 in native pixel space (section 4); stored per image in SQLite, original bytes never modified.
- Tool registry: one `draw(ctx, item, env)` per tool used by Konva (`sceneFunc`) and by the pure `compose()`.
- Tools: rect, ellipse, arrow, text, blur (mosaic with block floor, solid), crop with reset; undo/redo; transparent PNG kept.
- Unknown item types preserved on save.

Done when: `npm run test:compositor` and Konva-vs-compose parity green; on sample 03, annotate + blur + crop, reload, move an annotation, reset the crop.

## Phase 3: PDF rendering (Sat evening - Sun, ~2.5 h, P0)

Goal: crisp, paginated, deterministic PDFs of all samples. Plan item P0.6.

- `/print/:version` semantic HTML from the same codec; local Inter + JetBrains Mono; shiki in Node.
- Pagination rules (section 5): headings `break-after: avoid` (wrapper fallback), figures `break-inside: avoid`, long code may break, tables repeat `thead`.
- Tall images fit one page at native resolution, sized from the crop.
- Edited images embedded as flattened composites (redacted pixels absent); unedited originals embedded as-is.
- `fonts.ready` + `img.decode()` before `page.pdf()`; tagged PDF; dates pinned in place.

Done when: `npm run test:pdf` and `npm run test:pagination` green; embedded 4K image is 3840x2160; text selectable.

## Phase 4: export queue and proof suite (Sun morning, ~3.5 h, P0)

Goal: async, concurrent, recoverable exports, and one command that proves every brief line. Plan items P0.7-P0.8.

- `POST /exports` commits a content-addressed version, returns `202 {jobId}`; cache key `sha(version + renderer + opts)`.
- Queue: 3 slots on one Chromium, context per job, 60 s timeout, 2 retries, requeue on boot, relaunch on disconnect, 429 beyond 200 queued, dedupe.
- One SSE stream per tab; export tray with state, attempts, timings; `GET /api/health`.
- `npm run verify`: round-trip, compositor, parity, pdf, pagination, determinism, load (20 exports while saving), chaos, e2e; prints a pass/fail table per brief line.

Done when: `npm run verify` fully green; tag `p0-complete` pushed.

## Phase 4.5: inline AI in the markdown editor (Sun, ~5.25 h, max 5.75 h, P1)

Goal: selection AI in the markdown editor through the user's signed-in Claude CLI, every change previewed and accepted, one Ctrl+Z per change; core app unchanged without an agent. Detail and decisions: [ai-inline-plan.md](ai-inline-plan.md). Added 2026-12-12; not in the ambitious plan, which had rejected LLM features.

- Cancellation probe and restricted-environment fixture (event shapes and auth already verified, probe P6).
- Core: `AiPort`, Claude CLI adapter (isolation flags, `apiKeySource: "none"` check, stdin only, `shell: false`), fake adapter, limiter, guard, `/api/ai/status` + `/api/ai/run` (SSE), process cleanup, tests.
- Toolbar AI button: Rewrite, Shorten, Fix grammar on eligible prose selections; review card outside the editor; validated inline replacement; `closeHistory` undo isolation; stale-run handling.
- Turn into steps: one whole paragraph becomes a native ordered list; codec round-trip and undo tests.
- Status chip with sign-in (copy command always; in-app launch only if the 10-minute probe passes).
- Labelled README demo (`AI_ADAPTER=fake`) and an end-to-end regression check.
- Below the line: shim path for other agents, Ask, cursor pill and Continue writing, Explain, `/ai`, live smoke suite.

Done when: Turn into steps and the three inline actions pass their e2e on the fake (Accept, Discard, stale run, one-step undo, persistence); `AI_ADAPTER=none` shows no AI UI; `npm run verify` stays green and never calls a real agent; a manual live smoke against the real CLI is recorded.

## Phase 5: version history (Sun afternoon, ~3 h, P1)

Goal: one timeline for text edits, image edits and exports, with safe restore. Plan item P1.1.

- Versions: auto (60 s idle, image editor close), manual, export, restore, import; dedupe by manifest sha.
- History drawer: timeline, read-only preview with composited images, text diff, image-edit summary.
- Restore in one transaction; restore is itself undoable.

Done when: edit text + blur an image, restore an earlier version, both come back; Undo returns to the later state.

## Phase 6: smart redaction and extra tools (Sun afternoon, ~3.5 h, P1)

Goal: the demo moment, plus tools that show the registry. Plan items P1.2-P1.3.

- "Suggest redactions": `tesseract.js` in a worker, patterns for email, IBAN, card (Luhn), key-like strings; suggested blur boxes the user accepts. Ships only if spike S4 passed.
- Step-number callouts, spotlight/dim, three style presets, tool hotkeys (V R O A T B C N S); each one registry file.

Done when: Suggest redactions finds 3/3 targets on sample 03; a new tool is one file plus one index line.

## Phase 7: editor craft and Trupeer look (Sun evening, ~3 h, P1)

Goal: feels like a daily tool. Plan items P1.4-P1.6.

- Slash menu and outline sidebar.
- PDF bookmarks and "page X of Y" footer.
- Trupeer tokens (colours, type, radii) taken from the live site in a browser.

Done when: the demo script (section 9) runs end to end without a workaround.

## Phase 8: hardening and submission (Mon, ~3 h)

Goal: a stranger goes from clone to PDF in under 5 minutes; submission sent.

- Fresh clone on a clean user or VM; optional Dockerfile on the Playwright image.
- README (section 9), `docs/ARCHITECTURE.md`, `docs/EXTENDING.md`, one-page note (decisions, tradeoffs, what doesn't work, next).
- Record the 2-minute demo; submission doc with links; Google Form.
- P2 items only if time remains, in plan order.

Done when: form submitted by Mon 15:00.

## Cut order when behind

All of P2, then spotlight and presets, then history text diff, then slash menu, then smart redaction, then outline, then Trupeer tokens beyond colours and font. Never cut P0, `npm run verify`, the load script, the note, or the fresh-clone check.
