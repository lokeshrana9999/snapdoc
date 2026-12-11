# Brief for Astra: review and refine snapdoc's inline AI plan

Do not read any files or run any commands; you cannot, and everything you need is inlined below. Write your answer as one markdown document and nothing else.

## Context

snapdoc is a take-home for a Full Stack Developer role at Trupeer: a Typora-style markdown editor (Tiptap v3, own mdast <-> ProseMirror codec), a non-destructive screenshot editor, and deterministic 4K PDF export. Phases 0-2 are merged; phases 3-4 (PDF, export queue, proof suite) are being built now and always come first. Today is Sat 2026-12-12; submission is due Mon 2026-12-14 15:00. The reviewer judges product craft, reliability and engineering judgment over feature count. The next interview round is a live pairing session on this repo adding a small change with AI tools.

The candidate approved the plan below (inline AI in the markdown editor only, powered by the local Claude CLI, slotted between phases 5 and 6, after `p0-complete`). Screenshot AI is parked by the candidate; do not bring it back.

## Your task

1. Review the plan critically: wrong assumptions, gaps, risky pieces, things that will not work with Tiptap v3 / ProseMirror or with the verified CLI facts, places where complexity is higher than the value.
2. Then refine it to be **more ambitious in product value without much more complexity or development overhead**. The ship line is about 4.75 agent-assisted hours today; the refined ship line may grow by at most about 1 hour, and anything bigger goes below the line. Good ambition here means: ideas that reuse what the plan already builds (the port, the streaming card, the inline diff, the codec, the existing save/version machinery) to deliver noticeably more for the user or the reviewer. Prefer one sharp, demoable idea over many small ones. Remove or simplify anything that does not earn its hours.
3. Keep every hard constraint: no keys or paid APIs; AI only through the local CLI or a user-built shim; nothing written to the document without Accept; one Ctrl+Z per AI change; the PDF path never imports AI; core app unchanged when no agent is available; no shell, prompt text only on stdin.

## Output format

- Section A, "Review": numbered findings, each with severity (blocker / important / minor), the problem, and the fix. Mark anything you are unsure about as unverified.
- Section B, "What changed and why": a short table of additions, cuts and simplifications with hour deltas.
- Section C, "Refined plan": the complete refined plan, same section structure as the current plan, ready to replace it. Keep it concrete (files, interfaces, argv, UX states, hours). Keep the candidate's recorded decisions.

---


## File: plans/ai-inline-plan.md

~~~~markdown
# Inline AI plan: markdown editor, local Claude CLI

Written 2026-12-12, revised the same day after the candidate's answers: **markdown editor only**; screenshot AI is parked. Status: **approved by the candidate 2026-12-12; slot between phases 5 and 6, starts after `p0-complete`. No product code written yet.** First draft by Neon (`plans/ai-inline/neon_raw.md`, verbatim, still covers the image features), reviewed and corrected against the repo and the CLI itself (`plans/ai-inline/cli-probes.md`). Hours are guesses, in agent-assisted hours.

## 0. Answer first

- AI is an optional writing assistant behind one server port, `AiPort`. Three adapters: the user's signed-in `claude` CLI run headless (default; no keys, no paid API), a generic **command adapter** that runs any shim the user's own AI agent builds, and a fake that replays recorded output for tests and the README demo mode.
- Every AI change is previewed as an inline diff and applied only on Accept, as one ProseMirror transaction through the existing codec, so one Ctrl+Z undoes it and the saved markdown is ordinary bytes. The PDF path never imports AI; determinism claims are untouched.
- No agent available: a status chip offers "Sign in to Claude", an install guide, and "Copy shim prompt" for any other agent. The editor itself shows no AI controls and nothing else changes.
- Ship line: **core + selection actions + sign-in + demo mode, about 4.75 h**, after `p0-complete`. The shim path is next (1.5 h).
- This reverses the ambitious plan's "LLM features: rejected (need keys, non-deterministic)": no keys (local CLI), and AI stays outside the determinism boundary. `docs/DECISIONS.md` gets one row when approved.

```
 browser tab                         Fastify (127.0.0.1)                   adapter (per request)
 -----------                         -------------------                   ---------------------
 Tiptap
   | POST /api/ai/run  ------------> guard (loopback, Host, Origin,        claude-cli: claude.exe -p ...
   |  {feature, input}                 X-Snapdoc-AI) -> zod -> limiter     command:    $AI_COMMAND (shim)
   |                                 prompts.build(feature, input)          fake:       recorded NDJSON
   |                                 AiPort.stream(req, signal) ---------->  spawn, shell:false, stdin JSON
   | <-- text/event-stream ---------   normalised chunks <----------------  NDJSON on stdout
   |     meta | delta | result |      kill child on abort/timeout/close
   |     error | done
 inline diff -> Accept -> one PM transaction -> existing save loop
```

## 1. User interface

All of it lives in `apps/web/src/editor/ai/` plus one chip in `apps/web/src/shell/TopBar.tsx`. The mockup shown in the planning conversation has the four states below.

### Selection menu (the main entry)

- On a non-empty text selection, a small floating menu appears with the existing marks (bold, italic, link) and an AI row: **Rewrite, Shorten, Fix grammar, Explain, Ask...**. Ctrl+J opens the same row from the keyboard. Code blocks get Explain only.
- Rewrite, Shorten and Fix grammar run at once. Ask opens a one-line prompt ("make this friendlier", "turn into a table") above the selection.

### Inline diff

- While streaming, the selection is tinted and a card under it shows "Writing..." with Cancel (Esc).
- The original stays in the document, struck through in red (a decoration, not a change); the new text streams into a green widget right after it. Nothing in the document changes yet.
- **Accept (Enter)** replaces the mapped range in one transaction. **Discard (Esc)** removes the decorations, zero edits. **Retry** runs again. A footer shows feature, model and time ("Shorten · haiku · 2.1 s").
- If the user edits inside the staged range while a suggestion is open, the suggestion is dropped with a short notice instead of applying to stale positions.
- Slice rule: a result that parses to one paragraph replaces the selection's inline content (the selection stays in its block, the common case); a multi-block result replaces whole blocks.

### Prompt pill at the cursor

