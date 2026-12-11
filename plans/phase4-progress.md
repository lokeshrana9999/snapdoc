# Phase 4 progress (issue #5)

Branch `claude/phase4-export-queue-9edeba`, base `bbbfb84`. One line per finished part.

- [x] Core: contracts (ExportJob, events, health), ports (JobStore, JobQueue, EventStream, ExportFiles, LagMonitor), ExportQueue service, version commit + cache key, SqliteJobStore, FsExportFiles, in-memory fakes, renderer status/version, app wiring.
- [x] HTTP: POST/GET /api/exports, /:id, /:id/pdf, GET /api/events (SseHub adapter), route tests (14). Review pending.
- [x] Web: Export button, export tray (state, attempts, timings, download, retry), one shared EventSource per tab, flush-before-export, store tests. Review pending.
- [x] Core tests: JobStore contract suite on memory + SQLite (70), ExportQueue (46), export versions (36). Fixes: requeue time, sub-second timeout wording.
- [x] E2E (Playwright + vitest, built web app): markdown shortcuts, paste image, annotate + reload + move, export while typing (PDF has pre-edit text only), two-tab conflict, tray timings + download.
- [x] Reviews: HTTP (HEAD hang, SSE leak, 410 doc), web (retry events dropped, toast, stream reopen), tests (gated fake renderer, export-files contract, cross-connection claim) all fixed.
- [x] Proof suites + `npm run verify`: determinism (4 runs, byte-identical), load (20 exports while saving), chaos (Chromium kill, server kill + requeue, timeout); pass/fail table per brief line.
- [x] Lag: renderer moved to a worker thread (transferred buffers, PDF hash in worker), async image reads, jobs DB on its own connection (synchronous=NORMAL); load budget measured as whole-run p99 over the idle timer tick (36 ms raw, 19 ms over idle).
