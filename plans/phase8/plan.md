# Phase 8 plan: hardening and submission

Ship snapdoc by 13:00 IST on Mon 2026-12-14 (two hours before the 15:00 Google Form deadline), leading with the local-first AI workflow, zero overnight interruptions for the owner, and three batched morning checkpoints.

## Timeline (IST, 2026-12-13 23:45 to 2026-12-14 15:00)

| Time | Step | Owner | Inputs | Outputs | Done when |
| --- | --- | --- | --- | --- | --- |
| 23:45-00:05 | Preflight `main` (`npm run build`, `ffmpeg` on PATH, fresh `verify-logs/`), create worktrees (`../sd-p8-docs`, `../sd-p8-scan`) and gitignored `film/phase8/`, launch tracks A, B, C | Claude | `main`, this plan | 2 worktrees + `film/phase8/` workspace; 3 agents running | Neon (A) and Astra 6.3 (B, C) active in parallel |
| 00:05-01:00 | **Track C:** secret & privacy scan of `git log --all` (all branches/tags), `plans/`, `.claude/`, `assignment/` | Astra 6.3 | Full repo history & tree | `plans/phase8/privacy-scan.md` (paths/commits only, no secret text) | Zero unresolved tokens, keys, emails, private paths, or PII; if history rewrite needed, scrub & rebase A before 01:30 |
| 00:05-02:30 | **Track A:** write README, agent setup, architecture, extending, one-page note, submission draft | Neon | `main`, `docs/product/`, `verify-logs/verify-table.md`, `verify-logs/load.log` | PR (`claude/p8-docs`): `README.md`, `AGENTS.md`, `CLAUDE.md`, `docs/ARCHITECTURE.md`, `docs/EXTENDING.md`, `docs/NOTE.md`, `docs/SUBMISSION.md` | All 7 docs complete; only video URL marked `[CP3]`; numbers match `verify-logs/` |
| 00:05-02:30 | **Track B:** `agent-demo-film` steps 1-3 (`C:\Users\lokes\.claude\skills\agent-demo-film\`) — facts, outline, Playwright takes (`PORT=3012`, fresh `DATA_DIR`: `AI_ADAPTER=fake` for AI/maps, real local OCR on sample 03, terminal `npm run verify`), frame check, dialogue script + recording guide | Astra 6.3 | Built app, `agent-demo-film` skill | `film/phase8/{facts.md,outline.md,script.md,recording-guide.md}`, `film/phase8/takes/*` (`marks.json`) | Script ~300 words (~2 min at 150 wpm); every planned visual backed by checked takes; raw media stays gitignored |
| 02:30-03:30 | Merge Track A + Track C PRs into `main`; run full 5-command gate on `main` | Claude | PRs from A & C | Green `main` + fresh `verify-logs/` | All 5 gate commands exit 0 (22/22 verify suites) |
| 03:30-04:30 | Blind stranger test: local fresh clone (`git clone --no-hardlinks`) into temp dir, follow only `README.md` (+ linked `AGENTS.md`) | Astra 6.3 | Green `main` | `plans/phase8/stranger-test.md` (committed to `main`) | Clone -> `npm install` -> `npm start` -> PDF < 5 min; `AI_ADAPTER=fake` demo works |
| 04:30-05:15 | Patch any `README.md`/`AGENTS.md` gaps from stranger test; re-run gate & re-test | Neon + Claude | `stranger-test.md` | Patch PR merged to `main` | Re-test passes; all 5 gate commands exit 0 |
| 08:30-09:15 | **CP1:** approve `film/phase8/script.md`, sign off on `privacy-scan.md` (public flip), open Google Form to confirm exact fields, record voice-over | Owner | `script.md`, `recording-guide.md`, `privacy-scan.md`, form URL | Approved script, exact form fields, `film/phase8/raw/*` (MP4/MKV), public go-ahead | Voice-over saved; owner approves going public; form fields known |
| 09:15-09:45 | Flip `lokeshrana9999/snapdoc` public (`gh repo edit --visibility public`); verify unauthenticated clone (`git -c credential.helper= clone`); run any minor CP1 visual re-capture if needed | Claude (+ Astra if reshoot) | Owner sign-off, clean scan | Public GitHub repo | Unauthenticated clone succeeds; repo URL returns 200 |
| 09:15-10:15 | `agent-demo-film` steps 5-6: Parakeet transcribe, `words.py`, `edl.json`, webcam crop, `cut.py`, per-section cues, `cues.py`, `CUE-plan.md` | Astra 6.3 | `film/phase8/raw/*`, `takes/*` | `film/phase8/{vo.wav,cam.mp4,film.json,CUE-plan.md}` | `cut.py` sync <= 0.05 s; `cues.py` 0 errors; `CUE-plan.md` ready |
| 10:15-10:30 | **CP2:** approve `film/phase8/CUE-plan.md` and decide any flagged cut/claim notes | Owner | `film/phase8/CUE-plan.md` | Approved cue plan | Owner signs off on visuals, subtitles, and cut decisions |
| 10:30-11:30 | `agent-demo-film` steps 7-8: HyperFrames build, `hyperframes check`, cue snapshots, text-vs-source check, render 1080p + 720p | Astra 6.3 | `film.json`, `takes/*` | `film/phase8/out/snapdoc-demo.mp4` (1080p), `film/phase8/out/snapdoc-demo-720.mp4` | `hyperframes check` 0 errors; all cue frames & source strings match |
| 11:30-12:00 | Independent review of finished video (audio/lip sync, cue timing, readability, zero leaked secrets/PII, claims match code) | Neon | 720p/1080p renders, `CUE-plan.md` | `plans/phase8/video-review.md` | Pass verdict, or concrete cue/frame fix list sent to Astra 6.3 |
| 12:00-12:30 | Apply Neon review fixes; re-verify changed frames & re-render; prepare exact Google Form answers | Astra 6.3 + Claude | `video-review.md`, CP1 form fields | Final 1080p + 720p MP4s; form draft | Changed frames verified; zero open blockers (else trigger 12:15 fallback) |
| 12:30-13:00 | **CP3:** watch 720p, upload 1080p (YouTube unlisted / Loom), patch video URL, sweep `[CP3]`, push `main`, fill & submit Google Form | Owner + Claude | Final MP4, `docs/SUBMISSION.md` | Video URL in `README.md` + `SUBMISSION.md`, pushed `main`, submitted form | `git grep "\[CP3\]"` empty; links return 200; form submitted |
| 13:00-15:00 | Hard buffer before deadline | All | Any slip | Pickup line, fallback cut, or hotfix | Form submitted before 15:00 IST |

**Why these assignments.** Neon writes the 7 developer/submission docs for voice consistency with the four in-product docs it already authored, and runs the independent video review because it did not build the film. Astra 6.3 (`gpt-6.3-astra`) runs the entire `agent-demo-film` pipeline (owner rule), executes the full git-history privacy scan (systematic CLI auditing), and runs the blind stranger test because it did not write `README.md`. Claude orchestrates worktrees, merges, gates, repo visibility, and Google Form pre-fill.

## Owner checkpoints

1. **08:30-09:15 (CP1 — morning batch):** approve `film/phase8/script.md` (keep tweaks within captured footage); sign off on `plans/phase8/privacy-scan.md` so Claude makes the repo public; open `https://forms.gle/aAEq4ydcrUPFrNae7` once and paste its field list to Claude; record the 2-minute webcam+mic voice-over in one sitting per `recording-guide.md` and save to `film/phase8/raw/`.
2. **10:15-10:30 (CP2 — cue check):** approve `film/phase8/CUE-plan.md` and decide any repeated-line or claim flags from `edl.json`.
3. **12:30-13:00 (CP3 — upload and submit):** watch `film/phase8/out/snapdoc-demo-720.mp4`; upload `snapdoc-demo.mp4` (1080p) to YouTube unlisted or Loom and send Claude the URL; review the pre-filled Google Form and press **Submit**.

## Dependencies and parallel tracks

Tracks A, B, and C touch disjoint paths and run concurrently overnight. Track C finishes first (01:00) so any history scrub completes before Track A merges; making the repo public runs after CP1 in parallel with video cut.

```
+------------------+   +------------------+   +------------------+
| Track A (Neon)   |   | Track C (Astra)  |   | Track B (Astra)  |
| 7 docs + AI setup|   | History scan     |   | Prep+Cap+Script  |
+------------------+   +------------------+   +------------------+
         |                      |                      |
         |                      v                      |
         |             +------------------+            |
         |             | Scan clean?      |            |
         |             +------------------+            |
         |                |            |               |
         |               no           yes              |
         v                v            |               v
+------------------+      X scrub      |      +------------------+
| Merge + Stranger |<------------------+----->| CP1 08:30 Owner  |
| test (Astra)     |                          | Script+Pub+Rec   |
+------------------+                          +------------------+
         |                                             |
         |                                             v
         |                                    +------------------+
         |                                    | Cut + CP2 + Build|
         |                                    | + Neon rev + Fix |
         |                                    +------------------+
         |                                             |
         v                                             v
+----------------------------------------------------------------+
| CP3 12:30 Upload + Links + Submit Form                         |
+----------------------------------------------------------------+
```

## Gates and stranger-test criteria

Every PR touching code, scripts, or `docs/product/`—plus `main` after merging Track A and any stranger-test doc patch—must exit 0 on all five commands:
`npm run typecheck`, `npm test` (baseline 2600 tests), `npm run build`, `npm run test:product-docs` (9 checks; rerun with `SNAPDOC_WRITE_DOC_PDFS=1` if any in-product doc changes), and `npm run verify` (22 suites, 27 brief lines; forces `AI_ADAPTER=none`, while AI tests inject `FakeAiAdapter`).

Stranger-test pass criteria (`plans/phase8/stranger-test.md`, run by Astra 6.3 in a fresh temp clone following only `README.md` and its linked `AGENTS.md`, on a clean `DATA_DIR` and free port):
1. `git clone` -> `npm install` (plus `npx playwright install chromium` if absent, documented in `README.md`) -> `npm start` succeeds with zero undocumented steps and produces a downloaded PDF in **under 5 minutes**.
2. `http://127.0.0.1:3000` loads all 3 samples and 4 product docs with zero console or 4xx/5xx errors; sample `document.md` bytes on disk remain unchanged.
3. Export `03-checkout-visual-audit` to PDF; downloaded PDF opens cleanly with selectable text, bookmarks, and "Page X of Y" footer.
4. Restart with `AI_ADAPTER=fake` (testing both PowerShell and POSIX snippets from `README.md`/`AGENTS.md`), run Write with AI, Turn into steps, and a process map; Accept + one-step `Ctrl+Z` undo succeed.
5. `GET /api/health` returns 200; stopping the server leaves no stray Chromium process.

## Content outlines

### README (`README.md`) + agent setup (`AGENTS.md`, `CLAUDE.md`)
- **Top:** hero screenshot (`docs/product/10-how-snapdoc-works/images/finished-guide.png`), one-sentence pitch, 2-minute video link (`[CP3]`).
- **Start:** Node 24 / npm 11, PowerShell (`npm install; npm start`) and POSIX (`npm install && npm start`), optional `npx playwright install chromium` note, first-boot seeding into `data/`, and why there is no hosted demo.
- **Local AI setup (humans & coding agents):** link to `AGENTS.md` (with `CLAUDE.md` pointing to it); copy-paste PowerShell/POSIX commands for `AI_ADAPTER=fake` (30-second recorded demo), `AI_ADAPTER=claude` (`claude auth login`, `AI_MODEL`, `AI_MAX_CONCURRENT`, `CLAUDE_BIN`), `AI_ADAPTER=none`, `OCR_ADAPTER`, `GET /api/ai/status` health check, and test commands (`npm run test:e2e`, `npm run verify`).
- **Prove it:** live `npm run verify` 22-suite / 27-brief-line table from `verify-logs/verify-table.md` + load numbers from `verify-logs/load.log`.
- **Requirement map:** brief line -> code path -> proving suite.
- **Architecture & docs:** one ASCII diagram + links to `docs/ARCHITECTURE.md` (GitHub-readable ports/adapters map, package boundaries, AI & export flows, linking to `docs/product/11-architecture`), `docs/EXTENDING.md` (step-by-step pairing-round recipes: add an annotation tool in 1 file + 1 export line, add a markdown block, add an `AiPort` adapter, add a verify suite), `docs/NOTE.md`, `docs/DECISIONS.md`, and `docs/pdf/`.
- **Known limits:** short list matching `docs/NOTE.md`.

### One-page architectural note (`docs/NOTE.md`, ~1 page)
1. **What was built (5 lines, AI lead):** local markdown + screenshot editor where AI drafts at the cursor, transforms selections behind a review card, generates `snapdoc-flow` process maps, and suggests local OCR redactions—without stored API keys or touching deterministic PDF exports.
2. **Six decisions (Choice / Alternative / Tradeoff):**
   - `AiPort` + isolated local Claude CLI + recorded `fake` adapter (vs hosted API keys): zero stored keys, fails closed unless `apiKeySource === "none"` and tools empty; live prose requires signed-in CLI.
   - Review card + dual server/client validation before insertion (vs inline ghost text): unaccepted drafts never touch autosave/history/PDF, unsafe markdown/images rejected, 1-step undo; extra Accept click and stale-on-edit close.
   - Local `tesseract.js` OCR behind `OcrPort` returning only `{kind, box}` + flattened opaque export masks (vs cloud OCR or SVG overlays): PII stays local and cannot be extracted from PDF; ~2.5 s scan, originals remain unredacted on disk.
   - One `draw(ctx, item, env)` tool registry + non-destructive `EditLayer` (vs dual renderers): 0-pixel parity drift, new tool = 1 file + 1 index line; annotation text prints as raster.
   - Content-addressed version manifests shared by History and async Export (vs exporting mutable live state): edit-while-exporting safe by construction, exact cache hits, undoable restore; future GC must trace manifests.
   - Own `mdast <-> ProseMirror` codec + pinned Chromium worker with in-place PDF normalization (vs `@tiptap/markdown` Beta + `pdf-lib`): byte-identical sample round-trip, sharp 4K/tall figures, deterministic SHA-256 PDFs; Chromium footprint + postprocess upkeep.
3. **Numbers:** `verify` (22/22 suites, 2600 unit tests), load test (20 concurrent exports while saving: p50/p95 export, save p95, lag p99, peak RSS), determinism (4 runs, identical SHA-256), OCR timing (~2.5 s).
4. **Not working yet:** raster annotation text in PDF; ultra-tall aspect ratios (>1:3.5 narrow on A4); single-process SQLite; English-only OCR; fake tests verify AI plumbing/safety, not live prose quality; 12-node/18-edge map cap.
5. **Next (priority):** explicit "split into panels" for tall captures; extra `AiPort` adapters (Codex / Ollama); PDF annotation text layer; Playwright Docker image; blob GC.
6. **How AI agents were used:** honest breakdown of models and roles (Claude orchestrator/merges, Neon planning/audits/docs/video review, Astra 6.3 implementation/video/stranger test), human checkpoints, and keeping `plans/` and `.claude/` in the repo as the build trail.

### 2-minute demo video (`film/phase8/outline.md`, real captures)
| Sec | Section | On screen & real footage |
| --- | --- | --- |
| 0:00-0:15 | Intro | Large webcam -> finished `Check an invoice` guide; thesis: local docs + safe AI without keys or leaked PII |
| 0:15-0:45 | Write & transform | Playwright (`AI_ADAPTER=fake`, small webcam): `/ai` `Draft a sign-in check` -> review card -> Accept -> `Ctrl+Z`; select paragraph -> `AI > Turn into steps` (showing Rewrite/Shorten/Fix grammar) -> Accept; flash `AiPort` |
| 0:45-1:05 | AI process maps | Playwright (`AI_ADAPTER=fake`): `/flow` -> AI Generate / Change map -> review card -> Accept -> editable vector map persisted as `snapdoc-flow` markdown |
| 1:05-1:30 | Smart redaction | Playwright (sample 03, real local OCR): click billing screenshot -> **Suggest redactions** (IBAN, PAN, ERP key) -> **Mask all** -> step callout (`N`) + crop (`C`) -> reload -> reopen & reset crop |
| 1:30-1:50 | Export & proof | Playwright: **Export PDF**, keep typing while tray finishes -> PDF viewer (sharp 4K/vector map, bookmarks, "Page X of Y", flattened masks); quick **History** diff + restore/Undo; terminal `npm run verify` 22/22 green |
| 1:50-2:00 | Close | Webcam returns; `AiPort` + 1-file `defineTool` flash; end card with repo URL, `npm install && npm start`, `AGENTS.md` |

### Submission doc (`docs/SUBMISSION.md`)
One page with all links: public GitHub repo (`https://github.com/lokeshrana9999/snapdoc`), one-command start, local AI setup (`AGENTS.md`), 2-minute video URL (`[CP3]`), `README.md`, `docs/NOTE.md`, `docs/ARCHITECTURE.md`, `docs/EXTENDING.md`, `docs/DECISIONS.md`, the 4 exported PDFs in `docs/pdf/`, and the note explaining no hosted demo.

## Google Form (`https://forms.gle/aAEq4ydcrUPFrNae7`)

unverified: I cannot open the form URL from this environment; owner confirms exact fields at CP1 (08:30) so Claude prepares valid answers before CP3. Expected fields and sources:
- Candidate name, email, role (Full Stack Developer, Round 2) -> Owner / `assignment/ASSIGNMENT.md`.
- Submission doc URL -> `https://github.com/lokeshrana9999/snapdoc/blob/main/docs/SUBMISSION.md`.
- Public repo URL -> `https://github.com/lokeshrana9999/snapdoc` (public at 09:15).
- Hosted demo URL -> Leave blank if optional; if URL-validated & required, enter the submission doc or repo URL and note local-first setup in comments.
- Demo video URL -> Owner's YouTube unlisted / Loom link (CP3).
- Architectural note link / summary -> `docs/NOTE.md` (URL + paste if a text box exists).
- AI tools used (if asked) -> Section 6 of `docs/NOTE.md`.

## Risks and fallbacks

| Risk | Trigger | Fallback |
| --- | --- | --- |
| Narrated video misses 13:00 | Render or review not clean by 12:15 | Astra 6.3 exports a silent captioned 2-min cut from the same fresh Playwright takes (~15 min), ready for 12:30 CP3 |
| Model quota exhausted | Astra 6.3 or Neon rate-limited | Shift remaining doc edits to the other model/Claude; `agent-demo-film` Python/Node scripts run locally via Claude |
| Stranger test fails | Cold install/PDF > 5 min or error at 03:30 | Fix `README.md`/startup docs (e.g. `npx playwright install chromium`), re-run gate + stranger test by 05:15 |
| Secret/PII found in git history | Track C flags any hit by 01:00 | Scrub tree or run `git filter-repo` before merging Track A; rebase worktrees and re-scan; never flip public with open hits |
| Parakeet or `ffmpeg` fails on Windows | Transcribe/render error at 09:15 | Fall back to `--engine whisper --model medium.en` (`references/cut.md`); verify `ffmpeg` on PATH at 23:45 preflight |

## What's cut (P2 items)

Zero new product features ship in Phase 8. All six P2 items from `plans/ambitious-plan.md` are cut and listed under "Next" in `docs/NOTE.md`: **P2.1 Dockerfile** (45+ min cross-OS build risk; `npm install && npm start` is verified on Node 24), **P2.2 live PDF preview pane** (2 h, risks perf/verify regressions), **P2.3 tray self-check badge** (1 h, `npm run verify` already checks offline), **P2.4 block drag handles** (1 h, Tiptap v3 codec/perf risk), **P2.5 command palette** (1 h, `/` menu + `Ctrl+J` + outline already cover navigation), and **P2.6 hosted demo** (excluded by owner's fixed decision).

next: run `npm run build` and check `ffmpeg -version` on `main`, then create `../sd-p8-docs` and `../sd-p8-scan` to launch Tracks A, B, and C.
