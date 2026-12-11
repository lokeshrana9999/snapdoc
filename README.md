# snapdoc

A markdown and screenshot editor with PDF export: write documents in a single-surface markdown editor, annotate and redact screenshots non-destructively, and export crisp, deterministic PDFs.

Status: phases 0-2 done (scaffold and spikes, markdown editor, screenshot editor). PDF export and the export queue are phases 3-4.

## Start

Requires Node 24 (npm 11).

```
npm install
npm start
```

Open http://127.0.0.1:3000. On first boot the three sample documents in `assignment/samples/` are copied into `data/` (gitignored); everything you write is stored there: markdown files on disk, edit layers and versions in SQLite (`data/app.db`). Delete `data/` to start over.

Development with hot reload: `npm run dev` (Vite on http://localhost:5173, API on 3000).

## Tests

| Command | What it proves |
| --- | --- |
| `npm run test:roundtrip` | markdown -> editor -> markdown is byte-identical for the 3 samples and 44 fixtures, and a fixed point for everything else |
| `npm run test:compositor` | golden pixels per annotation tool, crop/reset, transparency, redaction fails closed, and Konva-vs-`compose()` parity (0 differing pixels; needs `npx playwright install chromium` once) |
| `npm run test:server` | save protocol (revisions, conflicts, no-op saves), seed, uploads, edit layers, path safety |
| `npm test` | all workspaces |

## Repo map

| Path | What |
| --- | --- |
| `apps/web` | React SPA: `editor/` (Tiptap surface), `annotate/` (screenshot editor), `sync/` (crash-safe save loop), `shell/` |
| `apps/server` | Fastify + SQLite + files on disk |
| `packages/contracts` | zod API types shared by web and server |
| `packages/markdown` | own mdast <-> ProseMirror codec and block registry (one file per block) |
| `packages/annotate` | edit-layer schema, tool registry (one file per tool), pure `compose()` |
| `spikes/` | throwaway phase-0 spikes; results in `docs/DECISIONS.md` |
| `docs/DECISIONS.md` | spike results and the decisions they locked |
| `plans/` | full plan, phases, phase 0-2 breakdown and progress log |
| `assignment/` | the brief and the sample documents (kept byte-identical) |
