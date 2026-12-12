## Phase Split Rationale

Phase 7.5 splits cleanly into **three required sequential phases (7.5a–7.5c)** sized at 3–4 hours each for one detached Claude Code session and one mergeable PR, plus **one optional stretch phase (7.5d)** capturing Astra's follow-up maintenance contracts.

| Phase | Scope (Astra slices) | Est. | Why this order & shippability |
|---|---|---:|---|
| **7.5a** | Pure flow model/layout/SVG scene + Markdown block persistence + PDF vector print + `test:flow` & `test:flow-pdf` (Slices 1–2) | ~3 h | Respects the hard dependency order (`packages/flow` → `packages/markdown` → `playwright-renderer.ts`) and hits Astra's minute-150 checkpoint ("vector block on paper"). Leaves `main` shippable: any `snapdoc-flow` fence persists byte-for-byte, renders a read-only SVG preview in the editor, falls back safely on invalid/future versions, and prints unclipped vector PDFs. |
| **7.5b** | Interactive NodeView, `/flow` slash command, offline `From steps`, `AiPort` `flowGenerate`/`flowChange` + review UI + `test:flow-editor` & flow motion gate (Slices 3–4) | ~4 h | Builds directly on 7.5a's model and block atom: manual editing works first with `AI_ADAPTER=none`, then AI generation/edits layer onto `AiPort`. Hits Astra's minute-345 checkpoint and completes the entire SSO acceptance story on `main` before touching global CSS. |
| **7.5c** | Trace visual overhaul across shell, reading surface, menus, review, history, export tray, and annotator + reduced-motion/60 fps gate + full 17-suite `npm run verify` & demo handoff (Slices 5–6) | ~3 h | Isolates design-system CSS/layout refactoring from functional risk. If visual polish hits friction, the complete flow diagram + AI + PDF feature is already green on `main`. Ends with Sunday-evening freeze ready for Phase 8. |
| **7.5d** *(Stretch)* | Astra's four follow-up contracts (post-freeze / optional) | ~4 h | Explicitly deferred by Astra cut rule #1; kept as a ranked, self-contained backlog issue so it never threatens the Monday 15:00 deadline. |

### Ranking of Follow-Up Contracts (7.5d) for a Trupeer Process-Doc Customer

1. **Refresh (Screenshot swap keeping annotations)** — Highest value. Enterprise SaaS UIs drift constantly during rollouts; re-shooting a screen while reprojecting normalized callouts and masks (with diff preview, aspect-change confirmation, and atomic revision history) directly delivers Trupeer's "live-updated SOPs" promise.
2. **Links (Steps synced to screenshot markers via stable heading IDs)** — High value. Reordering, inserting, or deleting SOP steps without numbered pins drifting out of sync across prose, captures, and PDF removes the most common manual maintenance error in process guides.
3. **Privacy (Local PII detection + one-undo opaque flattening)** — Medium-high value. Strengthens enterprise security posture for SSO/checkout docs by keeping detection local, ensuring rejected boxes never print, and verifying exported pixels cannot recover covered secrets.
4. **Paper (Frozen job metadata + post-pagination native bookmarks)** — Medium value. Adds audit-ready header/footer snapshots and post-pagination heading destinations on top of existing Phase 7 PDF footers and bookmarks.

---

## Schedule (IST, Sat 2026-12-12 Evening → Mon 2026-12-14 15:00)

Starting **7.5a** on Saturday evening creates a 3-hour cushion ahead of Astra's Sunday build day and preserves Sunday evening freeze plus Monday morning for Phase 8 (#9).

