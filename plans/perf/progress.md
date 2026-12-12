# Perf progress

- harness: `npm run test:perf` (apps/server/test/perf), `?perf` counters (apps/web/src/perf.ts), `scripts/perf-table.ts`; baseline in baseline.md / baseline.json
- PR 1 slices integrated: A editor core (F01/N4, F08-F11/N24, F09/F21-F22/N9, F10/N3, slash hover, F89), B outline + F34 (F02-F07, N7), C shell/save (F13-F17, N1, N2, N22 partial); lead: useExporter memo + ExportTray memo, motion thumbnail poll, perf budgets suite in verify; after numbers in after-pr1.json
- gate at 440bc8e: typecheck 0; npm test 0 (231/509/319/660/616); verify run1 20/21 (unit server timeouts under load), run2 0, 21/21
MERGED: PR #34 73f888d0bbe0bedcef7acf6638b29a14a082bad6
