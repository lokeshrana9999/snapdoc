# Phase 4 progress (issue #5)

Branch `claude/phase4-export-queue-9edeba`, base `bbbfb84`. One line per finished part.

- [x] Core: contracts (ExportJob, events, health), ports (JobStore, JobQueue, EventStream, ExportFiles, LagMonitor), ExportQueue service, version commit + cache key, SqliteJobStore, FsExportFiles, in-memory fakes, renderer status/version, app wiring.
- [x] HTTP: POST/GET /api/exports, /:id, /:id/pdf, GET /api/events (SseHub adapter), route tests (14). Review pending.
- [x] Web: Export button, export tray (state, attempts, timings, download, retry), one shared EventSource per tab, flush-before-export, store tests. Review pending.
