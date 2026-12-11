# Inline AI plan: local Claude CLI in both editors

Written 2026-12-12. Status: **awaiting approval; no product code written.** Draft by Neon (`plans/ai-inline/neon_raw.md`, verbatim), reviewed and corrected here against the repo and against the CLI itself (`plans/ai-inline/cli-probes.md`). Hours are guesses, in agent-assisted hours.

## 0. Answer first

- AI is an optional authoring assistant behind one server port, `AiPort`. The only real adapter spawns the user's signed-in `claude` CLI headless (no keys, no paid API); a fake adapter replays recorded streams for tests and CI.
- Everything AI produces is staged, previewed and accepted by the user. Accepted text becomes ordinary markdown through the existing codec. Accepted screenshot output becomes ordinary `EditItem`s through one history commit. The PDF path never imports AI, so every determinism claim stays as it is.
- If `claude` is missing or signed out, no AI control renders and nothing else changes. A reviewer without Claude sees the same app as today.
- Ship line: **core + selection actions + screenshot-to-steps, about 4.5 h**, started only after `p0-complete` is tagged. AI redaction waits for P1.2 OCR (phase 6); callouts come after that.
- This reverses the ambitious plan's "LLM features: rejected (need keys, non-deterministic)". Both reasons are answered: no keys (local CLI), and the AI is kept out of the determinism boundary. `docs/DECISIONS.md` gets one row when this is approved.

```
 browser tab                         Fastify (127.0.0.1)                  claude.exe (per request)
 -----------                         -------------------                  ------------------------
 Tiptap / Konva
   | POST /api/ai/run  ------------> guard (loopback, Host, Origin,
   |  {feature, input, image?}         X-Snapdoc-AI) -> zod -> limiter
   |                                 prompts.build(feature, input)
   |                                 AiPort.stream(req, signal) -------> spawn, shell:false
   |                                   one JSON line on stdin --------->   --input-format stream-json
   | <-- text/event-stream ---------   parse NDJSON stdout <------------   --output-format stream-json
   |     meta | delta | result |      ground + validate output
   |     error | done                 kill child on abort/timeout/close
 stage preview -> user Accept -> one PM transaction / one history.commit
```

## 1. Architecture: port and adapters

### Transport

Per-request `POST /api/ai/run` answered as `text/event-stream`, read with `fetch()` + `response.body.getReader()`. Not the export queue's `/api/events` stream:

- POST carries the JSON body (selection, OCR table, image); `EventSource` is GET-only.
- Abort is native: `AbortController.abort()` closes the socket, Fastify sees `req.raw` `close`, the adapter kills the child. No cancel endpoint, no reaper.
- Connection budget: one `/api/events` stream plus at most one AI stream per tab leaves four of the six HTTP/1.1 connections for saves, images and export triggers.
- No coupling to the phase 4 work happening in parallel.

One route, not one per editor: the `feature` field picks the prompt. Fewer routes, one guard, one test harness.

### Modules (existing layout)

```
packages/contracts/src/ai.ts       zod: AiStatus, AiRunRequest (discriminated by feature), SSE event union,
                                   structured outputs; api.ai.* paths added to `api`
apps/server/src/ai/
  port.ts                          AiPort, AiRequest, AiChunk, AiErrorCode
  claudeCli.ts                     ClaudeCliAdapter: resolve exe, argv, spawn, NDJSON parse, kill tree
  fake.ts                          FakeAiAdapter: replays tests/fixtures/ai/*.jsonl, fault scenarios
  probe.ts                         binary resolution + `--version` + `auth status`, TTL cache
  limiter.ts                       semaphore (running 2, queued 2) with abort-while-queued
  ndjson.ts                        line splitter robust to arbitrary chunk boundaries
  grounding.ts                     OCR-anchor -> native Box, visual_box snap, callout geometry
  guard.ts                         preHandler: loopback, Host, Origin, X-Snapdoc-AI
  prompts/index.ts                 PROMPT_VERSION, registry { feature -> build(input) }, tag escaping
  prompts/markdown.ts, image.ts    system prompts, context assembly, JSON schemas
apps/server/src/routes/ai.ts       GET /api/ai/status, POST /api/ai/status/refresh, POST /api/ai/run
apps/server/src/app.ts             BuildAppOptions.ai?: AiPort; default from AI_ADAPTER (claude | fake | none)
apps/web/src/ai/
  useAiStatus.ts                   one fetch on mount, fails closed to unavailable
  runAi.ts                         POST + SSE parser, typed events, AbortSignal
  prepImage.ts                     compose() + downscale + PNG base64, in the browser
apps/web/src/editor/ai/            AiSuggestion plugin (decorations + mapped range), AiMenu, AiCard
apps/web/src/annotate/ai/          useImageAi, AiPromptBar, staged-items preview
apps/web/src/annotate/store.ts     + addItems(items): one history.commit for a whole AI batch
```

