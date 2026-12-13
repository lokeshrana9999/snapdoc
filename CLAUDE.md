# CLAUDE.md

Read [AGENTS.md](AGENTS.md) for local setup, AI and OCR environment variables, verification commands, and repository rules.

Quick reminders:

- Use a throwaway `DATA_DIR` and spare `PORT` for smoke runs; never commit or modify `data/` or `assignment/samples/`.
- Keep server services decoupled behind `apps/server/src/ports.ts`; see [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) and [docs/EXTENDING.md](docs/EXTENDING.md).
- Run `npm run typecheck`, `npm test`, `npm run build`, `npm run test:product-docs`, and `npm run verify` before committing.
