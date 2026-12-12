# Phase 5 progress (issue #6, version history)

Branch `claude/phase5-version-history-b165f8`, base `f133690`. One line per finished part.

Design: one manifest scheme (`services/manifest.ts`, the phase 4 export manifest, now shared): text sha + each drawn image's original sha256 and layer sha. Versions live behind a `VersionStore` port (`adapters/sqlite-version-store.ts`, same connection as `MetaRepo`, so one transaction covers both). Idle auto-versions come from a `ChangeListener` (`AutoVersions`, `Timers` port) that saves and edits notify. Restore = one transaction: record current state ("before restore", deduped), set edits + text, record a `restore` version, write the file last; undo = restore `undoVersionId`.

- [x] Server core: contracts (`VersionSummary`, `VersionDetail`, `RestoreResponse`, `api.versions/version/restoreVersion`), `VersionStore` port + SQLite adapter, shared manifest, import version on first load, idle auto-versions (60 s, `VERSION_IDLE_MS`), create/list/detail/restore use cases, Myers line diff, image-edit summary, routes. Tests: 35 new (store contract, diff, image diff, auto-versions, services, routes); server suite 543 green.