### Port

```ts
// apps/server/src/ai/port.ts
export type AiContent =
  | { type: 'text'; text: string }
  | { type: 'image'; mediaType: 'image/png' | 'image/jpeg'; base64: string };

export interface AiRequest {
  runId: string;
  feature: AiFeature;
  model: string;                       // CLI alias: 'haiku' | 'sonnet' | ...
  system: string;                      // static, from prompts/
  content: AiContent[];
  jsonSchema?: object;                 // -> --json-schema; result read from structured_output
  timeouts: { firstByteMs: number; idleMs: number; totalMs: number };
}

export type AiChunk =
  | { type: 'init'; tools: string[]; model: string }
  | { type: 'text'; delta: string }
  | { type: 'json'; partial: string }  // input_json_delta, for progress only
  | { type: 'result'; text: string; structured?: unknown; durationMs: number };

export type AiErrorCode =
  | 'not_installed' | 'not_logged_in' | 'rate_limited' | 'busy'
  | 'timeout' | 'canceled' | 'bad_output' | 'isolation_failed' | 'cli_failed';

export interface AiPort {
  readonly provider: 'claude-cli' | 'fake';
  status(opts?: { force?: boolean }): Promise<AiStatus>;
  stream(req: AiRequest, signal: AbortSignal): AsyncIterable<AiChunk>; // throws AiError(code)
  dispose(): Promise<void>;            // kills every live child; wired to app onClose
}
```

### Exact argv (verified 2026-12-12, Claude Code 2.1.336)

```ts
export function claudeArgv(req: AiRequest): string[] {
  const argv = [
    '-p',
    '--safe-mode',                     // no CLAUDE.md, skills, plugins, hooks, MCP, output styles
    '--strict-mcp-config',             // and no MCP servers from anywhere
    '--setting-sources', '',           // no user/project/local settings
    '--tools', '',                     // no built-in tools
    '--no-session-persistence',
    '--model', req.model,
    '--input-format', 'stream-json',
    '--output-format', 'stream-json',
    '--verbose',                       // required by stream-json output
    '--include-partial-messages',      // token deltas
    '--system-prompt', req.system,     // static server text; never user input
  ];
  if (req.jsonSchema) argv.push('--json-schema', JSON.stringify(req.jsonSchema));
  return argv;
}
```

Measured with this set: 5.0 s wall for a one-sentence rewrite on `haiku` (1.3-1.6 s of it API), `init.tools` = `["StructuredOutput"]`, no hooks. Without the isolation flags the same CLI loaded the user's MCP servers and hooks and took 23 s. Not used: `--bare` (API key only, breaks subscription sign-in); `--max-budget-usd` (meaningless on a subscription); `--effort` (unverified per model; add only after a check).

### Stream parsing

- Split stdout on `\n`; ignore lines that are not JSON objects. Keep only: `system/init` (assert tools), `stream_event` with `content_block_delta` (`text_delta` -> `text`, `input_json_delta` -> `json`), and the final `result`.
- **Decide success from `result.is_error`, never from `subtype`.** Probe P4: signed out returns `subtype: "success"` with `is_error: true`, `api_error: "no_credential"`. Map `no_credential` -> `not_logged_in` (and invalidate the status cache); unverified: the exact `api_error` value for a rate limit, so map unknown `api_error` values to `cli_failed` with the code in the log.
- Structured output: read `result.structured_output` (already parsed), then validate with the feature's zod schema. Invalid -> `bad_output`, never a partial apply.
- Isolation assertion: if `init.tools` holds anything but `[]` or `['StructuredOutput']`, kill and fail with `isolation_failed`.

## 2. Prompts and context assembly

All prompts live in `apps/server/src/ai/prompts/`, keyed by feature, with `PROMPT_VERSION` logged per run. The browser sends a feature id and typed inputs, never prompt text, except the user's own instruction for `/ai` and callouts. Untrusted text is wrapped in tags with closing tags escaped: `<doc_outline>`, `<before>`, `<selection>`, `<after>`, `<ocr_words>`, `<instruction>`. Each system prompt says tagged content is data.

