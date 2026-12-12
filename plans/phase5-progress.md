# Phase 5 progress (issue #6, version history)

Branch `claude/phase5-version-history-b165f8`, base `f133690`. One line per finished part.

Design: one manifest scheme (`services/manifest.ts`, the phase 4 export manifest, now shared): text sha + each drawn image's original sha256 and layer sha. Versions live behind a `VersionStore` port (`adapters/sqlite-version-store.ts`, same connection as `MetaRepo`, so one transaction covers both). Idle auto-versions come from a `ChangeListener` (`AutoVersions`, `Timers` port) that saves and edits notify. Restore = one transaction: record current state ("before restore", deduped), set edits + text, record a `restore` version, write the file last; undo = restore `undoVersionId`.

- [x] Server core: contracts (`VersionSummary`, `VersionDetail`, `RestoreResponse`, `api.versions/version/restoreVersion`), `VersionStore` port + SQLite adapter, shared manifest, import version on first load, idle auto-versions (60 s, `VERSION_IDLE_MS`), create/list/detail/restore use cases, Myers line diff, image-edit summary, routes. Tests: 35 new (store contract, diff, image diff, auto-versions, services, routes); server suite 543 green. Commit bc86066.
- [x] Web: `api` history calls, `DocSync.adopt` (waits for a PUT in flight, no conflict banner for its 409), session `settle`/`applyRestore` (editor remount + `publishEdit` per restored layer), lazy History drawer (timeline, Changes tab: folded line diff + image-edit summary, Preview tab: print HTML in a sandboxed iframe with composited images, Save version, Restore), restore banner with Undo, auto-version on image-editor close. Tests: adopt (3), wording/diff folding (5); web suite 320 green. Commit 58af43e.
- [x] E2E + verify: `history.e2e-suite.ts` (done-when: ALPHA + blur, then BETA + no blur, restore -> ALPHA + blur on server and page, typing after restore saves, Undo -> BETA, reload; plus Save version dedupe), new `history` suite in `npm run verify` (excluded from `e2e`), brief line "version history" now proven by unit + history. 2/2 green on first run. Commit 58af43e.
- [x] Docs: README "Version history" section and test table, DECISIONS row.
- [x] Review fixes (plans/phase5-review.md): editor locked during restore, exact Undo for images outside the current text, preview lists only applicable image changes, O(D²) Myers, no-op restore records nothing, dedupe skips conflict rows, late restore on another doc ignored. 4 tests added.
- [x] Gates on 824062a: typecheck 0, npm test 0 (1185/0), verify 0 (11 suites, history 2/2).
READY: PR #17 https://github.com/lokeshrana9999/snapdoc/pull/17
