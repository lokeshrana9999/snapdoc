# Slice C notes (shell vs save state)
F14 partial-in-progress: sync/docTitle.ts (client deriveTitle, copy of server rule), sync/docList.ts (store + patchDocSummary), sync/useDocList.ts; docSync gets onSaved option + SavedDoc.
F13 done: Shell no longer calls useSaveState; ConnectedHistoryDrawer wrapper (App.tsx) uses new useSaveStatus (status only) and mounts only while History is open
F14 done: no GET after PUT. docSync onSaved option -> useDocSession(docId, onSaved) -> docList store applySaved patches title/rev/updatedAt only when the first heading changed (body-only save: same state object, no notify, no render). deriveTitle copied from server (sync/docTitle.ts)
F15 done: lastSavedAt effect removed; restore and swap patch the row from their response (touch) instead of refresh(); the only GETs left are the first load and the Sidebar Retry button
F16 done (Shell side): overlay state no longer re-renders anything it does not own; Editor props all stable (see F17); memo(Editor) is slice A
F17 done: Editor props stable (setPending, editImage, outlineSlot state, sync, markdown, docId, readOnly primitives), openHistory/closeHistory/closeSwap hoisted, Sidebar memo. partial: TopBar not memoised (children includes ExportButton and exporter from exports/useExporter is a fresh object each render, not my file)
N1 done (see F13)
N2 done (see F14)
N22 partial: overlay reset effect replaced by useOwned (state tagged with the open doc's sync, reads null when another doc is open, 0 effects). initial-redirect skipped: the extra Shell render comes from hashchange -> setId in shell/useDocRoute.ts (not my file); replaceState would leave routeId null and pin the wrong doc if list order changes