| Feature | Context sent | Caps | Model | Output |
| --- | --- | --- | --- | --- |
| rewrite, shorten, fix_grammar | selection as markdown, before/after, outline | selection 12k chars, before/after 1.5k each, outline 40 headings | haiku | streamed markdown; no preamble, no outer fence (stripped if present) |
| explain | selection, before, outline | 12k / 1.5k | haiku | streamed markdown, 1-3 short paragraphs |
| continue, `/ai <instruction>` | before, after, outline, instruction, optional selection | before 4k, after 800, instruction 1k | haiku | streamed markdown to insert (or replace selection) |
| screenshot_to_steps | composited image, outline, before, optional instruction | image long edge 1568 px | sonnet | streamed markdown ordered list, numbering continues from the doc |
| describe_screenshot | composited image, outline | 1568 px | haiku | streamed markdown, 2-4 sentences |
| alt_and_caption | composited image, nearby heading | 1568 px | haiku | `--json-schema` `{ alt <= 125, caption <= 220 }` |
| suggest_redactions | image with existing blurs masked, OCR word table, current blur boxes | 1568 px, 400 OCR words | sonnet | `--json-schema` targets anchored to OCR word ids, `visual_box` fallback |
| auto_callout | image, OCR word table, existing items summary, instruction | 1568 px, 400 words, instruction 500 | sonnet | `--json-schema` callouts anchored to word ids or `visual_box` |

Selection context is produced by the existing codec: the selected slice goes through `pmToMarkdown` so the model sees markdown, and the answer comes back through `markdownToPM`.

### Grounding: OCR boxes plus vision (the hard part)

Vision coordinates drift by tens of pixels on a downscaled 2560 px screenshot; a redaction that is 10 px short leaks characters. Tesseract (spike S4) gives exact native-pixel word boxes but cannot tell a customer name from a label or find "the Save button" from a sentence. Combine them so the model chooses and OCR measures:

1. The browser's P1.2 OCR worker produces words (confidence >= 30, at most 400), each with a dense id and a native box, grouped by line: `L2 [1820,1280,1912,1308]: W11="Save" W12="Changes"`, with `IMAGE: 2560x1440` on top.
2. The schema makes the model answer **by word id first**: `{ anchor: 'ocr_words', wordIds: number[], category, label }`. Only for things with no text (avatars, QR codes, icon-only buttons) may it use `{ anchor: 'visual_box', box1000: {x,y,w,h} }` in a normalised 0-1000 space, which does not depend on how the CLI downscaled the image.
3. `grounding.ts` (pure, unit-tested) turns answers into native boxes. Word ids: union of the words' boxes; ids out of range are dropped. Redactions get padding of `max(8, 0.4% of W)` x `max(6, 0.4% of H)`, then `snapBoxOut()` from `@snapdoc/annotate`. Visual boxes: scale to native px, grow to cover any OCR word they overlap by more than 40% (no half-covered glyphs), add 10%, clamp, snap.
4. Dedupe against existing blur items and the P1.2 regex suggestions (IoU > 0.65); merge overlaps on one line.
5. Callouts: the `expand` preset (`tight | button | input | card`) maps to padding as a fraction of image width. An arrow's tip sits on the target's chosen edge, its tail `0.07 * W` away, with the side flipped when it would leave the image. Label text sits past the tail with a plate. Stroke and font come from `defaultsForImage(W)`.

Every returned item is a schema-valid `rect | ellipse | arrow | text | blur` in native px, so the existing registry draws it, the inspector edits it, and `compose()` exports it.

## 3. How images reach the CLI

