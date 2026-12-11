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
