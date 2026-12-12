# Phase 6 progress (issue #7, smart redaction and extra tools)

Branch `claude/phase6-redaction-tools-243cc3`, base `43f8856`. One line per finished part.

S4 gate: **passed** in phase 0 (`spikes/ocr/RESULT.md`, `plans/phases-0-2-progress.md` U5): 3/3 targets (IBAN, PAN, ERP key) at 1x, recognize 2.6-2.8 s, worker init 0.5 s. Not re-run; smart redaction ships.

Design:
- OCR runs on the server, behind an `OcrPort` (`adapters/ocr-tesseract.ts`: one lazily created tesseract.js worker, local `@tesseract.js-data/eng`, no network; `adapters/ocr-fake.ts`: canned words for tests). `OCR_ADAPTER=tesseract|fake|none`. Server-side because the spike proved this exact setup in Node, it needs no wasm/traineddata served by Vite, and it stays local (the server is the user's own machine).
- Pattern detection is a pure module (`services/redact/patterns.ts`): words grouped by line, joined, regexed, match span mapped back to word boxes. Kinds: email, IBAN (shape; mod-97 recorded), card (13-19 digits, Luhn required), tax id (PAN shape), secret (key-like: `*_secret_*`, `sk-`, `AKIA`, `ghp_`, long mixed tokens). Boxes padded and clamped. Matched text never leaves the server.
- `POST /api/docs/:id/images/:name/redactions` -> `{ suggestions: [{ id, kind, box }], ms }`; cached by image sha.
- Web: "Suggest redactions" in the image editor; suggestions are dashed boxes on the stage + a list in the inspector; accept one / accept all (one undo step) adds blur items; dismiss drops.
- Tools: `step` (N, auto-numbered via `CreateInput.items`), `spotlight` (S, dims outside a box). Presets: `presets/` registry, three files, applied through optional `ToolDef.restyle`. Toolbar icon from `ToolDef.icon`. Blur fail-closed moves to `ToolDef.failClosed` (review finding 14).
- Verify: `redact` (Playwright on sample 03, real tesseract, 3/3) and `extend` (copies the annotate source, adds one tool file + one index line, checks registry/hotkey/compose pick it up).

- [x] Server: contracts (RedactionSuggestion/Response, api.redactions), OcrPort + tesseract/fake/none adapters (OCR_ADAPTER), pure patterns (email, IBAN mod-97, card Luhn, PAN, key-like), RedactionService (sha cache, shared in-flight run), route, error mapping 503/429/502. Real OCR smoke on sample 03: 5 suggestions incl. 3/3 targets, 2.5 s. Tests: 25 new. Commit 7d91d34.
- [x] Annotate + web: step (N) and spotlight (S) tools, one file each; tools/index.ts one export line per tool, registry collects ToolDefs (order/icon/restyle/failClosed added to the contract; blur fail-closed moved into blur.ts, review finding 14); 3 presets (presets/, one file each); extend proof test; goldens step/step-wide/spotlight; parity covers all 7 tools; web: Suggest redactions button, suggestion list + stage boxes, blur one/all (one undo step)/dismiss, preset buttons, toolbar icons from the registry. Tests: annotate compositor 79, parity 9, web +8. Commit 8b4747a.
- [x] E2E + verify: redact.e2e-suite.ts (real OCR on sample 03: 3/3 targets covered >=95%, nothing drawn before accept, Blur all = one undo step, saved; N/N/S hotkeys place steps 1,2 and a spotlight), vitest.redact.config.ts, verify suites `extend` and `redact`, 3 new brief lines. redact 2/2 green on first run. Commit 3c0123c.
- docs: README tools and redaction section, DECISIONS rows (d7dd094)
- review (plans/phase6-review.md, opus): all 10 findings fixed: card fail-open, tesseract close/hung start, secrets, merge, cache key, route guard, undo/crop/step colour (c9972a9)
- [x] Gates on 1bf35bf: typecheck 0, npm test 0 (1251/0), verify 0 (13/13 suites, 21 brief lines PASS).

READY: PR #18 https://github.com/lokeshrana9999/snapdoc/pull/18