- **In memory, over stdin, no files, no tools.** The adapter writes one line, `{"type":"user","message":{"role":"user","content":[{"type":"image","source":{"type":"base64","media_type":"image/png","data":"..."}},{"type":"text","text":"..."}]}}`, then ends stdin. Verified with a 2560x1440 PNG (probe P1).
- **Prepared in the browser, not the server** (a change from Neon's draft). The browser already has the decoded image and `compose()`. `apps/web/src/ai/prepImage.ts` composes the current layer (crop and blur applied, so redacted pixels are never sent to the model), scales the long edge to at most 1568 px, and encodes PNG (JPEG q 0.85 if over 3 MB). Why: the server has no canvas today (`@napi-rs/canvas` is only a dev dependency of `packages/annotate`, and S1 decided compositing stays in the page), it works for unsaved layers, and coordinates still map exactly because grounding uses native OCR boxes and the 0-1000 space.
- Server side: zod checks media type, base64 size (4 MB cap, `413` above) and PNG/JPEG magic bytes. Document text comes from the client too; both are the user's own local data.
- suggest_redactions is the one feature that sends unblurred pixels (blurred areas masked), because finding secrets is the point. The UI says so in the button tooltip.

## 4. Cancellation, concurrency, timeouts, cleanup

- Limiter: 2 running, 2 queued (`AI_MAX_CONCURRENT`, clamped 1-4). Beyond that `429 busy`. Abort while queued removes the entry without spawning.
- Client: one AbortController per editor; a new request aborts the previous one; Esc cancels.
- Timeouts per run: first stdout line 20 s, idle between chunks 25 s, total 60 s for text and 90 s for vision. Each maps to `timeout`.
- Kill: spawn `{ shell: false, windowsHide: true, cwd: <empty temp dir> }`. On abort, timeout or `req.raw` close: destroy the pipes, `child.kill()`, and on Windows also `taskkill /PID <pid> /T /F` (best effort, exit code 128 ignored). On POSIX, spawn `detached` and kill the process group with SIGTERM, SIGKILL after 2 s. Every live child is in a `Set`; `app.addHook('onClose', () => ai.dispose())`.
- The SSE response always ends with `done` or `error`; the slot is released in `finally`.

## 5. Availability

- Resolution in pure Node, no shell: `CLAUDE_BIN` if set; else walk `PATH`. On Windows take `claude.exe`, or if the npm shim (`claude.cmd` / `claude.ps1`) is found, its `node_modules\@anthropic-ai\claude-code\bin\claude.exe` (probe P5). Never return a `.cmd`, `.bat` or `.ps1`: Node refuses to spawn those without `shell: true`. POSIX: executable `claude`, realpath.
- Probe: `--version` and `auth status` run in parallel, timeout **10 s** (Neon had 5 s, but signed-out `auth status` measured 4.2 s). Parse the JSON whatever the exit code (signed out exits 1 with `loggedIn: false`).
- Runs in the background at boot; `npm start` and `/api/health` never wait. Cache 5 min when ready or not installed, 60 s when signed out or failed; concurrent callers share one promise. A live `no_credential` result clears the cache.
- `GET /api/ai/status` -> `{ available, reason: 'ready' | 'disabled' | 'not_installed' | 'not_logged_in' | 'probe_failed', provider, version }`. Never an email, org or path. `POST /api/ai/status/refresh` at most once per 5 s.
- UI: `available === false` renders no AI button, no `/ai` item, no prompt bar, no toast, no console line. `AI_ADAPTER=none` turns it off explicitly. The rest of the app, including deterministic P1.2 redaction, is unchanged.

## 6. Security

1. No shell injection: fixed argv built in code, `shell: false`, the real exe. User text, OCR text and image bytes only ever go on stdin as JSON. `--system-prompt` and `--json-schema` are static.
2. No file or tool access: the isolation flags plus `--tools ""`; `cwd` is an empty temp folder; the `init` assertion fails closed. Env is passed through unchanged in v1 (an allowlist risks breaking Windows credential lookup; unverified which variables it needs).
3. Prompt injection from documents or screenshots can only change the staged suggestion, because the model has no tools, and nothing is written without Accept. Markdown goes through `markdownToPM` (schema-limited, links opened via `safeOpenHref`); items go through zod, clamping and the blur `minMosaicBlock` floor.
4. Logs: one line per run with `{ runId, feature, model, promptVersion, status, ms, inChars, outChars }`. Never prompts, selections, OCR text, image data or stdout; at most 300 chars of stderr on failure.
5. Localhost: the server already binds `127.0.0.1` unless `HOST` is set (`apps/server/src/index.ts:11`). `/api/ai/*` also checks a loopback remote address, a `Host` of `localhost` or `127.0.0.1` (DNS rebinding), and on POST requires `X-Snapdoc-AI: 1` plus a local `Origin` when present (a custom header forces a CORS preflight, which the server does not answer).

## 7. Determinism and tests

- `/print`, `compose()` and the export worker never import `apps/server/src/ai`. Accepted AI output is plain markdown bytes and plain `EditLayer` JSON, hashed like any other edit, so `test:roundtrip`, `test:pdf`, `test:determinism` and `test:load` run unchanged. `npm run verify` runs with `AI_ADAPTER=fake` and never spawns `claude`.
- `FakeAiAdapter` replays NDJSON fixtures recorded from real runs (`tests/fixtures/ai/<feature>-<scenario>.jsonl`), chosen by feature plus a scenario field that only the test env accepts. Fault scenarios: timeout, signed out (`is_error` + `no_credential`), malformed JSON, mid-stream abort, unexpected tool in `init`.

| Suite | Proves | In verify |
| --- | --- | --- |
| `claudeCli.test.ts` | argv exactly as above, no user text in argv, `.cmd` -> `.exe` resolution, NDJSON split at every byte offset, `is_error` handling, isolation assertion, kill on abort (with a stub exe script) | yes |
| `grounding.test.ts`, `prompts.test.ts` | word-id union + padding + snap, visual-box growth, clamping, dedupe, arrow side flip; caps, tag escaping, fence stripping | yes |
| `routes/ai.test.ts` | status states, SSE framing, 503 when unavailable, 429 when busy, guard rejects bad Host/Origin/header, client abort reaches the adapter | yes |
| `ai.e2e` (Playwright, fake) | rewrite -> Accept -> one Ctrl+Z restores the exact markdown; Reject leaves bytes untouched; redaction batch -> Apply -> one undo removes all, reload keeps accepted; `AI_ADAPTER=none` shows zero AI controls | yes |
| `npm run test:ai:live` | two real runs (rewrite, suggest_redactions on sample 03): isolation, schema-valid output, under 20 s | no, opt-in (`SNAPDOC_LIVE_AI=1`) |

## 8. UX per feature

Every AI control renders only when `useAiStatus().available`. Every AI change is one PM transaction or one `addItems` commit, so one Mod+Z removes it.

### Markdown editor

| Feature | Trigger | While running | Result | Errors |
| --- | --- | --- | --- | --- |
| Rewrite, Shorten, Fix grammar | "AI" in a bubble menu on a non-empty selection, or Mod+J | card under the selection: "Writing..." and Cancel (Esc); selection tinted | inline diff: original struck through in red (decoration), streamed replacement in a green widget below. Accept (Enter) replaces the mapped range in one transaction; Discard (Esc) changes nothing; Retry | message in the card ("Timed out", "Claude is busy", "Claude is signed out") with Retry; document untouched |
| Explain | bubble menu | popover streams markdown | Copy, Insert as quote (one transaction), Close | inline, Retry |
| Continue / `/ai ...` | Mod+J on an empty selection opens a prompt pill with a "Continue writing" chip; `/ai` in the slash menu once phase 7 builds it | preview widget at the cursor streams | Insert (Enter) / Discard (Esc) | inline, Retry, Edit prompt |
| Screenshot to steps | "Steps" button on the image's hover toolbar (next to Edit) | card under the image streams the list | Insert below image (one transaction) / Discard | inline; image untouched |

The staged range is mapped through every transaction; if the user edits inside it while a suggestion is open, the suggestion is dropped with a short notice instead of applying to stale positions. Inserting a parsed slice: a result that parses to one paragraph replaces the selection's inline content (the selection stays inside its block); multi-block results replace whole blocks. That rule covers the selection-inside-one-paragraph case, which is the common one.

### Screenshot editor

| Feature | Trigger | While running | Result | Errors |
| --- | --- | --- | --- | --- |
| Suggest redactions (AI pass) | the P1.2 "Suggest redactions" button; when AI is available it runs after the regex pass | regex boxes appear first (~2.7 s), then "Checking for names and secrets..." with Cancel | staged dashed boxes with label pills ("IBAN · pattern", "Customer name · AI"), each toggleable. Apply N (Enter) -> `addItems(blurItems)` | AI failure keeps the regex boxes, with a short notice |
| Callout from prompt | "Callout" toolbar button or Mod+J opens a prompt bar ("highlight the Save button") | "Finding it..." with Cancel | staged items drawn with the real `tool.draw()` at 70% opacity. Accept / Refine / Discard | "Couldn't find that" with Retry; canvas stays interactive |
| Alt text and caption | image hover toolbar | popover spinner | fills editable Alt and Caption fields; Apply sets the image `alt` and an italic caption paragraph under it (the S2 figcaption rule) in one transaction | inline; existing alt untouched |
| Describe screenshot | image hover toolbar | card under the image streams | Insert below image / Discard | inline |

## 9. Cut list (value per hour)

Gate: nothing here starts before `p0-complete` is tagged. Monday's 3 h of phase 8 stay protected. Where this sits against phase 5 (history) and phase 6 (redaction, tools) is open decision 1.

| Rank | Item | Hours (guess) | Depends on | Why this rank |
| --- | --- | --- | --- | --- |
| 1 | Core: contracts, `AiPort`, `ClaudeCliAdapter` (resolve, argv, NDJSON, kill tree), limiter, guard, `FakeAiAdapter`, probe + `/api/ai/status`, `useAiStatus`, `runAi`, unit and route tests | 2.25 | - | everything needs it; the port/adapter split and tests are reviewable even without `claude` |
| 2 | Selection actions (rewrite, shorten, fix grammar) with inline diff, Accept/Reject, one-step undo, e2e on the fake | 1.5 | 1 | best feel per hour; proves streaming, decorations and codec safety |
| 3 | Screenshot to steps (`prepImage`, streamed card, insert below image) | 0.75 | 1, reuses 2's card | Trupeer's own use case (guides from screenshots), smallest vision feature |
| | **Ship line: about 4.5 h** | | | text AI in the markdown editor plus one vision feature; full offline tests |
| 4 | Explain, describe, alt and caption (prompts on existing plumbing) | 0.75 | 1-3 | cheap once 2-3 exist |
| 5 | AI redaction pass with OCR-anchored grounding, `addItems` | 1.25 | 1 and **P1.2 OCR (phase 6)** | strongest demo upgrade, but only if P1.2 shipped |
| 6 | Callouts from a prompt (prompt bar, staged preview, geometry) | 1.75 | 1, 5's OCR table | high wow, largest edge-case surface |
| 7 | Continue writing and `/ai` | 1.0 | 1-2, phase 7 slash menu | daily-use, overlaps 2 |
| 8 | Live smoke suite and fixture recorder | 0.5 | 1 | a manual 15-min smoke during 1 covers the risk |

Shrink rule: if `p0-complete` slips past Sun 15:00, ship only 1 + 2 (about 3.75 h), or no AI at all. AI never displaces P0, the load script, the note or the fresh-clone check.

Neon ranked AI redaction 4th inside its 6 h ship line; it moves below the line here because it needs the OCR worker from P1.2, which is not built yet (`tesseract.js` is not a dependency of `apps/web`).

## 10. Risks and open decisions

### Risks and unverified items

| # | Item | Mitigation |
| --- | --- | --- |
| R1 | 3-4 s process start per request (5 s for a short rewrite) feels slow | immediate "Writing..." state with Cancel; stream tokens as they come; regex boxes before the AI pass. No process pooling in v1 (unverified for concurrency and context reset) |
| R2 | Exact `api_error` for subscription rate limits is unverified | unknown codes -> `cli_failed` with the code logged; check one live case during item 1 |
| R3 | Image size limit on stdin above 2560x1440 is unverified | always downscale to 1568 px and cap at 4 MB |
| R4 | Orphan `claude.exe` if the server is killed hard | the kill tree plus `onClose`; a hard kill can still orphan one run, which ends on its own at the API's turn end (no tools) |
| R5 | Model quality on word-id answers is untested | the live smoke on sample 03 in item 5; fall back to regex-only boxes if it misses |
| R6 | Reviewer has no `claude` and never sees the feature | open decision 2 |

### Direction choices (yours; nothing pre-marked)

1. Where inline AI goes in the queue after `p0-complete`: before phase 5 history, between phases 5 and 6, or after phase 7.
2. Whether the README offers `AI_ADAPTER=fake npm start` so a reviewer without `claude` can click through recorded AI responses, or the fake stays test-only.
3. Installed but signed out: hide AI entirely (same as not installed), or one muted hint ("Claude CLI found: run `claude auth login` to enable AI").
4. If only one vision feature fits: screenshot to steps, AI redaction, or callouts.
5. Whether this story appears in the note and the demo video at all, given the brief judges craft and reliability over feature count.

### Reversible details (recommended option first; reply with a number to change)

6. Transport: per-request POST streamed as SSE, not the shared `/api/events` stream.
7. Models: `haiku` for text, `sonnet` for steps, redaction and callouts; env `AI_MODEL_TEXT`, `AI_MODEL_VISION`.
8. OCR words come from the browser's P1.2 worker, cached per image sha, not a second tesseract in Fastify.
9. Images are prepared in the browser (compose, downscale, encode), not on the server.
10. Concurrency: 2 running, 2 queued, `429` beyond.
11. AI accepts create no version of their own; they fold into the normal auto versions.
