# Local setup for coding agents and humans

This guide covers starting snapdoc locally, running its AI and OCR modes, checking server health, and running the verification suite.

Requires **Node 24** and **npm 11**.

## Quick start

PowerShell:

```powershell
npm install
npm start
```

POSIX shell (macOS / Linux):

```bash
npm install && npm start
```

Open `http://127.0.0.1:3000`. If Playwright's Chromium binary is not installed on the machine yet, install it once so PDF exports and browser tests work:

```bash
npx playwright install chromium
```

Development with hot reload (Vite on `http://localhost:5173`, Fastify API on `http://127.0.0.1:3000`):

```bash
npm run dev
```

When running smoke checks or scripts, use a throwaway `DATA_DIR` and a spare `PORT` so you do not modify `data/`.

## AI modes

Snapdoc never stores API keys. Every AI action goes through `AiPort` (`apps/server/src/ports.ts`). Choose the adapter with `AI_ADAPTER`:

### 1. Recorded demo (`AI_ADAPTER=fake`, no Claude CLI, no network)

PowerShell (example on port 3020 with a throwaway data directory):

```powershell
$env:AI_ADAPTER = 'fake'
$env:PORT = '3020'
$env:DATA_DIR = '.tmp-demo'
npm start
```

POSIX shell:

```bash
AI_ADAPTER=fake PORT=3020 DATA_DIR=.tmp-demo npm start
```

Verify status while the server is running:

PowerShell:

```powershell
Invoke-RestMethod http://127.0.0.1:3020/api/ai/status
Invoke-RestMethod http://127.0.0.1:3020/api/health
```

POSIX shell:

```bash
curl -s http://127.0.0.1:3020/api/ai/status
curl -s http://127.0.0.1:3020/api/health
```

Expected `/api/ai/status` response in demo mode:

```json
{
  "available": true,
  "reason": "demo",
  "provider": "fake",
  "label": "AI demo (recorded examples)",
  "example": "Open Settings and select Security. Enable single sign-on, enter the identity provider URL, and save your changes. Test the connection before inviting your team."
}
```

Recorded inputs supported by `FakeAiAdapter` (`apps/server/src/adapters/ai-fake.ts`):

- **Write here (empty line):** `Draft a sign-in check` or `List prerequisites`
- **Write here (inline caret):** `Name the button` or `insert securely`
- **Summarise document:** empty paragraph above a document containing only `Open Settings. Select Sign in.` with no title, no headings, and a blank direction
- **Selection transforms (`Rewrite`, `Shorten`, `Fix grammar`, `Turn into steps`):** the `example` paragraph above (also copyable from the top-bar **AI demo** chip)
- **Process maps (`/flow` -> Generate / Change map):** keywords `retry`, `support`, `slow`, `bad graph`, `busy`, `timeout` (any other Generate instruction returns the recorded SSO 5-node map)

### 2. Local Claude CLI (`AI_ADAPTER=claude`, default outside tests)