- Ctrl+J on an empty selection (or `/ai` once phase 7's slash menu exists) opens a pill: free text plus a "Continue writing" chip. Enter runs.
- The answer streams into a green preview block at the cursor. Insert (Enter) / Discard (Esc), one transaction.

### Explain

- Streams into a popover beside the selection: Copy, Insert as quote (one transaction), Close. Never edits otherwise.

### AI status chip (top bar)

| State | Chip | Popover |
| --- | --- | --- |
| ready | small "AI" with a green dot | "Claude Code 2.1.336, signed in" (or the shim's name) |
| demo (`AI_ADAPTER=fake`) | "AI demo" | "Recorded responses, no model is called" |
| signed out | "AI" with an amber dot | "Claude is signed out." **Sign in to Claude** button (section 6) |
| not installed | "AI off" | "No AI agent found." **Install guide** (link to Claude Code docs) and **Copy shim prompt** (section 7) |

In every state except ready and demo, the editor shows no AI row, no pill and no `/ai` item. The chip is the only trace, so the core app looks and behaves as it does today.

### Errors

Shown inside the card or pill, never as a modal: "Timed out. Try again.", "Claude is busy. Try again in a moment.", "Claude is signed out." (with Sign in), "The agent's answer couldn't be used." Each has Retry; the document is never touched.

## 2. Architecture: port and adapters

### Transport

Per-request `POST /api/ai/run` answered as `text/event-stream`, read with `fetch()` + `response.body.getReader()`, not the export queue's `/api/events`:

- POST carries the JSON body; `EventSource` is GET-only.
- Abort is native: `AbortController.abort()` closes the socket, Fastify sees `req.raw` `close`, the adapter kills its child. No cancel endpoint.
- Budget: `/api/events` plus at most one AI stream per tab leaves four of six HTTP/1.1 connections for saves and exports.
- No coupling to the phase 4 work in progress.

### Modules

```
packages/contracts/src/ai.ts       zod: AiStatus, AiRunRequest (by feature), SSE events, shim protocol types; api.ai.*
apps/server/src/ai/
  port.ts                          AiPort, AiRequest, AiChunk, AiError codes
  spawn.ts                         shared: spawn shell:false, NDJSON lines, timeouts, kill tree, live-child set
  claudeCli.ts                     resolve claude.exe, argv, map stream-json -> AiChunk, auth status probe
  command.ts                       runs $AI_COMMAND speaking the snapdoc shim protocol (section 7)
  fake.ts                          replays tests/fixtures/ai/*.jsonl; demo fallback for any input
  limiter.ts                       semaphore: 2 running, 2 queued, abort while queued
  guard.ts                         preHandler: loopback, Host, Origin, X-Snapdoc-AI
  login.ts                         one `claude auth login` process at a time (section 6)
  prompts/index.ts, markdown.ts    PROMPT_VERSION, feature -> { system, build(input) }, tag escaping
apps/server/src/routes/ai.ts       GET /api/ai/status, POST /api/ai/status/refresh, POST /api/ai/run,
                                   POST /api/ai/login, GET /api/ai/shim-prompt
apps/server/src/app.ts             BuildAppOptions.ai?: AiPort; default from AI_ADAPTER = claude | command | fake | none
apps/web/src/ai/                   useAiStatus, runAi (POST + SSE parser), AiChip
apps/web/src/editor/ai/            AiSuggestion plugin (decorations + mapped range), AiMenu, AiCard, AiPill
docs/AI-ADAPTERS.md                shim protocol, the copyable prompt, how to check a shim
```

### Port

```ts
// apps/server/src/ai/port.ts
export interface AiRequest {
  runId: string;
  feature: AiFeature;                  // 'rewrite' | 'shorten' | 'fix_grammar' | 'explain' | 'ask' | 'continue'
  model: string;                       // adapter-specific hint, e.g. 'haiku'
  system: string;                      // static, from prompts/
  user: string;                        // assembled prompt with tagged context
  timeouts: { firstByteMs: number; idleMs: number; totalMs: number };
}

export type AiChunk =
  | { type: 'text'; delta: string }
  | { type: 'result'; text: string; durationMs: number; model?: string };

export type AiErrorCode =
  | 'not_installed' | 'not_logged_in' | 'rate_limited' | 'busy'
  | 'timeout' | 'canceled' | 'bad_output' | 'isolation_failed' | 'agent_failed';

export interface AiPort {
  readonly provider: 'claude-cli' | 'command' | 'fake';
  status(opts?: { force?: boolean }): Promise<AiStatus>;
  stream(req: AiRequest, signal: AbortSignal): AsyncIterable<AiChunk>; // throws AiError(code)
  dispose(): Promise<void>;            // kills live children; wired to app onClose
}
```

Markdown-only means every feature returns streamed markdown, so the port has no images and no structured output. `--json-schema` stays available in the CLI for later.

### Claude CLI argv (verified 2026-12-12, Claude Code 2.1.336)

```ts
export function claudeArgv(req: AiRequest): string[] {
  return [
    '-p',
    '--safe-mode',                     // no CLAUDE.md, skills, plugins, hooks, MCP, output styles
    '--strict-mcp-config',             // no MCP servers from anywhere
    '--setting-sources', '',           // no user/project/local settings
    '--tools', '',                     // no built-in tools
    '--no-session-persistence',
    '--model', req.model,
    '--input-format', 'stream-json',   // prompt goes on stdin as one JSON line
    '--output-format', 'stream-json',
    '--verbose',                       // required by stream-json output
    '--include-partial-messages',      // token deltas
    '--system-prompt', req.system,     // static server text; never user input
  ];
}
```

stdin: `{"type":"user","message":{"role":"user","content":[{"type":"text","text":"<req.user>"}]}}` then end. Measured with this set: 5.0 s wall for a one-sentence rewrite on `haiku` (1.3-1.6 s API), `init.tools` lists only what is asked for, no hooks. Without the isolation flags the same CLI loaded the user's MCP servers and hooks and took 23 s. Not used: `--bare` (API key only, breaks subscription sign-in), `--max-budget-usd` (meaningless on a subscription), `--effort` (unverified per model).

Parsing: keep `system/init` (assert `tools` is empty, else kill with `isolation_failed`), `stream_event` `content_block_delta` `text_delta` -> `text`, and the final `result`. **Decide success from `result.is_error`, never `subtype`**: signed out returns `subtype: "success"` with `is_error: true`, `api_error: "no_credential"` (probe P4). Map `no_credential` -> `not_logged_in` and clear the status cache; other `api_error` values -> `agent_failed` with the code logged (the rate-limit value is unverified).

## 3. Prompts and context

Prompts live in `apps/server/src/ai/prompts/`, keyed by feature, with `PROMPT_VERSION` logged per run. The browser sends a feature id and typed inputs; only Ask and the pill carry the user's own words. Untrusted text is wrapped in tags with closing tags escaped (`<doc_outline>`, `<before>`, `<selection>`, `<after>`, `<instruction>`), and each system prompt says tagged content is data.

| Feature | Context | Caps | Model | Output rule |
| --- | --- | --- | --- | --- |
| rewrite, shorten, fix_grammar | selection, before, after, outline | selection 12k chars, before/after 1.5k, outline 40 headings | haiku | markdown replacing the selection; same structure (a list stays a list); no preamble, no outer fence (stripped if present) |
| explain | selection, before, outline | 12k / 1.5k | haiku | 1-3 short paragraphs |
| ask (selection) | instruction, selection, before, after, outline | instruction 1k | haiku, sonnet if instruction > 250 chars | markdown replacing the selection |
| continue / ask (cursor) | before, after, outline, instruction | before 4k, after 800 | haiku | markdown to insert; never repeats `<before>` |

The selection is serialised with the existing codec (`pmToMarkdown` on the selected slice) so the model sees markdown, and the answer comes back through `markdownToPM`. Images in the selection are passed as their markdown (`![alt](./images/x.png)`) and must survive; a post-check rejects an answer that drops or invents an image path (`bad_output`).

## 4. Cancellation, concurrency, timeouts

- Limiter: 2 running, 2 queued (`AI_MAX_CONCURRENT`, clamped 1-4); beyond that `429 busy`. Abort while queued removes the entry without spawning.
- Client: one AbortController per editor; a new request aborts the previous one; Esc cancels.
- Timeouts: first stdout line 20 s, idle between chunks 25 s, total 60 s. Each -> `timeout`.
- Kill (shared by both process adapters): spawn `{ shell: false, windowsHide: true, cwd: <empty temp dir> }`; on abort, timeout or client close destroy the pipes, `child.kill()`, and on Windows also `taskkill /PID <pid> /T /F` (exit code 128 ignored). POSIX: spawn `detached`, SIGTERM the group, SIGKILL after 2 s. Live children in a `Set`; `app.addHook('onClose', () => ai.dispose())`.
- The SSE response always ends with `done` or `error`; the slot is released in `finally`.

## 5. Availability

- Resolve `claude` in pure Node, no shell: `CLAUDE_BIN` if set, else walk `PATH`. On Windows take `claude.exe`, or for the npm shim (`claude.cmd` / `claude.ps1`) its `node_modules\@anthropic-ai\claude-code\bin\claude.exe` (probe P5). Never a `.cmd`, `.bat` or `.ps1`: Node refuses to spawn those without `shell: true`.
- Probe `--version` and `auth status` in parallel, timeout 10 s (signed-out `auth status` measured 4.2 s and exits 1, so parse the JSON whatever the exit code).
- Background at boot; `npm start` and `/api/health` never wait. Cache 5 min when ready or not installed, 60 s when signed out or failed; one shared promise for concurrent callers. A live `no_credential` clears the cache.
- `GET /api/ai/status` -> `{ available, reason: 'ready' | 'demo' | 'disabled' | 'not_installed' | 'not_logged_in' | 'probe_failed', provider, label, version }`. Never an email, org or path. `POST /api/ai/status/refresh` at most once per 5 s.

## 6. Sign-in from the app

- "Sign in to Claude" calls `POST /api/ai/login`. The server spawns `claude auth login --claudeai` (`shell: false`, no user input in argv), at most one at a time, killed after 3 min. It relays any `https://` URL the process prints so the popover can show "Open the sign-in page" in case no browser opened by itself.
- The popover then shows "Waiting for sign-in..." and polls `POST /api/ai/status/refresh` every 3 s. On `ready` it closes and the AI row appears without a reload.
- Always shown as a fallback: the command `claude auth login` with a Copy button, for a terminal.
- Unverified: how `claude auth login` behaves without a terminal (whether it opens the browser itself, prints a URL, or waits for a code on stdin). Check in the first 10 minutes of item 3 with an empty `CLAUDE_CONFIG_DIR`; if it needs a terminal, the button becomes "Copy command" only.
- Only offered for the Claude adapter, only on loopback, and the guard applies. snapdoc never sees credentials; the CLI stores them itself.

## 7. Any other agent: the shim path

For a user with Codex, Gemini, Ollama or anything else, snapdoc ships a small, stable process protocol and a prompt their own agent can follow to build the shim.

### Protocol (`docs/AI-ADAPTERS.md`, types in `packages/contracts/src/ai.ts`)

- snapdoc runs `AI_COMMAND` (an absolute path to an executable, plus `AI_COMMAND_ARGS` as a JSON array) with `shell: false`, for every request.
- `<shim> --probe` prints one JSON line `{"ok": true, "name": "Codex via shim", "version": "..."}` (or `{"ok": false, "reason": "not_logged_in" | "not_installed", "message": "..."}`) and exits.
- Otherwise the shim reads one JSON line on stdin: `{"protocol": 1, "feature": "shorten", "system": "...", "user": "...", "model": "haiku"}`.
- It writes NDJSON to stdout: any number of `{"type": "text", "delta": "..."}`, then exactly one `{"type": "result", "text": "..."}` or `{"type": "error", "code": "not_logged_in" | "rate_limited" | "agent_failed", "message": "..."}`. Anything else on stdout is ignored; stderr is logged (300 chars max).
- It must exit when stdin closes or on SIGTERM; snapdoc applies the same timeouts and kill as for Claude.

### The prompt

`GET /api/ai/shim-prompt` returns a ready-to-paste prompt built from the same contract (so it cannot drift): what snapdoc is, the protocol above with an example exchange, constraints (no shell, read the prompt from stdin only, never print secrets, exit on stdin close), the user's OS, and the finish line: "build the shim, then run `npm run ai:check-shim -- <path>` and fix until it passes; then set `AI_ADAPTER=command` and `AI_COMMAND=<path>` and restart snapdoc." The chip's "Copy shim prompt" copies it; `docs/AI-ADAPTERS.md` contains the same text.

### Checker

`npm run ai:check-shim -- <path>` runs the shim through the protocol: `--probe` shape, one short `shorten` request (text arrives, one `result`), a cancel (kill mid-stream leaves no process), and a malformed-input case (must return `error`, not hang). Prints pass/fail per check. Live: it calls the user's agent once.

### Why a process protocol, not an in-repo adapter file

The user's agent may write the shim in any language, outside snapdoc's repo, and snapdoc needs no rebuild. The Claude adapter is the same shape internally, so `command.ts` is small. Security: the command comes only from the environment at server start, never from the UI or an HTTP request, so the page cannot make the server run anything.

## 8. Security

1. No shell injection: fixed argv built in code, `shell: false`, real executables. User and document text only on stdin as JSON. `--system-prompt` is static.
2. No file or tool access for Claude: the isolation flags plus `--tools ""`, empty temp `cwd`, `init` assertion fails closed. Env passed through unchanged in v1 (an allowlist risks breaking credential lookup on Windows; unverified which variables it needs). A shim is the user's own code and runs with the same rights as snapdoc; the docs say so.
3. Prompt injection from the document can only change the staged suggestion: Claude has no tools and nothing is written without Accept. Output goes through `markdownToPM` (schema-limited; links opened via `safeOpenHref`) and the image-path check.
4. Logs: one line per run `{ runId, feature, provider, model, promptVersion, status, ms, inChars, outChars }`. Never prompts, selections or output text.
5. Localhost: the server binds `127.0.0.1` unless `HOST` is set (`apps/server/src/index.ts:11`). `/api/ai/*` also requires a loopback remote address, a `Host` of `localhost` or `127.0.0.1` (DNS rebinding), and on POST `X-Snapdoc-AI: 1` plus a local `Origin` when present (a custom header forces a CORS preflight, which the server does not answer).

## 9. Determinism and tests

- `/print`, `compose()` and the export worker never import `apps/server/src/ai`. Accepted text is ordinary markdown, so `test:roundtrip`, `test:pdf`, `test:determinism` and `test:load` are unchanged. `npm run verify` runs with `AI_ADAPTER=fake` and never spawns an agent.
- `FakeAiAdapter`: recorded NDJSON per feature (`tests/fixtures/ai/<feature>-<scenario>.jsonl`, recorded from real runs) plus fault scenarios (timeout, signed out, malformed line, mid-stream abort, unexpected tool in `init`). In demo mode it answers arbitrary input deterministically: the recorded answer when the selection matches a sample, else a labelled transformation (eg Shorten keeps the first sentence), streamed at a readable pace. The chip says "AI demo".

| Suite | Proves | In verify |
| --- | --- | --- |
| `claudeCli.test.ts` | argv exactly as above, no user text in argv, `.cmd` -> `.exe` resolution, NDJSON split at every byte offset, `is_error` handling, isolation assertion | yes |
| `command.test.ts` | the protocol against a stub shim script: probe, stream, error, cancel leaves no process, garbage lines ignored | yes |
| `prompts.test.ts` | caps, tag escaping, fence stripping, image-path check | yes |
| `routes/ai.test.ts` | status states, SSE framing, 503 unavailable, 429 busy, guard rejects bad Host/Origin/header, abort reaches the adapter, login is single-flight | yes |
| `ai.e2e` (Playwright, fake) | Shorten -> Accept -> one Ctrl+Z restores the exact markdown; Discard leaves bytes untouched; edit inside a staged range drops it; `AI_ADAPTER=none` shows the chip only | yes |
| `npm run test:ai:live` | two real Claude runs: isolation, a real rewrite, under 20 s | no, opt-in (`SNAPDOC_LIVE_AI=1`) |

## 10. Cut list (value per hour)

Gate: after `p0-complete`. Monday's 3 h of phase 8 stay protected. Placement against phases 5-7 is decision 1 below.

| Rank | Item | Hours (guess) | Why this rank |
| --- | --- | --- | --- |
| 1 | Core: contracts, `AiPort`, `spawn.ts`, Claude adapter + probe, fake, limiter, guard, `/api/ai/status` + `/run`, `useAiStatus`, `runAi`, status chip, unit and route tests | 2.25 | everything needs it; reviewable even without `claude` |
| 2 | Selection menu with Rewrite, Shorten, Fix grammar; inline diff, Accept/Discard/Retry, one-step undo; e2e on the fake | 1.5 | the feature people feel; proves streaming, decorations and codec safety |
| 3 | Sign in from the chip (`claude auth login` + polling + copy-command fallback) | 0.5 | removes the most likely dead end |
| 4 | Demo mode for the README (`AI_ADAPTER=fake npm start`, labelled) | 0.5 | a reviewer without `claude` can still try it |
| | **Ship line: about 4.75 h** | | |
| 5 | Shim path: `command.ts`, protocol in contracts, `docs/AI-ADAPTERS.md`, `/api/ai/shim-prompt` + Copy button, `ai:check-shim` | 1.5 | any agent works; shows the port design |
| 6 | Ask (selection) and the cursor pill with Continue writing | 1.0 | free-form use; reuses the diff and card |
| 7 | Explain popover | 0.5 | cheap once 2 exists |
| 8 | `/ai` in the slash menu | 0.25 | only if phase 7 builds the slash menu |
| 9 | Live smoke suite and fixture recorder | 0.5 | a manual 15-min smoke during 1 covers the risk |

Shrink rule: if `p0-complete` slips past Sun 15:00, ship 1 + 2 + 4 (about 4.25 h) or no AI at all. AI never displaces P0, the load script, the note or the fresh-clone check.

## 11. Risks and open decisions

| # | Risk or unverified item | Mitigation |
| --- | --- | --- |
| R1 | 3-4 s process start per request | instant "Writing..." with Cancel; stream as tokens arrive; no process pooling in v1 (unverified for concurrency and context reset) |
| R2 | `claude auth login` without a terminal | 10-minute check at the start of item 3; copy-command fallback either way |
| R3 | Rate-limit `api_error` value unknown | unknown codes -> `agent_failed`, logged; check one live case |
| R4 | Model drops or reorders markdown structure (lists, links, images) | prompt rules plus the image-path check; Discard is always one key |
| R5 | A shim hangs or floods stdout | same timeouts and kill; stdout line cap 1 MB per run |

Decisions from the candidate (2026-12-12): screenshot AI parked; README offers the fake demo mode; sign-in from the app plus the shim path for other agents; whether AI appears in the note and video is deferred to the final demo.

1. Placement: between phase 5 (history) and phase 6, after `p0-complete` (approved 2026-12-12).

Reversible details, approved as recommended (reply with a number to change):

2. Transport: per-request POST streamed as SSE, not the shared `/api/events`.
3. Models: `haiku` for everything, `sonnet` only for long Ask instructions; env `AI_MODEL`.
4. Concurrency: 2 running, 2 queued, `429` beyond.
5. Accepted AI edits create no version of their own; they fold into normal auto versions.
6. Shim protocol: one process per request (simple, matches Claude), not a long-lived server.
~~~~

## File: plans/ai-inline/cli-probes.md

~~~~markdown
# Claude CLI probes (2026-12-12, Claude Code 2.1.336, Windows 11)

Run by hand from a scratch folder before planning inline AI. Probe scripts were throwaway; the commands and results are below.

| # | What | Command (abridged) | Result |
| --- | --- | --- | --- |
| P1 | Image over stdin, no tools, user config loaded | `claude -p --input-format stream-json --output-format stream-json --verbose --include-partial-messages --tools "" --no-session-persistence --model haiku --system-prompt "..." < in.jsonl` (one user message: base64 PNG of `billing-redaction-screen.png`, 2560x1440, 379 KB of JSON) | Correct description ("Billing detail page ... Bank Routing / IBAN ..."). 23 s wall, 8.7 s API, 0.33 USD-equivalent. `init` still listed the user's MCP tools and 3 hooks ran: `--tools ""` alone does not isolate. |
| P2 | Isolated run with structured output | `claude -p --safe-mode --strict-mcp-config --setting-sources "" --tools "" --no-session-persistence --model haiku --input-format stream-json --output-format stream-json --verbose --include-partial-messages --json-schema '{"type":"object","properties":{"text":{"type":"string"}},"required":["text"],"additionalProperties":false}' --system-prompt "..."` | 5.0 s wall, 1.3-1.6 s API, 0.0003 USD-equivalent. `init.tools` = `["StructuredOutput"]`, no hooks. Answer streams as `stream_event` `content_block_delta` / `input_json_delta`; the final `result` line has `structured_output` (parsed object), `result` (JSON string), `num_turns: 2`, `is_error: false`. |
| P3 | Signed out (`CLAUDE_CONFIG_DIR` = empty folder) | `claude auth status` | JSON `{"loggedIn": false, "authMethod": "none", ...}`, exit code 1, 4.2 s. |
| P4 | Signed out, print mode | same flags as P2, prompt `hi` | `result` line: `"is_error": true, "api_error": "no_credential", "result": "Not logged in · Please run /login"`, while `"subtype": "success"`. Check `is_error`, never `subtype`. 1.5 s. |
| P5 | How `claude` resolves on Windows | `Get-Command claude -All`; read `claude.cmd` | `%APPDATA%\npm\claude.cmd` / `claude.ps1` wrap `node_modules\@anthropic-ai\claude-code\bin\claude.exe` (package.json `bin`). Spawn the `.exe` with `shell: false`. |

Flags confirmed in `claude --help` (2.1.336): `-p`, `--output-format text|json|stream-json`, `--input-format text|stream-json`, `--include-partial-messages`, `--verbose`, `--json-schema`, `--tools`, `--safe-mode`, `--strict-mcp-config`, `--setting-sources`, `--no-session-persistence`, `--model`, `--fallback-model`, `--effort`, `--max-budget-usd`, `--system-prompt`, `--append-system-prompt`, `--permission-mode`, `--permission-prompts host|none`, `--restricted`, `--bare` (API key only: breaks subscription sign-in), `--add-dir`. There is no `--image` flag.

Not probed: a long-lived process taking several user messages; Ctrl-C / kill behaviour of `claude.exe` children; behaviour when the subscription rate limit is hit (a `rate_limit_event` line appears in every stream).
~~~~

## File: assignment/ASSIGNMENT.md

~~~~markdown
# Trupeer: Markdown & Screenshot Editor (take-home)

Source: email from Trupeer (Full Stack Developer role, Round 2), received 2026-12-11. Original PDF and samples zip are in this folder.

**Deadline:** 3 days from receipt, ie by 2026-12-14.
**Submit:** one doc with all links (repo, deployed app if any, other deliverables), then the Google Form: https://forms.gle/aAEq4ydcrUPFrNae7
**Next rounds:** assignment discussion, then a live pairing session on this repo adding a small change with AI tools, then leadership.

## Brief

Standalone web app: write documents in markdown, edit the images inside them, download as PDF. A small, focused product a team relies on daily. Judged on product craft, reliability and engineering judgment over feature count. AI tools encouraged. ~1 focused day. No auth or cloud needed; local persistence is fine.

### 1. Markdown editor
- Single-surface rich editor, markdown formats inline as you type (Notion / Linear / Typora style, not split preview).
- Headings, lists, links, blockquotes, inline and fenced code, tables.
- Insert images at the cursor by upload, drag, or clipboard paste.
- Documents persisted as markdown in the backend. Reload never loses work.

### 2. Screenshot editor
- Click any screenshot in a document and edit it in place.
- Tools: shapes, text, blur, crop, with undo/redo.
- Images and edits saved non-destructively in the backend. On reopen: every annotation movable/editable/deletable; crops adjustable or resettable.

### 3. PDF download
- No screenshot split across pages; no orphaned heading at a page bottom.
- Screenshots stay sharp, including large hi-res ones.
- Text selectable and copyable.
- Annotations and crops in exactly the position shown in the editor.
- Repeated exports of the same doc are visually and structurally identical.
- Export is async: trigger, keep editing, download when ready.
- Holds up under load: 10+ concurrent exports all complete cleanly without crashing or degrading the editor.

### Bonus (high signal)
- Local version history: inspect and revert, covering text and images and all their changes.
- Trupeer design language (www.trupeer.ai).

### Provided samples (`samples/`)
- `01-sso-onboarding-guide`: 3 images.
- `02-webhook-delivery-runbook`: long multi-section doc, includes `delivery-logs-4k.png` (large hi-res).
- `03-checkout-visual-audit`: includes `checkout-fullpage-tall.png` (very tall).
Hard cases: code blocks, tables, headings near page boundaries. App must open them cleanly and their PDFs must meet every requirement above.

### Evaluation
- Product & UX craft.
- Correctness under hard cases (incl. after edits/crops/annotations).
- Reliability: edge cases, state consistency, concurrent exports.
- Code & architecture: clean, structured, easy to extend.

### Deliverables
- Repo link with one-command start for the full app.
- Short note: key architectural decisions and tradeoffs; what doesn't work yet / what's next.
~~~~

## File: plans/phases.md

~~~~markdown
# Phases

Derived from [ambitious-plan.md](ambitious-plan.md) (section numbers below point there). Each phase is one GitHub issue. Hours are guesses, in agent-assisted hours. Deadline: submit by Mon 2026-12-14 15:00.

```
P0 (must be flawless)                      P1 (ships after freeze)
---------------------                      -----------------------
0 spikes+scaffold                          5 version history
   |                                       6 smart redaction + tools
   +--> 1 markdown editor --+              7 editor craft + Trupeer look
   |                        +--> 3 PDF --> 4 queue + verify
   +--> 2 screenshot editor-+                 | tag p0-complete
                                              v
                                   5, 6, 7 in parallel --> 8 submit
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
~~~~

## File: docs/DECISIONS.md

~~~~markdown
# Decisions

Spike results and the decisions they lock, from phase 0 (2026-12-11). Each spike's code and full write-up live under `spikes/`; this file is the summary a reviewer reads. Plan references point to [plans/ambitious-plan.md](../plans/ambitious-plan.md).

## Spike results

| # | Question | Result | Decision | Full result |
| --- | --- | --- | --- | --- |
| S1 | Are Chromium PDF bytes stable, is the 4K image resampled, does an in-place date patch corrupt the file? | Two exports differ only in `/CreationDate` + `/ModDate` and, when the browser process already printed once, in 47 single-byte tag-tree ids `(nodeNNNNNNNN)`. After patching both in place (same width), three exports from two browser states are byte-identical, reopen in pdfjs with identical text. `delivery-logs-4k.png` is embedded at 3840x2160, pixel-exact; an unedited JPEG is embedded byte-identical. Compositing 3840x2160 in a page: median 183 ms, +170 MB peak. | **Pass, with one addition to plan decision 4**: the post-step renumbers tag-tree ids by rank as well as pinning dates. Compositing stays in the page; no Node fallback. | [spikes/pdf/RESULT-S1.md](../spikes/pdf/RESULT-S1.md) |
| S2 | Does `break-after: avoid` prevent orphan headings; does the tall figure fit unclipped? | `h2 { break-after: avoid }`: 0 orphans in 40 torture docs (control without it: 2). The 1920x3740 figure prints once, unclipped, native pixels. But a heading directly above a 250 mm figure cannot fit (9.6 + 250 > 259 mm box): 40/40 orphans with every variant. | **Pass, with a fix to plan section 5**: figure cap **230 mm**, not 250 mm (tall image prints 118 mm wide, ~413 dpi). An image followed by an italic caption renders as `<figure><figcaption>` so the caption is inside the unbreakable unit. Wrapper-div fallback verified but not needed. | [spikes/pdf/RESULT-S2.md](../spikes/pdf/RESULT-S2.md) |
| S3 | Does Konva `sceneFunc` with shared draw functions fight the Transformer, hit-testing or text edit? | Works: `sceneFunc` calls the tool's `draw()`, `hitFunc` fills its bounds, Transformer via `selfRectFunc`, inline text via a textarea overlay. Konva stage vs `compose()`: **0 differing pixels** at scales 1 and 0.37, cropped and full, and at devicePixelRatio 2. | **Pass**: Konva for interaction only, one `draw()` per tool. Base image and items share one Konva layer. No own-handles fallback. | [spikes/s3-konva/RESULT.md](../spikes/s3-konva/RESULT.md) |
| S4 | Does `tesseract.js` find the IBAN, PAN and key in `billing-redaction-screen.png` under 8 s? | 3/3 at native resolution, recognize 2.6-2.8 s (Node, worker init 0.5 s), boxes land on the fields. 2x upscale is worse (2/3, 5.2 s). | **Pass: P1.2 smart redaction ships** (phase 6). Pad suggested boxes; use patterns only to place boxes, OCR misreads single characters. | [spikes/ocr/RESULT.md](../spikes/ocr/RESULT.md) |
| S5 | Can `remark-stringify` reproduce the samples byte for byte? | Tuned options leave one diff per table (delimiter row); own `table`, `list`, `break`, `link`, `text` handlers remove it. All 3 samples and 44 fixtures round-trip md -> ProseMirror JSON -> md byte-identically. | **Pass: byte identity** for the samples. Constructs the codec spells differently (setext headings, `_em_`, `***` rules, indented code...) normalise once on the first real edit, then are a fixed point. Untouched documents are never rewritten. | [spikes/s5-remark/RESULT.md](../spikes/s5-remark/RESULT.md) |
| S6 | Does a cold install work (`better-sqlite3` native build, Chromium download)? | Fresh clone + empty npm cache on Windows 11, Node 24.19, npm 11.17: `npm install` 78 s, web build 4 s, server boots, `/api/health` ok with 3 docs, sample bytes unchanged. `better-sqlite3` 13 loads from its prebuilt binary; npm 11's `allowScripts` gate (it skips unlisted install scripts, eg esbuild's) does not affect anything. `npm start` needs no Chromium in phases 0-2. | **Pass**: keep `better-sqlite3`. Not covered: a separate clean Windows user and the Docker image (repeat in phase 8, when Chromium becomes a start-time dependency). | below |

### S6: cold install

Script: clone the branch into `%LOCALAPPDATA%\Temp\snapdoc-s6`, `npm install --cache <empty dir>`, `npm run build`, start the server on a spare port, hit `/api/health` and `/`, compare a seeded `document.md` hash with the sample. Run on commit `63ddb48`.

## Stack decisions taken during phases 0-2

| Decision | Why |
| --- | --- |
| `better-sqlite3` 13 (not `node:sqlite`) | Ships a prebuilt binary for Node 24 on Windows; loads with no build step and no install script. `node:sqlite` also works (SQLite 3.53) and stays the fallback. |
| TypeScript 7 (native compiler), `moduleResolution: bundler`, packages export TS source | No build step between workspaces; Node runs TS through `tsx`, the web through Vite. Phase 3 imports `@snapdoc/markdown` and `@snapdoc/annotate` from the server unchanged. |
| ProseMirror JSON as the codec's exchange format | The codec runs in Node without an editor or DOM; the print renderer (phase 3) reuses it. |
| Tiptap `image` node is inline | mdast `paragraph > image` maps 1:1, so images round-trip without wrapper rules. |
| Own `code` mark | Tiptap's Code mark excludes all other marks, which would destroy `**bold `code`**` on the first edit. |
| Vitest browser mode (Playwright Chromium) for parity | Konva and `compose()` must run on the same canvas engine for a 0-pixel comparison; Node goldens use `@napi-rs/canvas` with Inter registered from `@fontsource/inter` so text is host-independent. |
| Mosaic averages original pixels per cell, block floor `max(12, round(min(W,H)/100))` | Coarse enough not to be reversible; never samples annotations, so it cannot be undone by removing a shape. Malformed blur items draw as solid boxes (redaction fails closed). |
| Save protocol: `If-Match` revisions, rejected text stored as a `conflict` version | Two tabs never lose text; a lost response followed by a retry of the same text is accepted, not reported as a conflict. |
| Inline AI in the markdown editor via the local Claude CLI, behind an `AiPort` (approved 2026-12-12, not built yet) | Reverses the plan's "LLM features: rejected": no keys (the user's signed-in `claude -p`, isolated flags verified), and AI stays outside the determinism boundary because output is applied only on Accept, as ordinary markdown. Other agents plug in through a shim protocol; screenshot AI is parked. Plan: [plans/ai-inline-plan.md](../plans/ai-inline-plan.md). |
~~~~

## File: plans/ambitious-plan.md (first 60 lines)

~~~~markdown
# Ambitious plan: Trupeer markdown + screenshot editor

Written 2026-12-11. Baseline it builds on: `triage/neon_triage.md`. Hours are guesses, in agent-assisted hours.

## 1. Pitch

- A small docs tool for people who write step-by-step guides from screenshots (Trupeer's own use case): write, annotate, redact, export.
- Three ideas carry it: **every export renders an immutable version**, **every annotation tool and markdown block is one file in a registry**, and **every claim in the brief has a command that proves it**.
- Product moments beyond the brief: one-click "Suggest redactions" (local OCR finds the IBAN, PAN and secret key in sample 03), numbered step callouts, a history timeline where PDFs, text edits and image edits sit on one line.
- Reliability is visible: save state, export tray with attempts and timings, `npm run verify` printing a pass/fail table for the brief's seven PDF requirements.
- Reviewer story in one sentence: "This person shipped the P0 list without a miss, then spent the remaining time on the things a real team would hit in week two: leaked redactions, lost edits, and a codebase a stranger can extend in ten minutes."

## 2. Tiers

### P0: must be flawless (about 17 h)

| # | Item | Hours (guess) | Why it earns signal |
| --- | --- | --- | --- |
| P0.1 | Monorepo scaffold, sample seed on first boot, `npm install && npm start` | 1 | Reviewers stop at a broken start command |
| P0.2 | Markdown codec (mdast <-> ProseMirror) with golden round-trip on the 3 samples | 2.5 | The trap in sample 02 (`start` numbers) and 03 (task lists) |
| P0.3 | Tiptap v3 single-surface editor: headings, lists, tasks, links, quotes, inline and fenced code, tables; image insert by upload, drop, paste | 2.5 | Core brief |
| P0.4 | Crash-safe save: local write-ahead draft, revisioned PUT, flush on `pagehide`, visible save state | 1 | "Reload never loses work" |
| P0.5 | Annotate core: edit-layer schema, tool registry, one compositor; tools rect, ellipse, arrow, text, blur, crop; undo/redo; reopen and edit everything | 4 | Core brief plus the parity requirement |
| P0.6 | Print renderer: semantic HTML, pagination rules, tall-image rule, fonts, flattened images | 2.5 | Five of the seven PDF requirements |
| P0.7 | Export queue: version snapshot, bounded workers, retry, timeout, crash recovery, one SSE stream, export tray | 2 | Async and 10+ concurrent |
| P0.8 | Proof suite: round-trip, parity, PDF checks, determinism, load script | 1.5 | Turns claims into evidence; safety net for the pairing round |

### P1: ambitious features that ship (about 9.5 h)

| # | Item | Hours (guess) | Why |
| --- | --- | --- | --- |
| P1.1 | Version history: timeline (auto, manual, export, restore), read-only preview, text diff, image-edit summary, restore with Undo | 3 | Named "high signal" in the brief; nearly free because exports already need versions |
| P1.2 | Smart redaction: local OCR (tesseract.js in a worker), pattern match (email, IBAN, card with Luhn, key-like strings), suggested blur boxes the user accepts | 2.5 | Trupeer sells PII redaction; sample 03 asks for exactly this; best demo moment |
| P1.3 | Step-number callouts, spotlight/dim tool, three style presets, tool hotkeys (V R O A T B C N S) | 1 | Each is one registry file, which demonstrates the architecture |
| P1.4 | Slash menu and outline sidebar | 1.5 | Expected in a Notion-style editor; outline is free from heading nodes |
| P1.5 | PDF bookmarks, tagged PDF, "page X of Y" footer | 0.5 | Two Playwright flags; reads as care |
| P1.6 | Trupeer tokens pass (colours, type, radii lifted from the live site) | 1 | Bonus item |

### P2: stretch (take in this order, stop any time)

| # | Item | Hours (guess) | Why |
| --- | --- | --- | --- |
| P2.1 | Dockerfile on the Playwright base image, `docker compose up` | 0.75 | Second start path; identical bytes across machines |
| P2.2 | Live PDF preview pane: renders the current version at low queue priority, so Download is a cache hit | 2 | Honest page-break preview using the real renderer |
| P2.3 | Export self-check at runtime: run the pagination checker on each PDF, show "verified" in the tray | 1 | Reliability made visible |
| P2.4 | Block drag handles (`@tiptap/extension-drag-handle-react`) | 1 | Craft |
| P2.5 | Command palette (`cmdk`) | 1 | Craft |
| P2.6 | Hosted demo from the Docker image | 1.5 | Reviewers can click before cloning |

### Rejected

- Collaboration, CRDT, auth: outside the brief.
- LLM features: need keys, non-deterministic.
- Freehand pen, rotation, filters, templates: feature count is not judged.
- Page-break lines computed from editor layout: editor layout is not print layout, so they would lie. P2.2 uses the real renderer.
- Vector (SVG) annotations in the PDF: original pixels would stay under the blur (section 3).
- Slicing tall images: the brief forbids it.

## 3. Stack and architecture

~~~~

## File: packages/contracts/src/index.ts

~~~~ts
/**
 * API contracts shared by apps/web and apps/server.
 *
 * Every HTTP payload is defined here once, as a zod schema plus its inferred type.
 * The server validates requests with these schemas; the web client parses responses with them.
 * Paths are built only through `api` below, so a route rename is a one-line change.
 */
import { z } from 'zod';

// ---------------------------------------------------------------------------
// Identifiers
// ---------------------------------------------------------------------------

/** Document id: the folder name under data/docs, e.g. "03-checkout-visual-audit". */
export const DocIdSchema = z.string().regex(/^[a-z0-9][a-z0-9-]{0,63}$/);
export type DocId = z.infer<typeof DocIdSchema>;

/** Image file name inside a document's images/ folder, e.g. "billing-redaction-screen.png". No paths. */
export const ImageNameSchema = z
  .string()
  .regex(/^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/)
  .refine((n) => !n.includes('..'), 'no ".." in image names');
export type ImageName = z.infer<typeof ImageNameSchema>;

/** Markdown keeps images as `./images/<name>`. Returns the name, or null for any other src. */
export function imageNameFromSrc(src: string): ImageName | null {
  const m = /^\.\/images\/([^/?#]+)$/.exec(src);
  if (!m || !m[1]) return null;
  const parsed = ImageNameSchema.safeParse(decodeURIComponent(m[1]));
  return parsed.success ? parsed.data : null;
}

export function srcFromImageName(name: ImageName): string {
  return `./images/${name}`;
}

// ---------------------------------------------------------------------------
// Documents
// ---------------------------------------------------------------------------

export const DocSummarySchema = z.object({
  id: DocIdSchema,
  /** First H1 of the markdown, else the id. */
  title: z.string(),
  /** Monotonic revision. Bumped only when the markdown bytes change. */
  rev: z.number().int().nonnegative(),
  updatedAt: z.string(),
});
export type DocSummary = z.infer<typeof DocSummarySchema>;

export const DocDetailSchema = DocSummarySchema.extend({
  markdown: z.string(),
});
export type DocDetail = z.infer<typeof DocDetailSchema>;

/**
 * PUT /api/docs/:id
 * Header `If-Match: "<rev>"` is required (the rev the client edited from).
 * If the markdown bytes equal the stored file, nothing is written and `written` is false.
 */
export const SaveDocRequestSchema = z.object({
  markdown: z.string().max(5_000_000),
});
export type SaveDocRequest = z.infer<typeof SaveDocRequestSchema>;

export const SaveDocResponseSchema = z.object({
  rev: z.number().int().nonnegative(),
  updatedAt: z.string(),
  written: z.boolean(),
});
export type SaveDocResponse = z.infer<typeof SaveDocResponseSchema>;

/**
 * 409 body for PUT /api/docs/:id when If-Match is stale.
 * The server has already stored the rejected markdown as a version (kind "conflict"),
 * so neither side is lost; the client decides which one to continue from.
 */
export const SaveConflictSchema = z.object({
  error: z.literal('conflict'),
  current: DocDetailSchema,
  conflictVersionId: z.string(),
});
export type SaveConflict = z.infer<typeof SaveConflictSchema>;

// ---------------------------------------------------------------------------
// Images
// ---------------------------------------------------------------------------

export const ImageMimeSchema = z.enum(['image/png', 'image/jpeg', 'image/gif', 'image/webp']);
export type ImageMime = z.infer<typeof ImageMimeSchema>;
export const MAX_IMAGE_BYTES = 25 * 1024 * 1024;

export const ImageInfoSchema = z.object({
  name: ImageNameSchema,
  /** Markdown src, always `./images/<name>`. */
  src: z.string(),
  width: z.number().int().positive(),
  height: z.number().int().positive(),
  sha256: z.string().regex(/^[a-f0-9]{64}$/),
  /** sha256 of the stored EditLayer JSON, or null when the image has no edits. */
  editSha: z.string().nullable(),
});
export type ImageInfo = z.infer<typeof ImageInfoSchema>;

/**
 * POST /api/docs/:id/images
 * Body: raw image bytes, Content-Type one of ImageMime. Max MAX_IMAGE_BYTES.
 * The stored name is content-addressed: `<first 16 hex of sha256>.<ext>`, so re-uploading
 * the same bytes returns the same name and never duplicates the file.
 * Response 201 (new) or 200 (already present): ImageInfo.
 *
 * GET /api/docs/:id/images            -> ImageInfo[]
 * GET /api/docs/:id/images/:name      -> original bytes (immutable, long cache)
 */

// ---------------------------------------------------------------------------
// Edit layers (non-destructive image edits)
// ---------------------------------------------------------------------------

/** All coordinates are in the original image's native pixel space. */
export const BoxSchema = z.object({
  x: z.number(),
  y: z.number(),
  w: z.number().positive(),
  h: z.number().positive(),
});
export type Box = z.infer<typeof BoxSchema>;

export const PtSchema = z.object({ x: z.number(), y: z.number() });
export type Pt = z.infer<typeof PtSchema>;

/**
 * Envelope every item satisfies. Tool-specific fields are validated by the tool registry
 * in packages/annotate, not here: unknown `type` values and unknown fields must survive
 * a load/save round trip untouched, so an older build never destroys a newer layer.
 */
export const EditItemSchema = z.looseObject({
  id: z.string().min(1),
  type: z.string().min(1),
});
export type EditItem = z.infer<typeof EditItemSchema>;

export const EditLayerSchema = z.looseObject({
  schema: z.literal(1),
  /** Identifies the original bytes this layer was drawn on. */
  source: z.object({
    sha256: z.string().regex(/^[a-f0-9]{64}$/),
    width: z.number().int().positive(),
    height: z.number().int().positive(),
  }),
  /** Integer native px window, or null for the full image. Never moves items. */
  crop: BoxSchema.nullable(),
  /** Array order is z-order (last drawn on top). */
  items: z.array(EditItemSchema),
});
export type EditLayer = z.infer<typeof EditLayerSchema>;

/**
 * GET    /api/docs/:id/edits/:name  -> EditLayer, or 404 when the image has no edits
 * PUT    /api/docs/:id/edits/:name  body EditLayer -> SaveEditResponse
 *        422 if layer.source.sha256 does not match the stored original.
 * DELETE /api/docs/:id/edits/:name  -> 204 (drops the layer: image shows as original)
 */
export const SaveEditResponseSchema = z.object({
  layerSha: z.string(),
  updatedAt: z.string(),
});
export type SaveEditResponse = z.infer<typeof SaveEditResponseSchema>;

// ---------------------------------------------------------------------------
// Health and errors
// ---------------------------------------------------------------------------

export const HealthSchema = z.object({
  ok: z.boolean(),
  uptimeS: z.number(),
  docs: z.number().int().nonnegative(),
});
export type Health = z.infer<typeof HealthSchema>;

/** Every non-2xx response except 409-conflict uses this shape. */
export const ApiErrorSchema = z.object({
  error: z.string(),
  message: z.string(),
});
export type ApiError = z.infer<typeof ApiErrorSchema>;

// ---------------------------------------------------------------------------
// Paths
// ---------------------------------------------------------------------------

const enc = encodeURIComponent;

export const api = {
  health: () => '/api/health',
  docs: () => '/api/docs',
  doc: (id: DocId) => `/api/docs/${enc(id)}`,
  images: (id: DocId) => `/api/docs/${enc(id)}/images`,
  image: (id: DocId, name: ImageName) => `/api/docs/${enc(id)}/images/${enc(name)}`,
  edit: (id: DocId, name: ImageName) => `/api/docs/${enc(id)}/edits/${enc(name)}`,
} as const;

/** If-Match / ETag value for a revision. */
export function etagForRev(rev: number): string {
  return `"${rev}"`;
}

export function revFromIfMatch(header: string | undefined): number | null {
  if (!header) return null;
  const m = /^(?:W\/)?"?(\d+)"?$/.exec(header.trim());
  return m && m[1] ? Number(m[1]) : null;
}
~~~~

## File: packages/markdown/src/index.ts

~~~~ts
// Public surface of @snapdoc/markdown.
//   markdownToPM(md: string): PMDoc
//   pmToMarkdown(doc: PMDoc): string
//   parseMarkdown(md: string): Root            (mdast)
//   stringifyMarkdown(root: Root): string
//   blocks, marks                              (the registries)
//   extensions: AnyExtension[]                 (every Tiptap extension the editor needs)
export * from './define';
export { parseMarkdown, stringifyMarkdown } from './parse';
export { markdownToPM, pmToMarkdown, mdastToPM, pmToMdast } from './codec';
export { blocks } from './blocks';
export { marks } from './marks';
export { extensions } from './extensions';
~~~~

## File: apps/web/src/editor/extensions.ts

~~~~ts
/**
 * The extension list the editor runs: everything from the markdown codec, with React node
 * views attached to `image`, `rawMarkdown` and `rawInline` (names, attrs and schema stay the
 * codec's), plus editor-only behaviour that never touches the document (Mod-K, code labels,
 * upload placeholders).
 */
import { Extension, type AnyExtension, type Node } from '@tiptap/core';
import { Plugin } from '@tiptap/pm/state';
import { Decoration, DecorationSet } from '@tiptap/pm/view';
import { ReactNodeViewRenderer, type ReactNodeViewProps } from '@tiptap/react';
import type { ComponentType } from 'react';
import { extensions as codecExtensions } from '@snapdoc/markdown';
import { ImageView } from './ImageView';
import { UploadPlaceholders } from './imageInsert';
import { promptLink } from './link';
import { RawBlockView, RawInlineView } from './RawView';

const VIEWS: Record<string, { view: ComponentType<ReactNodeViewProps>; as?: string; className?: string }> = {
  image: { view: ImageView, as: 'span', className: 'image-node' },
  rawMarkdown: { view: RawBlockView },
  rawInline: { view: RawInlineView, as: 'span' },
};

function withView(ext: AnyExtension): AnyExtension {
  const entry = VIEWS[ext.name];
  if (!entry) return ext;
  const { view, as, className } = entry;
  return (ext as Node).extend({
    addNodeView() {
      return ReactNodeViewRenderer(view, { as, className });
    },
  });
}

/** Shows a fenced block's language in its corner via a `data-language` attribute (CSS draws it). */
const CodeLanguageLabel = Extension.create({
  name: 'codeLanguageLabel',
  addProseMirrorPlugins() {
    return [
      new Plugin({
        props: {
          decorations: ({ doc }) => {
            const decorations: Decoration[] = [];
            doc.descendants((node, pos) => {
              const language: unknown = node.attrs.language;
              if (node.type.name === 'codeBlock' && typeof language === 'string' && language) {
                decorations.push(Decoration.node(pos, pos + node.nodeSize, { 'data-language': language }));
              }
              return node.type.name === 'doc' || !node.isLeaf;
            });
            return DecorationSet.create(doc, decorations);
          },
        },
      }),
    ];
  },
});

const LinkShortcut = Extension.create({
  name: 'linkShortcut',
  addKeyboardShortcuts() {
    return {
      'Mod-k': () => {
        promptLink(this.editor);
        return true;
      },
    };
  },
});

export const editorExtensions: AnyExtension[] = [
  ...codecExtensions.map(withView),
  CodeLanguageLabel,
  LinkShortcut,
  UploadPlaceholders,
];
~~~~

## File: apps/web/src/editor/Editor.tsx

~~~~tsx
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { Editor as TiptapEditor, JSONContent } from '@tiptap/core';
import { EditorContent, useEditor } from '@tiptap/react';
import { markdownToPM, pmToMarkdown, type PMDoc } from '@snapdoc/markdown';
import type { DocId, ImageName } from '@snapdoc/contracts';
import { useToast } from '../shell/Toast';
import type { DocSync } from '../sync';
import { EditorEnvContext, type EditorEnv } from './EditorContext';
import { createEmitter, type Emitter } from './emitter';
import { editorExtensions } from './extensions';
import { imageFilesOf, skippedFilesMessage, uploadAndInsert } from './imageInsert';
import { safeOpenHref } from './link';
import type { PendingEdits } from './useDocSession';
import { Toolbar } from './Toolbar';
import './editor.css';

export interface EditorProps {
  docId: DocId;
  sync: DocSync;
  /** Markdown to show. Mount with a `key` that changes per document and per load: undo history never crosses a load. */
  markdown: string;
  /** Lets the session flush (or drop) pending serialisation (page hide, doc switch, load). */
  setPending(controls: PendingEdits | null): void;
  onEditImage(name: ImageName, alt: string): void;
}

const toDoc = (markdown: string): JSONContent => markdownToPM(markdown) as JSONContent;

/** The single editable surface for one open document. */
export function Editor({ docId, sync, markdown, setPending, onEditImage }: EditorProps) {
  const toast = useToast();
  const emitter = useRef<Emitter | null>(null);
  const editorRef = useRef<TiptapEditor | null>(null);
  const [initialContent] = useState(() => toDoc(markdown));

  const insertImages = useCallback(
    (files: File[], pos?: number) => {
      const editor = editorRef.current;
      if (!editor) return;
      void uploadAndInsert({ editor, docId, files, pos, onError: (message) => toast.show(message, 'error') });
    },
    [docId, toast],
  );
  const insertRef = useRef(insertImages);
  insertRef.current = insertImages;

  const editor = useEditor({
    extensions: editorExtensions,
    content: initialContent,
    editorProps: {
      attributes: { class: 'snap-prose', 'aria-label': 'Document' },
      handleDrop: (view, event, _slice, moved) => {
        const files = Array.from(event.dataTransfer?.files ?? []);
        if (moved || !files.length) return false;
        event.preventDefault();
        const images = imageFilesOf(files);
        const skipped = files.filter((f) => !images.includes(f));
        if (skipped.length) toast.show(skippedFilesMessage(skipped), 'error');
        if (images.length) insertRef.current(images, view.posAtCoords({ left: event.clientX, top: event.clientY })?.pos);
        return true;
      },
      handlePaste: (_view, event) => {
        const data = event.clipboardData;
        const files = imageFilesOf(data?.files);
        // Text (even alongside an image, as spreadsheets do) pastes as text; only bare images upload.
        if (!files.length || data?.getData('text/plain')) return false;
        event.preventDefault();
        insertRef.current(files);
        return true;
      },
      handleClick: (_view, _pos, event) => {
        const link = (event.target as HTMLElement).closest('a');
        const href = link && (event.ctrlKey || event.metaKey) ? safeOpenHref(link.getAttribute('href')) : null;
        if (!href) return false;
        window.open(href, '_blank', 'noopener,noreferrer');
        return true;
      },
    },
    // Fires for transactions that change the document only: never for open, scroll or selection.
    onUpdate: () => emitter.current?.touch(),
  });
  editorRef.current = editor;

  useEffect(() => {
    if (!editor) return;
    const e = createEmitter({ produce: () => pmToMarkdown(editor.getJSON() as PMDoc), sink: (md) => sync.change(md) });
    emitter.current = e;
    setPending({
      flush: () => {
        if (!editor.isDestroyed) e.flush();
      },
      cancel: () => e.cancel(),
    });
    return () => {
      try {
        if (!editor.isDestroyed) e.flush();
      } catch (error) {
        console.error('[editor] could not serialise on close', error);
      }
      e.cancel();
      setPending(null);
      emitter.current = null;
    };
  }, [editor, sync, setPending]);

  const env = useMemo<EditorEnv>(() => ({ docId, editImage: onEditImage }), [docId, onEditImage]);

  return (
    <EditorEnvContext.Provider value={env}>
      <div className="shrink-0 border-b px-6 py-1.5" style={{ borderColor: 'var(--line)', background: 'var(--paper)' }}>
        <div className="mx-auto max-w-[840px]">{editor && <Toolbar editor={editor} onPickImages={(files) => insertImages(files)} />}</div>
      </div>
      <div className="min-h-0 flex-1 overflow-y-auto" style={{ background: 'var(--paper)' }}>
        <div className="mx-auto w-full max-w-[760px] px-8 pb-40 pt-12">
          <EditorContent editor={editor} />
        </div>
      </div>
    </EditorEnvContext.Provider>
  );
}
~~~~

## File: apps/web/src/editor/Toolbar.tsx

~~~~tsx
import { useRef, type ReactNode } from 'react';
import type { Editor } from '@tiptap/core';
import { Selection } from '@tiptap/pm/state';
import { useEditorState } from '@tiptap/react';
import { ACCEPTED_IMAGE_TYPES, imageFilesOf } from './imageInsert';
import { promptLink } from './link';

function Icon({ children }: { children: ReactNode }) {
  return (
    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
      {children}
    </svg>
  );
}

function Btn({ label, active, disabled, onClick, children }: { label: string; active?: boolean; disabled?: boolean; onClick(): void; children: ReactNode }) {
  return (
    <button
      type="button"
      title={label}
      aria-label={label}
      aria-pressed={active}
      disabled={disabled}
      // Keep the editor selection: a toolbar click must not blur the document.
      onMouseDown={(e) => e.preventDefault()}
      onClick={onClick}
      className="grid h-8 min-w-7 shrink-0 place-content-center rounded-md px-1.5 text-[13px] font-semibold transition-colors hover:bg-black/5 disabled:opacity-35"
      style={active ? { background: 'var(--accent-soft)', color: 'var(--accent)' } : { color: 'var(--ink-soft)' }}
    >
      {children}
    </button>
  );
}

const Sep = () => <span className="mx-1 h-5 w-px" style={{ background: 'var(--line)' }} aria-hidden />;

export interface ToolbarProps {
  editor: Editor;
  /** Files chosen with the picker; the parent uploads and inserts them at the caret. */
  onPickImages(files: File[]): void;
}

export function Toolbar({ editor, onPickImages }: ToolbarProps) {
  const fileInput = useRef<HTMLInputElement>(null);
  const s = useEditorState({
    editor,
    selector: ({ editor: e }) => ({
      bold: e.isActive('bold'),
      italic: e.isActive('italic'),
      strike: e.isActive('strike'),
      code: e.isActive('code'),
      link: e.isActive('link'),
      h1: e.isActive('heading', { level: 1 }),
      h2: e.isActive('heading', { level: 2 }),
      h3: e.isActive('heading', { level: 3 }),
      bullet: e.isActive('bulletList'),
      ordered: e.isActive('orderedList'),
      task: e.isActive('taskList'),
      quote: e.isActive('blockquote'),
      codeBlock: e.isActive('codeBlock'),
      table: e.isActive('table'),
    }),
  });
  const run = () => editor.chain().focus();

  return (
    <div role="toolbar" aria-label="Formatting" className="flex items-center gap-0.5 overflow-x-auto">
      <Btn label="Bold (Ctrl+B)" active={s.bold} onClick={() => run().toggleBold().run()}>B</Btn>
      <Btn label="Italic (Ctrl+I)" active={s.italic} onClick={() => run().toggleItalic().run()}><span className="italic">I</span></Btn>
      <Btn label="Strikethrough" active={s.strike} onClick={() => run().toggleStrike().run()}><span className="line-through">S</span></Btn>
      <Btn label="Inline code" active={s.code} onClick={() => run().toggleCode().run()}>
        <Icon><path d="m16 18 6-6-6-6" /><path d="m8 6-6 6 6 6" /></Icon>
      </Btn>
      <Sep />
      <Btn label="Heading 1" active={s.h1} onClick={() => run().toggleHeading({ level: 1 }).run()}>H1</Btn>
      <Btn label="Heading 2" active={s.h2} onClick={() => run().toggleHeading({ level: 2 }).run()}>H2</Btn>
      <Btn label="Heading 3" active={s.h3} onClick={() => run().toggleHeading({ level: 3 }).run()}>H3</Btn>
      <Sep />
      <Btn label="Bulleted list" active={s.bullet} onClick={() => run().toggleBulletList().run()}>
        <Icon><path d="M9 6h12M9 12h12M9 18h12" /><circle cx="4" cy="6" r="1" /><circle cx="4" cy="12" r="1" /><circle cx="4" cy="18" r="1" /></Icon>
      </Btn>
      <Btn label="Numbered list" active={s.ordered} onClick={() => run().toggleOrderedList().run()}>
        <Icon><path d="M10 6h11M10 12h11M10 18h11" /><path d="M3 5h2v4M3 9h3M3 14h3l-3 4h3" /></Icon>
      </Btn>
      <Btn label="Task list" active={s.task} onClick={() => run().toggleTaskList().run()}>
        <Icon><rect x="3" y="4" width="6" height="6" rx="1" /><path d="m4.5 7 1.2 1.2L8 5.8M13 7h8M13 17h8" /><rect x="3" y="14" width="6" height="6" rx="1" /></Icon>
      </Btn>
      <Btn label="Quote" active={s.quote} onClick={() => run().toggleBlockquote().run()}>
        <Icon><path d="M4 5v14" /><path d="M9 8h11M9 12h11M9 16h7" /></Icon>
      </Btn>
      <Btn label="Code block" active={s.codeBlock} onClick={() => run().toggleCodeBlock().run()}>
        <Icon><rect x="3" y="4" width="18" height="16" rx="2" /><path d="m9 10-2 2 2 2M15 10l2 2-2 2" /></Icon>
      </Btn>
      <Sep />
      <Btn label="Link (Ctrl+K)" active={s.link} onClick={() => promptLink(editor)}>
        <Icon><path d="M10 13a5 5 0 0 0 7.5.5l3-3a5 5 0 0 0-7-7l-1.7 1.7" /><path d="M14 11a5 5 0 0 0-7.5-.5l-3 3a5 5 0 0 0 7 7l1.7-1.7" /></Icon>
      </Btn>
      <Btn
        label="Insert table"
        onClick={() =>
          run()
            // Never replace selected text: put the table after it.
            .command(({ tr }) => {
              tr.setSelection(Selection.near(tr.doc.resolve(tr.selection.to)));
              return true;
            })
            .insertTable({ rows: 3, cols: 3, withHeaderRow: true })
            .run()
        }
      >
        <Icon><rect x="3" y="4" width="18" height="16" rx="2" /><path d="M3 10h18M3 15h18M9 4v16M15 4v16" /></Icon>
      </Btn>
      <Btn label="Insert image" onClick={() => fileInput.current?.click()}>
        <Icon><rect x="3" y="4" width="18" height="16" rx="2" /><circle cx="9" cy="10" r="1.6" /><path d="m21 16-5-5-9 9" /></Icon>
      </Btn>
      <input
        ref={fileInput}
        type="file"
        accept={ACCEPTED_IMAGE_TYPES}
        multiple
        hidden
        data-testid="image-file-input"
        onChange={(e) => {
          const files = imageFilesOf(e.currentTarget.files);
          e.currentTarget.value = '';
          if (files.length) onPickImages(files);
        }}
      />
      {s.table && (
        <>
          <Sep />
          <Btn label="Add row below" onClick={() => run().addRowAfter().run()}>+Row</Btn>
          <Btn label="Add column right" onClick={() => run().addColumnAfter().run()}>+Col</Btn>
          <Btn label="Delete row" onClick={() => run().deleteRow().run()}>-Row</Btn>
          <Btn label="Delete column" onClick={() => run().deleteColumn().run()}>-Col</Btn>
          <Btn label="Delete table" onClick={() => run().deleteTable().run()}>Del</Btn>
        </>
      )}
    </div>
  );
}
~~~~

## File: apps/web/src/editor/useDocSession.ts

~~~~ts
/**
 * One open document: load it (with any local draft), run its save loop, and tear both down when
 * the document changes. The editor owns serialisation; it registers its pending-edit controls
 * here so that leaving the page or the document sends the very latest text first.
 */
import { useCallback, useEffect, useRef, useState } from 'react';
import type { DocId } from '@snapdoc/contracts';
import { createDocSync, discardDraft, getDraft, installLifecycle, loadDocWithDraft, type Draft, type DocSync } from '../sync';

/** Markdown to put in the editor. A new `n` remounts the editor with it; it never counts as an edit. */
export interface EditorLoad {
  markdown: string;
  n: number;
}

/** Controls over edits the editor has typed but not yet handed to the sync. */
export interface PendingEdits {
  /** Serialise now and pass the text to sync.change(). */
  flush(): void;
  /** Drop them (the editor is about to be replaced by a load). */
  cancel(): void;
}

export type Session =
  | { status: 'idle' }
  | { status: 'loading'; docId: DocId }
  | { status: 'error'; docId: DocId; message: string }
  | {
      status: 'ready';
      docId: DocId;
      sync: DocSync;
      load: EditorLoad;
      /** Unsaved work from an older revision, offered (never applied) in a banner. */
      staleDraft: Draft | null;
      conflict: boolean;
    };

type Ready = Extract<Session, { status: 'ready' }>;

export interface SessionControls {
  session: Session;
  /** The editor registers how to flush or drop its pending edits. */
  setPending(controls: PendingEdits | null): void;
  retry(): void;
  restoreStaleDraft(): void;
  discardStaleDraft(): void;
  keepMine(): void;
  acceptTheirs(): void;
}

/** Run a step whose failure must not stop the teardown steps after it. */
function attempt(step: () => void): void {
  try {
    step();
  } catch (error) {
    console.error('[session]', error);
  }
}

export function useDocSession(docId: DocId | null): SessionControls {
  const [session, setSession] = useState<Session>({ status: 'idle' });
  const [attempts, setAttempts] = useState(0);
  const pending = useRef<PendingEdits | null>(null);

  useEffect(() => {
    if (!docId) {
      setSession({ status: 'idle' });
      return;
    }
    let cancelled = false;
    let live: { sync: DocSync; uninstall(): void } | null = null;
    setSession({ status: 'loading', docId });

    loadDocWithDraft(docId)
      .then((loaded) => {
        if (cancelled) return;
        const sync = createDocSync({
          docId,
          initial: loaded.doc,
          initialDraft: loaded.source === 'draft' ? loaded.markdown : undefined,
          onConflict: () => setSession((s) => (s.status === 'ready' && s.sync === sync ? { ...s, conflict: true } : s)),
        });
        // Serialise pending edits before the lifecycle flush reads the sync state.
        const uninstall = installLifecycle({
          flush: (opts) => {
            attempt(() => pending.current?.flush());
            return sync.flush(opts);
          },
        });
        live = { sync, uninstall };
        setSession({
          status: 'ready',
          docId,
          sync,
          load: { markdown: loaded.markdown, n: 0 },
          staleDraft: loaded.staleDraft ?? null,
          conflict: false,
        });
      })
      .catch((error: unknown) => {
        if (!cancelled) setSession({ status: 'error', docId, message: error instanceof Error ? error.message : String(error) });
      });

    return () => {
      cancelled = true;
      if (!live) return;
      const { sync, uninstall } = live;
      attempt(() => pending.current?.flush());
      pending.current = null;
      attempt(uninstall);
      void sync.flush().finally(() => sync.dispose());
    };
  }, [docId, attempts]);

  const patchReady = useCallback((fn: (s: Ready) => Ready) => setSession((s) => (s.status === 'ready' ? fn(s) : s)), []);
  const setPending = useCallback((controls: PendingEdits | null) => {
    pending.current = controls;
  }, []);
  const retry = useCallback(() => setAttempts((n) => n + 1), []);

  const restoreStaleDraft = useCallback(() => {
    if (session.status !== 'ready' || !session.staleDraft) return;
    const { markdown } = session.staleDraft;
    attempt(() => pending.current?.cancel()); // typed-but-unsent edits are replaced by the restore
    session.sync.change(markdown); // a deliberate choice by the user: this is an edit
    patchReady((s) => ({ ...s, staleDraft: null, load: { markdown, n: s.load.n + 1 } }));
  }, [session, patchReady]);

  const discardStaleDraft = useCallback(() => {
    if (session.status !== 'ready' || !session.staleDraft) return;
    const { docId: id, sync, staleDraft } = session;
    patchReady((s) => ({ ...s, staleDraft: null }));
    // The stored draft slot is shared with live edits. Once the user has edited (or the sync
    // has anything unsaved) it holds their work, not the stale text, so only hide the banner.
    attempt(() => pending.current?.flush());
    if (sync.getState().status !== 'saved') return;
    void getDraft(id)
      .then((stored) => {
        if (stored && stored.markdown === staleDraft.markdown && stored.savedAt === staleDraft.savedAt) return discardDraft(id);
      })
      .catch((error: unknown) => console.warn('[session] could not discard draft', error));
  }, [session, patchReady]);

  const keepMine = useCallback(() => {
    if (session.status !== 'ready') return;
    patchReady((s) => ({ ...s, conflict: false }));
    void session.sync.resolve('mine');
  }, [session, patchReady]);

  const acceptTheirs = useCallback(() => {
    if (session.status !== 'ready') return;
    const { sync } = session;
    // The server text goes into the editor without change(): it is already saved.
    void sync.resolve('theirs').then((markdown) => {
      attempt(() => pending.current?.cancel());
      patchReady((s) => ({ ...s, conflict: false, load: { markdown, n: s.load.n + 1 } }));
    });
  }, [session, patchReady]);

  return { session, setPending, retry, restoreStaleDraft, discardStaleDraft, keepMine, acceptTheirs };
}
~~~~

## File: apps/server/src/app.ts

~~~~ts
import { existsSync } from 'node:fs';
import path from 'node:path';
import fastifyStatic from '@fastify/static';
import Fastify, { type FastifyInstance } from 'fastify';
import type { ApiError } from '@snapdoc/contracts';
import { makeContext } from './context.js';
import { installErrorHandling } from './http.js';
import { docsRoutes } from './routes/docs.js';
import { editRoutes } from './routes/edits.js';
import { healthRoutes } from './routes/health.js';
import { imageRoutes } from './routes/images.js';
import { seedAndReconcile } from './seed.js';
import { openDb, Repo } from './store/db.js';

export interface BuildAppOptions {
  dataDir: string;
  seedDir: string;
  /** Built web app; served with SPA fallback when the folder exists. */
  webDist?: string;
  /** Default: on, except when NODE_ENV=test. */
  logger?: boolean;
}

/** JSON bodies carry markdown (up to 5M chars, up to 4 bytes each in UTF-8, plus escapes). */
const JSON_BODY_LIMIT = 32 * 1024 * 1024;

export function buildApp(opts: BuildAppOptions): FastifyInstance {
  const app = Fastify({
    logger: opts.logger ?? process.env.NODE_ENV !== 'test',
    bodyLimit: JSON_BODY_LIMIT,
  });
  installErrorHandling(app);

  const db = openDb(path.join(opts.dataDir, 'app.db'));
  const ctx = makeContext(opts.dataDir, new Repo(db));
  app.addHook('onClose', async () => {
    db.close();
  });
  seedAndReconcile(ctx, opts.seedDir, (msg) => app.log.warn(msg));

  healthRoutes(app, ctx);
  docsRoutes(app, ctx);
  imageRoutes(app, ctx);
  editRoutes(app, ctx);

  const serveWeb = opts.webDist !== undefined && existsSync(path.join(opts.webDist, 'index.html'));
  if (serveWeb && opts.webDist) {
    void app.register(fastifyStatic, { root: path.resolve(opts.webDist), wildcard: false });
  }
  app.setNotFoundHandler((req, reply) => {
    const isApi = req.url === '/api' || req.url.startsWith('/api/');
    if (serveWeb && req.method === 'GET' && !isApi) return reply.sendFile('index.html');
    const body: ApiError = { error: 'not_found', message: `No route for ${req.method} ${req.url.split('?')[0]}` };
    return reply.status(404).send(body);
  });

  return app;
}
~~~~

## File: apps/server/src/http.ts

~~~~ts
/** Error type, error handler and path-parameter validation shared by the routes. */
import type { FastifyError, FastifyInstance } from 'fastify';
import { DocIdSchema, ImageNameSchema, type ApiError, type DocId, type ImageName } from '@snapdoc/contracts';

export class HttpError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message: string,
  ) {
    super(message);
  }
}

export function parseDocId(raw: unknown): DocId {
  const r = DocIdSchema.safeParse(raw);
  if (!r.success) throw new HttpError(400, 'invalid_doc_id', 'Document id must match [a-z0-9][a-z0-9-]{0,63}');
  return r.data;
}

export function parseImageName(raw: unknown): ImageName {
  const r = ImageNameSchema.safeParse(raw);
  if (!r.success) throw new HttpError(400, 'invalid_image_name', 'Image name is not a valid file name');
  return r.data;
}

const FASTIFY_CODES: Record<string, { status: number; code: string }> = {
  FST_ERR_CTP_INVALID_MEDIA_TYPE: { status: 415, code: 'unsupported_media_type' },
  FST_ERR_CTP_BODY_TOO_LARGE: { status: 413, code: 'payload_too_large' },
  FST_ERR_CTP_INVALID_JSON_BODY: { status: 400, code: 'invalid_json' },
  FST_ERR_CTP_EMPTY_JSON_BODY: { status: 400, code: 'invalid_json' },
  FST_ERR_CTP_INVALID_CONTENT_LENGTH: { status: 400, code: 'invalid_content_length' },
  FST_ERR_CTP_EMPTY_BODY: { status: 400, code: 'empty_body' },
};

export function installErrorHandling(app: FastifyInstance): void {
  app.setErrorHandler((err: FastifyError | HttpError, req, reply) => {
    let status = 500;
    let code = 'internal';
    let message = 'Internal server error';
    if (err instanceof HttpError) {
      ({ status, code, message } = { status: err.status, code: err.code, message: err.message });
    } else {
      const mapped = err.code ? FASTIFY_CODES[err.code] : undefined;
      if (mapped) {
        status = mapped.status;
        code = mapped.code;
        message = err.message;
      } else if (err.statusCode && err.statusCode >= 400 && err.statusCode < 500) {
        status = err.statusCode;
        code = 'bad_request';
        message = err.message;
      } else {
        req.log.error(err);
      }
    }
    const body: ApiError = { error: code, message };
    return reply.status(status).send(body);
  });
}
~~~~
