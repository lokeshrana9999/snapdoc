# Brief for Neon: plan inline AI for snapdoc, powered by the local Claude CLI

Do not read any files or run any commands. Everything you need is inlined below. Write your answer as one markdown document and nothing else.

## Who and when

snapdoc is a take-home for a Full Stack Developer role at Trupeer: a Typora-style markdown editor (Tiptap v3), a non-destructive screenshot editor (Konva for interaction, a tool registry with one shared `draw()` used by Konva and `compose()`), and deterministic 4K PDF export. Phases 0-2 (codec, editor, save loop, screenshot editor) are merged. Phases 3-4 (PDF renderer, export queue, proof suite) are P0 and are being built now by another agent; they always come first. Today is Sat 2026-12-12; submission is due Mon 2026-12-14 by 15:00. Hours are agent-assisted hours.

Stack: Node 24, strict TypeScript, npm workspaces, React 19 + Tiptap v3, Konva, Zustand, Fastify 5, better-sqlite3, Playwright, Vitest, tesseract.js (local OCR, spike S4 passed). The original plan rejected LLM features ("need keys, non-deterministic"). The new idea: no keys and no paid APIs, because AI goes only through the user's locally installed and signed-in Claude Code CLI (`claude -p`, headless), spawned by the Fastify server. If `claude` is missing or not signed in, the AI features hide and the rest of the app is unaffected. A reviewer who clones the repo may not have `claude` at all.

## The task

Write an implementation plan for inline AI in both editors.

Markdown editor (Tiptap), candidate features: selection actions (rewrite, shorten, fix grammar, explain), continue writing, a slash command (`/ai ...`), turning a pasted screenshot into numbered steps, and diff-style accept/reject of every AI change.

Screenshot editor (Konva EditLayer), candidate features: AI-suggested redactions (we already have tesseract OCR from spike S4), auto-callouts or arrows from a prompt ("highlight the Save button"), alt text and captions, "describe this screenshot" into markdown. Hard rule: AI output lands as normal editable EditLayer items (rect, ellipse, arrow, text, blur, and later step), never baked pixels, and goes through the store's `addItem`/history so one undo removes an AI batch.

The plan must cover, each as its own section:

1. Architecture as a port/adapter: an `AiPort` interface in the server, the Claude CLI as one adapter, a fake adapter for tests. Streaming via `--output-format stream-json` from the CLI, relayed to the browser over SSE (note: the export queue plans one SSE stream per tab for job events; decide whether AI shares it or uses a per-request streamed response, with the 6-connections-per-host limit in mind).
2. Prompts and context assembly per feature: what context goes in (selection, surrounding blocks, document outline, image, OCR words), size caps, system prompts, and the output contract (free text vs `--json-schema` structured output). Prompts live in one place, versioned, testable.
3. How images reach the CLI (see the verified facts below).
4. Cancellation, concurrency limits, timeouts, and process cleanup (Windows included).
5. Availability: detecting `claude` installed and signed in; what the UI shows; caching the probe; the core app unaffected.
6. Security: no shell injection, file access scoped (ideally none), prompt injection from document or screenshot content, no secrets in logs, localhost only.
7. Determinism and tests: a fake adapter with recorded fixtures, contract tests, an opt-in live smoke test; how AI features stay out of the PDF determinism guarantees (they only produce ordinary content the user accepts).
8. UX for each feature, concretely: trigger, loading state, streaming display, accept/reject, undo, error states.
9. A cut list ranked by value per hour, given the deadline and that phases 3-4 come first, with a clear "ship this much" line and hour guesses per item.
10. Risks and open decisions for the candidate (direction choices with no option pre-marked; reversible details with a recommendation).

Be concrete: name files and modules in the existing layout, show TypeScript interfaces, show the exact CLI argv. Keep it to what a strong engineer can build in the time; say where you would cut. Flag anything you are unsure about as unverified rather than guessing.

One problem to think hard about: the model's pixel coordinates from vision are approximate, but redaction boxes and callouts must land exactly on UI elements. We already have tesseract word boxes in native pixels (see S4 result). Propose how the two combine.

## Verified facts about the Claude CLI on this machine (Claude Code 2.1.336, Windows 11)

Checked by running it on 2026-12-12; treat these as ground truth.

- `claude -p` (print mode) with `--output-format stream-json` requires `--verbose`. `--include-partial-messages` adds `stream_event` lines carrying raw API events (`content_block_delta` with `text_delta`, or `input_json_delta` when structured output is on). The final line is `{"type":"result","subtype":"success","result":"...","duration_ms":...,"total_cost_usd":...,"is_error":false}`.
- `--input-format stream-json` reads user messages as JSON lines on stdin: `{"type":"user","message":{"role":"user","content":[{"type":"image","source":{"type":"base64","media_type":"image/png","data":"..."}},{"type":"text","text":"..."}]}}`. Verified: a 2560x1440 PNG sent this way was described correctly, with no tools enabled. So images need no file on disk and no file tools.
- There is no `--image` flag. The other route would be a file path plus the Read tool (`--tools Read --add-dir <dir>`), which needs file access.
- `--tools ""` disables all built-in tools. But on its own it still loads the user's MCP servers, hooks, plugins and CLAUDE.md: the first probe took 23 s wall (8.7 s API) and cost 0.33 USD-equivalent because of the user's large config.
- Isolated flag set that works: `claude -p --safe-mode --strict-mcp-config --setting-sources "" --tools "" --no-session-persistence --model haiku --input-format stream-json --output-format stream-json --verbose --include-partial-messages --json-schema '<schema>' --system-prompt '<prompt>'`. Measured: 5.0 s wall for a one-sentence rewrite (1.6 s API), init lists only the `StructuredOutput` tool, no hooks run. With `--json-schema` the answer arrives as a `tool_use` of `StructuredOutput` (streamed as `input_json_delta`), and `result` holds the JSON string.
- `--bare` would skip config too, but it only accepts `ANTHROPIC_API_KEY` (OAuth and keychain are never read), so it breaks subscription sign-in. Do not use it.
- Other relevant flags: `--model <alias|id>` (aliases `haiku`, `sonnet`, `opus`, `fable`), `--fallback-model`, `--effort low|medium|high|xhigh|max`, `--max-budget-usd` (print mode), `--append-system-prompt`, `--permission-mode` (`dontAsk`, `plan`, ...), `--permission-prompts none` (anything that would prompt is denied), `--restricted` (removes code-running tools, confines file tools to working dirs, ignores user/project settings).
- `claude auth status` prints JSON by default, e.g. `{"loggedIn": true, "authMethod": "claude.ai", "apiProvider": "firstParty", ...}`. `claude --version` prints `2.1.336 (Claude Code)`.
- On Windows `claude` on PATH is an npm shim: `claude.cmd`/`claude.ps1` that runs `node_modules\@anthropic-ai\claude-code\bin\claude.exe`. Node refuses to spawn `.cmd`/`.bat` without `shell: true` (CVE-2024-27980 fix), and `shell: true` reopens injection. So the adapter must resolve the real `claude.exe` (or a `CLAUDE_BIN` env override) and spawn it with `shell: false`, prompt text only on stdin, never in argv.
- Each call is a fresh process: ~3-4 s of process start overhead even isolated. Keeping one long-lived process per session with `--input-format stream-json` (multiple user messages) is possible but unverified for concurrency.

---