Install the CLI and sign in once (credentials stay in Claude's CLI, never in snapdoc):

```bash
npm install -g @anthropic-ai/claude-code
claude auth login
```

Then start snapdoc normally (`AI_ADAPTER=claude` is the default outside tests):

PowerShell:

```powershell
$env:AI_ADAPTER = 'claude'
$env:AI_MODEL = 'haiku'
$env:AI_MAX_CONCURRENT = '2'
npm start
```

POSIX shell:

```bash
AI_ADAPTER=claude AI_MODEL=haiku AI_MAX_CONCURRENT=2 npm start
```

If `claude` is not on your `PATH`, set `CLAUDE_BIN` to the explicit absolute path of the native binary (`claude` on POSIX or `claude.exe` on Windows; `.cmd`, `.bat`, and `.ps1` wrappers are refused).

`ClaudeCliAdapter` (`apps/server/src/adapters/ai-claude-cli.ts`) spawns `claude -p` in a fresh empty temp directory with `--safe-mode`, `--strict-mcp-config`, `--setting-sources ""`, `--tools ""`, `--no-session-persistence`, stripped API-key env vars, and user content on stdin only. It aborts with `isolation_failed` unless the CLI's `init` event confirms empty tools and `apiKeySource === "none"`.

### 3. AI disabled (`AI_ADAPTER=none`)

PowerShell:

```powershell
$env:AI_ADAPTER = 'none'
npm start
```

POSIX shell:

```bash
AI_ADAPTER=none npm start
```

Every AI button, slash row, shortcut (`Ctrl+J`), and status chip is hidden. Under `NODE_ENV=test` or `VITEST`, `selectAi()` defaults to `none` and ignores `AI_ADAPTER=claude` so tests never spawn the real CLI.

### AI route guard

All `/api/ai/*` routes pass through `aiGuard` (`apps/server/src/routes/ai-guard.ts`):

- Peer address must be loopback (`127.0.0.1` or `::1`).
- `Host` must be a local name on the server's port (or Vite dev port `5173`).
- `POST /api/ai/run` and `POST /api/ai/status/refresh` also require header `X-Snapdoc-AI: 1` and a same-origin (or absent) `Origin`.

## OCR mode (`OCR_ADAPTER`)

Smart redaction runs locally behind `OcrPort` (`apps/server/src/ports.ts`) and returns only `{ kind, box }` candidates.

| Value | Behaviour |
| --- | --- |
| `tesseract` (default) | Local `tesseract.js` worker with bundled English data from `@tesseract.js-data/eng`; caches results by image SHA-256 in `<DATA_DIR>/ocr-cache/` |
| `fake` | Canned words for sample 03, no OCR engine |
| `none` | Disables **Suggest redactions** (returns 503) |

## Environment variables

All server environment variables (read in `apps/server/src/index.ts`, `app.ts`, `config.ts`, and `adapters/ai-claude-cli.ts`):

| Variable | Default | Purpose |
| --- | --- | --- |
| `DATA_DIR` | `data` (repo root) | Stores `docs/`, `app.db`, `exports/`, and `ocr-cache/` |
| `HOST` | `127.0.0.1` | Server bind address |
| `PORT` | `3000` | Server TCP port |
| `AI_ADAPTER` | `claude` (`none` in tests) | `claude`, `fake`, or `none` |
| `AI_MODEL` | `haiku` | Model alias passed to Claude CLI |
| `AI_MAX_CONCURRENT` | `2` | Max concurrent AI runs (`1` to `4`) |
| `CLAUDE_BIN` | Resolved on `PATH` | Explicit absolute path to native `claude` / `claude.exe` |
| `OCR_ADAPTER` | `tesseract` | `tesseract`, `fake`, or `none` |
| `VERSION_IDLE_MS` | `60000` | Idle milliseconds before an automatic history version |
| `SNAPDOC_OWNER` | `Local workspace` | Owner printed on exported PDFs (up to 80 chars; part of cache key) |
| `EXPORT_CONCURRENCY` | `3` | Simultaneous PDF render slots (positive integer) |
| `SNAPDOC_WARM_RENDERER` | `1` (warm) | Set to `0` to skip starting Chromium at server boot |

## Verification and test commands

Run the five gate commands before committing:

```bash
npm run typecheck
npm test
npm run build
npm run test:product-docs
npm run verify
```

Targeted suites useful during development:

| Command | Scope |
| --- | --- |
| `npm run test:e2e` | Browser e2e suites (editor, AI writing, AI transforms, annotate, export) |
| `npm run test:roundtrip` | Markdown codec byte-identity on 3 samples and 44 fixtures |
| `npm run test:flow` | `snapdoc-flow` model, layout, SVG scene, and Markdown block |
| `npm run test:compositor` | Image compositor golden pixels and redaction fail-closed checks |
| `npm run test:parity` | Konva stage vs `compose()` 0-pixel parity in Chromium |
| `npm run test:extend` | Proves adding an annotation tool is 1 file + 1 index line |
| `npm run test:load` | 20 concurrent forced exports while saving |
| `npm run test:determinism` | 3 forced exports + 1 post-restart export have identical SHA-256 |
| `npm run verify -- --only=<ids>` | Run a subset of the 22 verify suites (comma-separated) |

`npm run verify` forces `AI_ADAPTER=none` and writes logs to `verify-logs/` plus the summary table to `verify-logs/verify-table.md`. Browser tests that exercise AI inject `FakeAiAdapter` directly.

## Repo rules for coding agents

- **Respect the ports boundary:** services in `apps/server/src/services/` depend only on interfaces in `apps/server/src/ports.ts`. Wire concrete adapters in `apps/server/src/app.ts`.
- **Keep samples untouched:** never edit `assignment/samples/`; round-trip tests enforce byte identity.
- **Do not touch `data/`:** `data/` is gitignored local runtime state. Use a temp `DATA_DIR` for scripts.
- **Product docs:** if you change files under `docs/product/`, regenerate `docs/pdf/` with `SNAPDOC_WRITE_DOC_PDFS=1 npm run test:product-docs` and re-run `npm run test:product-docs`.
- **Read next:** [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) for system boundaries and request flows; [docs/EXTENDING.md](docs/EXTENDING.md) for adding tools, blocks, AI adapters, and verify suites.
