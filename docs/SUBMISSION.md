# Snapdoc submission

**Repository:** https://github.com/lokeshrana9999/snapdoc  
**Demo video (2:29):** [watch or download snapdoc-demo.mp4](https://github.com/lokeshrana9999/snapdoc/releases/download/demo-video/snapdoc-demo.mp4) · [release page](https://github.com/lokeshrana9999/snapdoc/releases/tag/demo-video)  
**Hosted demo:** None (see note below).

## Start locally in one command

Requires **Node 24** and **npm 11**.

POSIX shell (macOS / Linux):

```bash
git clone https://github.com/lokeshrana9999/snapdoc.git
cd snapdoc
npm install && npm start
```

PowerShell:

```powershell
git clone https://github.com/lokeshrana9999/snapdoc.git
cd snapdoc
npm install; npm start
```

Open `http://127.0.0.1:3000`. If Playwright's Chromium binary is missing on the machine, run `npx playwright install chromium` once before exporting PDFs.

### Local AI setup

- **30-second demo (no Claude CLI, no network):** start with `AI_ADAPTER=fake` (PowerShell: `$env:AI_ADAPTER = 'fake'; npm start`; POSIX: `AI_ADAPTER=fake npm start`).
- **Live local AI (no stored keys):** install the Claude CLI (`npm install -g @anthropic-ai/claude-code`), run `claude auth login`, and run `npm start`.
- **Full setup, env vars, and verification commands:** [AGENTS.md](../AGENTS.md)

## Deliverables and documentation

| Document | Link |
| --- | --- |
| Project README (setup, AI demo, proof table, requirement map) | [README.md](../README.md) |
| Local AI setup for humans and coding agents | [AGENTS.md](../AGENTS.md) |
| Architectural note (1 page: decisions, numbers, limits, next, AI workflow) | [docs/NOTE.md](NOTE.md) |
| System architecture (ports/adapters, packages, AI and export flows) | [docs/ARCHITECTURE.md](ARCHITECTURE.md) |
| Extending snapdoc (pairing-round recipes) | [docs/EXTENDING.md](EXTENDING.md) |
| Phase-0 spike results and locked technical decisions | [docs/DECISIONS.md](DECISIONS.md) |

### Self-documented product guides (exported from snapdoc)

Snapdoc documents itself. These four guides ship inside the app (`docs/product/`) alongside the three assignment samples (`assignment/samples/`) and export to deterministic PDFs:

| Guide | Editable source | Exported PDF |
| --- | --- | --- |
| How snapdoc works (product tour) | [docs/product/10-how-snapdoc-works/document.md](product/10-how-snapdoc-works/document.md) | [docs/pdf/10-how-snapdoc-works.pdf](pdf/10-how-snapdoc-works.pdf) |
| Architecture | [docs/product/11-architecture/document.md](product/11-architecture/document.md) | [docs/pdf/11-architecture.pdf](pdf/11-architecture.pdf) |
| Major technical decisions | [docs/product/12-technical-decisions/document.md](product/12-technical-decisions/document.md) | [docs/pdf/12-technical-decisions.pdf](pdf/12-technical-decisions.pdf) |
| Code overview | [docs/product/13-code-overview/document.md](product/13-code-overview/document.md) | [docs/pdf/13-code-overview.pdf](pdf/13-code-overview.pdf) |

## Why there is no hosted demo

Snapdoc is local-first by design:

1. **Zero stored AI keys:** live AI runs through the user's own signed-in local Claude CLI (`claude -p`), never a server-side API key.
2. **Local screenshot privacy:** OCR redaction runs in a local `tesseract.js` worker with bundled English data so raw screenshots and sensitive fields never leave the user's machine.
3. **Plain files on disk:** documents live as Markdown and untouched original images in `data/docs/`, backed by local SQLite (`data/app.db`).

Everything starts locally in one command (`npm install && npm start`), and `AI_ADAPTER=fake` exercises the full AI writing, transform, and process-map UI offline.
