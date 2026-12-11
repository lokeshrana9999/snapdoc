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