| Window (IST) | Milestone | Target Outcome |
|---|---|---|
| **Sat 12 Dec, 19:00–22:00** (~3 h) | **Phase 7.5a** | PR merged; `test:flow`, `test:flow-pdf`, and `npm run verify` green (minute-150 checkpoint met early). |
| **Sun 13 Dec, 09:30–13:30** (~4 h) | **Phase 7.5b** | PR merged; `test:flow-editor` (both motion preferences) and `npm run verify` green (minute-345 checkpoint met). |
| **Sun 13 Dec, 14:30–17:30** (~3 h) | **Phase 7.5c** | PR merged; Trace reskin, reduced-motion annotator/editor checks, 60 Hz rAF traces, all 17 verify suites, fresh fake demo green. |
| **Sun 13 Dec, 17:30–19:30** (~2 h) | **Buffer & Feature Freeze** | Resolve any flaky Playwright/PDF issues; freeze `main` at 19:30 IST. *(Only attempt 7.5d #1 Refresh if 7.5a–7.5c finish ≥ 4 h early; otherwise defer 7.5d post-submission.)* |
| **Mon 14 Dec, 09:30–12:30** (~3 h) | **Phase 8 (#9)** | Hardening, clean install (`npm ci`), full `npm run verify`, demo recording, and final README/submission checks. |
| **Mon 14 Dec, 12:30–15:00** (~2.5 h) | **Submission Buffer** | Final verification and submission ahead of **Mon 14 Dec 15:00 IST** deadline. |

---

## Top 3 Risks & Cut Order

1. **Interactive SVG canvas + ProseMirror transaction/focus edge cases (7.5b):** Pointer capture, inverse SVG transforms, stale `getPos` guards, undo isolation, and keyboard/touch parity inside a Tiptap NodeView carry the highest debugging variance.
   - *Cut first:* Drop animated walkthrough, staged generation choreography, prompt presets, and duplicate keyboard shortcuts that already have visible buttons (Astra cuts #2, #3, #5). Protect manual editing, invalid-source recovery, `flowGenerate`/`flowChange`, history isolation, and print parity.
2. **Vector SVG print parity, Inter text wrapping, and page-break clipping in PDF (7.5a/7.5c):** Discrepancies between browser SVG wrapping and Chromium PDF rendering, stale render cache, or clipping near page boundaries can consume unplanned time.
   - *Cut first:* Keep the 4×3 grid, two-line wrap, `PRINT_PIPELINE_VERSION` bump, and vector print parity intact; absorb schedule slip by restricting 7.5c drawer/outline/annotator changes to shared CSS tokens only (Astra cut #4).
3. **Trace visual pass regressing existing 14 verify suites or 60 fps rAF budget (7.5c):** Updating tokens, typography, sticky header spacing, and responsive breakpoints can break existing layout selectors, annotator hit targets, or frame timings.
   - *Cut first:* Leave all 7.5d follow-up contracts out of submission (Astra cut #1), drop glow, stagger, scan movement, and stamp bounce (Astra cut #3 and motion gate), and keep existing DOM structure, tool registry order, selection, and focus restoration intact (Astra cut #4).

=== ISSUE ===
TITLE: Phase 7.5a: Flow model, markdown persistence, and vector PDF print
LABELS: phase, P1
BODY:
**Schedule:** Sat 2026-12-12 19:00–22:00 IST, ~3 h, P1

Goal: Build the pure `packages/flow` graph/scene package, `snapdoc-flow` markdown block persistence, and vector SVG PDF print path so diagrams round-trip cleanly and print unclipped on paper. Covers Astra Slices 1–2.

- [ ] Add `packages/flow` exporting pure `parse`, `validate`, `serialize`, `place`, and `scene` functions with zero React, CLI, or browser imports
- [ ] Enforce the strict closed `snapdoc-flow` JSON contract: UTF-8 8 KiB cap before parse, 1–12 nodes, 0–18 edges, unique ASCII IDs `[a-z][a-z0-9_]{0,23}`, kinds `start|step|decision|end`, single-line plain labels (node 1–32, edge 1–12 code points, no controls), directed-pair edge identity rejecting dangling/duplicate/self edges while allowing cycles and isolated nodes
- [ ] Implement deterministic integer 800×480 layout (4×3 grid, centres `100+200c, 80+160r`), direct neighbour links, deterministic gutter routing for long/return links by edge order, path arrowheads (no cross-block marker IDs), explicit two-line label wrapping measured against bundled Inter, and empty outer row trimming only
- [ ] Canonicalize serialization on explicit graph change (example key order, LF, one record per line, array order preserved) while keeping original bytes untouched on unrelated edits and preserving invalid/future versions as raw source without dropping fields
- [ ] Emit allowlisted SVG scene primitives/text with stable node IDs, directed pair keys, ordered straight runs, and final path available on frame zero so switching motion off changes zero geometry
- [ ] Add `blocks/flow.ts` in `packages/markdown` registered before `codeBlock` in `blocks/index.ts` with disjoint match on `code.lang === 'snapdoc-flow'` and empty `meta` (exclude reserved case in `codeBlock`); use a block atom with `source` attr and `fromPM` returning mdast `code`; leave `codec.ts` untouched
- [ ] Bind the flow block through `editor/extensions.ts` `VIEWS` (following `RawBlockView`) to render the read-only SVG scene preview and raw escaped fallback for invalid/future versions
- [ ] Update `packages/markdown/src/print/index.ts` to handle `snapdoc-flow` before Shiki (delegating all others to `defaultHandlers.code`), mapping the scene to HAST `<figure><svg>` with escaped text nodes, `viewBox`, `width="100%"`, `break-inside: avoid`, accessible `<title>` and `<desc>`, paper palette, no `innerHTML`, and zero overlays/transitions/ports/playheads/focus effects
- [ ] Bump `PRINT_PIPELINE_VERSION` from `2` to `3` in `playwright-renderer.ts` to invalidate stale print caches while keeping the `Renderer` port, worker snapshot, and font readiness intact
- [ ] Add `test:flow` (`flow` Vitest suite) and `test:flow-pdf` (`flow-pdf` Playwright PDF suite) to root `package.json`, `scripts/verify.ts`, and the coverage table with `AI_ADAPTER=none` and temp data dirs
- [ ] Motion/reduced-motion checks: verify scene output has identical geometry with motion off (final path on frame zero) and PDF print uses the saved snapshot with no animation delay or transition artifacts

Done when: `npm run test:flow`, `npm run test:flow-pdf`, and `npm run verify` pass — two seeded retry diagrams near a page break export through Playwright PDF with vector SVG geometry and labels matching the editor scene, extractable text, zero graph-sized raster images, no page-boundary split or clipping, escaped unknown-version fallback, and invalidated cache after the `PRINT_PIPELINE_VERSION` bump.

---
Design refs: prototypes/final-r3/editor.html, prototypes/final-r3/flow.html, prototypes/final-r3/annotate.html, prototypes/final-r3/pdf.html, plans/astra/design-system.md
Source: plans/astra/phase75-plan.md
=== END ===
=== ISSUE ===
TITLE: Phase 7.5b: Interactive flow block, AI generation/edits, and flow editor gate
LABELS: phase, P1
BODY:
**Schedule:** Sun 2026-12-13 09:30–13:30 IST, ~4 h, P1

Goal: Deliver interactive flow-diagram editing inside Tiptap, offline step extraction, `AiPort` diagram generation/edits with safe review, and the Playwright `flow-editor` + motion gate. Covers Astra Slices 3–4.

- [ ] Add `Flow` (alias `diagram`) to `editor/slash/commands.ts` restricted to an empty root line, opening a local draft with `Start blank`, `From steps`, or `Generate` using a mapped placeholder like `imageInsert` removed on cancel
- [ ] Upgrade the flow React NodeView in `editor/extensions.ts` `VIEWS` to overlay editing controls only while focused (and hide tools in read-only versions): select, pointer-capture drag with inverse SVG transform snapping to vacant cells (occupied drop returns with feedback), double-click/Enter rename, `+` add at first vacant cell, `Connect` + click/tap destination, click edge to label/delete, Delete node removing incident edges with confirmation, Escape cancel, and Tab/arrow-key cell navigation
- [ ] Add Source textarea draft editing with `Apply` (validates schema and Inter label wrap overflow before replacing; preserves invalid draft on failure) and `Cancel` (discards); stop ProseMirror handling inside inputs; commit one history-isolated transaction per action (none per `pointermove`), resolving `getPos` and comparing original source before dispatch
- [ ] Implement deterministic offline `From steps`: collect numbered root headings in document order, show the 12-step limit before submit, strip prefixes, and omit images, logs, and body text
- [ ] Extend `contracts/src/ai.ts` (`packages/contracts`) and server route schemas with `flowGenerate` and `flowChange` discriminants, `instruction` (1–500 chars), and validated current graph for `flowChange` only, preserving existing selection actions
- [ ] Update `services/ai.ts` to branch before selection checks with a separate graph envelope cap under the 24k global ceiling, reusing guard, limiter, abort, SSE, timeout, and `AiPort.stream` with no raw input in logs and existing Claude adapter isolation intact
- [ ] Update `ai-prompts.ts` with static instructions and one JSON stdin envelope (prompt + current graph only) requesting logical nodes/edges with stable IDs and no coordinates; validate final JSON only, retain surviving IDs' coordinates locally, allocate new nodes in array order, and never apply streamed fragments
- [ ] Extend fake AI fixtures with `retry`, `support branch`, `bad graph`, `slow`, and `busy`; hide AI controls under `AI_ADAPTER=none` while keeping manual editing and offline `From steps` functional
- [ ] Build flow AI review UI reusing existing text-review and abort semantics: toggle Original/Proposed by click or key, display explicit text counts of additions/removals, Accept commits once, Discard leaves bytes unchanged, Retry keeps draft intact, abort on navigation/restore, and invalidate stale targets on edits
- [ ] Add `test:flow-editor` (`flow-editor` Playwright suite) to root `package.json`, `scripts/verify.ts`, and the coverage table injecting `fake` only inside fixtures while keeping global `AI_ADAPTER=none`
- [ ] Motion/reduced-motion checks in `test:flow-editor`: reuse one focus treatment and enter/exit helper for slash and Source; update snapped cell and live wire preview on one `requestAnimationFrame` callback (commit on release only); apply bounded opacity entrance (320 ms fade, 75 ms stagger capped at 6) by stable IDs; run the fixture under both `reducedMotion: 'reduce'` and `'no-preference'` waiting on state attributes/focus (never sleep), pause one entrance at half time via Web Animations API for a diagnostic still then finish, assert zero running decorative animations and identical geometry/accessible names/text counts/bytes/undo depth under `reduce`, toggle OS preference mid-preview, exercise `hasTouch`, keyboard-only (`Tab`, `Enter`, arrows, `Escape`), focus return after every layer close, and rapid compare/decline/retry/accept cycles

Done when: `npm run test:flow-editor` and `npm run verify` pass under both `reducedMotion: 'no-preference'` and `'reduce'` — executing the full SSO acceptance story (`/flow` → From steps → AI pilot-failure branch reject/retry/accept → drag/rename/add/connect → Source edit → invalid Apply → save/reopen → undo → `AI_ADAPTER=none` manual build → cancellation, late response after doc switch, fake timeout/bad output) at 1440 px and 390 px viewports with zero page overflow or obscured selection.

---
Design refs: prototypes/final-r3/editor.html, prototypes/final-r3/flow.html, prototypes/final-r3/annotate.html, prototypes/final-r3/pdf.html, plans/astra/design-system.md
Source: plans/astra/phase75-plan.md
=== END ===
=== ISSUE ===
TITLE: Phase 7.5c: Trace visual overhaul, accessibility polish, and final gate
LABELS: phase, P1
BODY:
**Schedule:** Sun 2026-12-13 14:30–17:30 IST, ~3 h, P1

Goal: Apply the Trace design system across the editor shell, menus, review, history, export tray, and annotator, then pass the full motion, performance, and 17-suite verification gate. Covers Astra Slices 5–6.

- [ ] Implement shared Trace CSS variables, typography, focus, icon, and button tokens from `plans/astra/design-system.md`: Ink `#202F32`/`#394949`, Quiet `#637373`, Action `#086C5E`/`#E6F4EF`, Proposal `#6551BF`/`#F2EFFF`, Caution `#946120`/`#FFF9EF`, Paper `#FFFFFF`/`#E9EFED`, Rule `#DFE6E3`, bundled Inter 400/500/600/700 scale, 2 px violet focus ring offset 3 px, 36 px desktop buttons (9 px corners), 12 px capture corners, and ≥ 44 px touch targets
- [ ] Restyle reading surface and shell: 66 px sticky header with 55 px offset to title, central 760 px / 58vw manuscript column, left outline at 4vw keyed by numbered step without truncating step numbers (updating reading position at 55% viewport height without losing editor focus/selection), 30 px capture-to-note gutter, and responsive breakpoints at 1000 px (90% manuscript width, header-popover outline, notes folded beneath captures) and 850 px (drop breadcrumbs/secondary labels, internal pan on wide tables/diagrams)
- [ ] Restyle slash menu, inline AI review, history drawer, and export tray using Trace tokens; pair every status colour with a verb, label, or icon; announce save and export queue states once; ensure restoring a version creates a recoverable revision with an unsaved-changes warning; keep export tray out of the typing path
- [ ] Reskin the existing annotate toolbar and handles via shared Trace tokens while preserving tool registry order (`Arrow`, `Rect`, `Text`, `Blur`, `Crop`, `Step`, `Spotlight`), hotkeys, and saved annotation rendering; keep numbered pins, translucent OCR candidate boxes, and opaque accepted masks visually distinct even with all animation disabled
- [ ] Apply Trace motion timing (`cubic-bezier(.2,.75,.22,1)`, 110/180 ms press/release, 260–280 ms popover/tray/step rise, transform/opacity only, interrupt previous transition on reversal, never gate saves on animation completion)
- [ ] Motion/reduced-motion & performance gate: verify existing editor and annotator smoke paths under Playwright `reducedMotion: 'reduce'`, keyboard-only navigation, and 1440/390 layouts; on a 60 Hz production build (1440×960, warm fonts, discard 1 warmup) record three 10 s `requestAnimationFrame` traces (full-sheet drag, preview reversal, drawer + OCR) targeting 60 fps, p95 ≤ 18 ms, < 1% intervals > 33.4 ms, and zero motion tasks > 50 ms (drop glow and stagger first if regressing)
- [ ] Run full `npm run verify` across all 17 suites (existing 14 + `flow`, `flow-editor`, `flow-pdf`), inspect sample PDFs before any print-metric changes, run a fresh offline fake demo from README, and record traces, stills, failing seeds (if any), and deferred polish

Done when: `npm run verify` passes all 17 suites green, Playwright passes the three existing screenshot scenarios and both prototype scenarios at 1440 px and 390 px with keyboard-only and `reducedMotion: 'reduce'` (single live announcements for save/queue, recoverable version restore, distinct OCR vs applied masks with animation off, focus restored on every close), and production-build 60 Hz rAF traces meet p95 ≤ 18 ms with zero > 50 ms motion tasks.

---
Design refs: prototypes/final-r3/editor.html, prototypes/final-r3/flow.html, prototypes/final-r3/annotate.html, prototypes/final-r3/pdf.html, plans/astra/design-system.md
Source: plans/astra/phase75-plan.md
=== END ===
=== ISSUE ===
TITLE: Phase 7.5d: Follow-up maintenance contracts (Stretch)
LABELS: phase, P2
BODY:
**Schedule:** Post-freeze / stretch only if ahead of schedule (not required for Mon 2026-12-14 15:00 freeze), ~4 h, P2

Goal: Deliver Astra's four maintenance follow-up contracts ranked by Trupeer customer value so live SOPs stay synchronized across screenshot swaps, step renumbering, privacy flattening, and audit-ready PDF exports. Covers Astra Follow-up contracts.

- [ ] [Rank 1 — Refresh] Store a new immutable screenshot asset on replace, reproject normalized marks against uncropped pixels, show an old/new placement preview requiring confirmation after aspect-ratio changes, and record old/new hashes and edit counts in the same revision; ensure cancel leaves bytes unchanged and version restore recovers both image and edits
- [ ] [Rank 2 — Links] Bind numbered screenshot stamps to stable heading IDs in versioned document metadata and derive step ordinals on render in both editor and PDF adapters (never guess by heading text); verify reorder, deletion, undo, and restore yield matching ordinals or an explicit unlinked state
- [ ] [Rank 3 — Privacy] Expand local-only sensitive-field detection retaining boxes and types only; accept selected or full sets into opaque masks in one undo group; ensure rejected candidates never print, exported image extraction cannot recover covered pixels, and 4K log and tall checkout fixtures remain inspectable
- [ ] [Rank 4 — Paper] Snapshot brand, owner, revision, and explicit date with each export job and generate native PDF bookmarks from heading destinations after pagination; check deterministic geometry, working destinations, and identical footer text across all three supplied documents at page boundaries
- [ ] Motion/reduced-motion checks: use 200–280 ms opacity crossfade for screenshot swap preview (keeping uncropped coordinates stable) and instant swap with zero scan/bounce animation under `reducedMotion: 'reduce'`
- [ ] Extend `test:flow-editor` and `test:flow-pdf` (or add focused verify suites in `scripts/verify.ts`) covering whichever ranked contracts are implemented, keeping `npm run verify` green

Done when: Playwright verification passes for every implemented follow-up contract under both `reducedMotion: 'no-preference'` and `'reduce'` (swap cancel leaves bytes unchanged and restore recovers image+marks; heading reorder/delete/undo/restore keeps editor and PDF step ordinals synced or explicitly unlinked; rejected privacy boxes never print and accepted masks flatten irreversibly; repeated PDF exports match geometry, footer metadata, and bookmark destinations across all three supplied docs).

---
Design refs: prototypes/final-r3/editor.html, prototypes/final-r3/flow.html, prototypes/final-r3/annotate.html, prototypes/final-r3/pdf.html, plans/astra/design-system.md
Source: plans/astra/phase75-plan.md
=== END ===
