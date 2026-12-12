# Phase 5 review (version history)

Scope: `git diff f133690..HEAD` (HEAD 58af43e). Read-only review; no test suites run.
Every finding below was checked against the code at HEAD.

Checked and found correct (no finding): Myers forward pass and backtrack (trace indexing,
snake/edge reconstruction, the `x >= n && y >= m` stop only fires at the exact corner, array
bounds); export manifest still byte-identical to phase 4 (same key order `schema, docId, mdSha,
images`, same `{name, sha256, layerSha}` entries, same sort, `mdSha = sha256(markdown)`), so
export cache keys are unchanged; nested `repo.transaction` calls (better-sqlite3 nests them as
savepoints); preview iframe (`sandbox=""`, no scripts, no same-origin; raw HTML in markdown is
emitted as text by `toPrintHtml`, images are data: URLs or same-origin originals).

---

## 1. bug: a save racing a restore or Undo reverts the editor, rolls the rev back, or silently drops typed text

- Files: `apps/web/src/editor/useDocSession.ts:178-186` (`applyRestore`),
  `apps/web/src/sync/docSync.ts:409-430` (`adopt`), `apps/web/src/App.tsx:88-104` (`undoRestore`),
  `apps/web/src/history/HistoryDrawer.tsx:187-192,219-230` (drawer close while busy).
- How typing can happen during a restore:
  - The Undo banner (`App.tsx` banner, `undoRestore`) is not modal. The user clicks Undo and keeps typing.
  - In the drawer, Escape and a backdrop click still close it while `busy === 'restore'`.
    There is no focus trap either, so Tab moves focus back into the editor behind the overlay.
- Scenario A (no text change: an image-only restore, an image-only Undo, or a no-op restore):
  1. The doc is at rev r. Settle succeeds and the restore request is sent.
  2. The user types. The 400 ms debounce sends a PUT with baseRev r.
  3. The server runs the restore first. The text is unchanged, so the rev stays r and the response carries `rev: r`.
  4. The PUT lands next. Its baseRev matches, so it saves: the server is now at rev r+1 with the typed text.
  5. `applyRestore` -> `adopt` waits for the in-flight PUT, and `onSaved` sets rev = r+1.
     Then adopt overwrites it with `rev = server.rev` (r) and `acked = current = result.markdown`
     (the old text). The editor remounts with the old text.
  - Result: the editor no longer shows the typed text, but the server holds it. The client rev
    went backwards. The next keystroke PUTs baseRev r and gets a 409 conflict banner.
  - `applyRestore` runs even when `changed: false` (`App.tsx:79-86`), so a no-op restore also
    throws away text typed during the request (`pending.cancel()` plus adopt).
- Scenario B (the restore changes the text): the PUT lands after the restore and gets a 409.
  The banner is suppressed (`adopting`), `adopt` clears the conflict, and `enqueueClear(false)`
  deletes the IndexedDB draft.
  - Result: the typed text is in no server version and no draft. It is lost without any warning.
- Fix, either of:
  - Block input for the whole round trip. Make the editor read-only from settle until
    `applyRestore` finishes, for both the drawer and Undo, and ignore Escape/backdrop while busy.
  - Or make the restore conditional: send the client's rev (`expectedRev`) with the restore and
    return 409 when it differs. In `adopt`, if the rev after the in-flight PUT is already above
    `server.rev`, refetch the document instead of adopting a stale rev. Skip `applyRestore`
    entirely when `result.changed === false`.

## 2. risk: Undo does not bring back the layer of an image the current text no longer draws

- File: `apps/server/src/services/versions.ts:134,138-148`, with `manifest.ts` `currentImages`.
- The "before" snapshot lists only the images the current text draws (`printImageNames(current.markdown)`).
  The restore, though, sets layers for every image in the target version.
- Scenario:
  1. Earlier, `shot.png` was edited to layer L2. Then its `![](shot.png)` reference was removed
     from the text, but its `image_edits` row (L2) stays.
  2. Version V references `shot.png` with layer L1. The user restores V: `shot.png` gets L1 and
     the text references it again.
  3. Undo restores "before". Its `edits_json` has no `shot.png`, so the layer stays L1.
  - Result: after Undo, `shot.png` keeps L1 instead of L2. L2 is in no version (unless an older
    version happened to capture it), so it cannot be recovered. The spec says the restore "is itself undoable".
- Fix: include in the "before" snapshot (or a side record attached to it) the current layer of
  every image the restore will touch. Or let undo restore exactly the `image_edits` rows the
  restore changed: store the previous layer shas on the restore row.

## 3. risk: the preview lists image changes that the restore will skip

- File: `apps/server/src/services/versions.ts:115-121` (`getVersionDetail`) vs `:142` (`restoreVersion`).
- `restoreVersion` skips an image whose original sha changed since the version.
  `getVersionDetail` builds `imageChanges` without that check, and `HistoryDrawer` `Changes`
  shows every entry.
- Scenario: version V has `a.png` with three arrows. Later the `a.png` original is replaced (new
  sha) and edited again. The Changes tab says "Restore brings back 3 items…". After Restore,
  `a.png` keeps its current edits, and `result.images` does not include it.
- Fix: in `getVersionDetail`, skip (or flag) entries whose `deps.images.find(...)?.info.sha256 ?? null`
  differs from `entry.sha256`, using exactly the predicate `restoreVersion` uses. Show "kept:
  original changed" instead.

## 4. risk: the text diff can use about 128 MB and block the event loop for seconds on large, very different texts

- File: `apps/server/src/services/text-diff.ts:18-36`.
- `trace.push(v.slice())` stores a full `Int32Array(2*max+3)` on every step. With
  `max = MAX_EDITS = 4000`, each copy is 32 KB, and there can be up to 4001 copies: about
  128 MB, plus a second copy (`next`) per step.
- The work is O((N+M)·D) and runs synchronously inside the GET detail request. Opening the
  drawer on a heavily rewritten long document stalls every other request, the idle auto-version
  timers and the SSE stream.
- Scenario: a 20k-line document against an old version that differs in more than 4000 lines.
  Every timeline click on such a version repeats this cost (no cache), and still ends `truncated`.
- Fix:
  - Store only the slice `[offset-d, offset+d]` per step (memory O(D²) instead of O(D·max)).
  - Lower `MAX_EDITS`, or bail out early when `n+m` is large relative to the budget.
  - Optionally cache the diff by `(currentMdSha, versionMdSha)`.

## 5. risk: the restore writes the file before the SQLite COMMIT

- File: `apps/server/src/services/versions.ts:166` (inside `repo.transaction`).
- `docs.writeMarkdown` (atomic rename) runs inside the transaction callback. COMMIT happens after
  the callback returns.
- Scenario: COMMIT throws (SQLITE_FULL, I/O error, or SQLITE_BUSY from another process holding
  the db). The file on disk already has the restored text. The layer changes, the doc row and
  both version rows roll back.
  - Result: a half restore. The next `loadDoc` imports the file as "edited on disk" at rev+1,
    and the image layers do not match the text. The client gets a 500, even though the text changed.
  - Low probability. `saveDoc` has the same shape (pre-existing), but restore also moves image
    layers, so here the inconsistency is between text and images.
- Fix: write the temp file inside the transaction, rename it after a successful commit, and on
  rename failure run a compensating restore of the rows. Or record an "intent" row and reconcile it at startup.

## 6. nit: the Changes tab says "This version matches the current document" when it does not

- File: `apps/web/src/history/HistoryDrawer.tsx:68`, `apps/server/src/services/text-diff.ts:4-11`.
- Case 1: `nothing` ignores `diff.truncated`. A truncated diff (`added = removed = 0`) with no
  image changes shows "matches the current document", directly above "Too many changes to show
  line by line" and "restoring adds 0 and removes 0 lines".
- Case 2: `splitLines` normalises CRLF and drops the final empty line. A version that differs
  only in line endings or a trailing newline shows "matches". Restore compares bytes
  (`textChanged`), so it rewrites the file, bumps the rev and records a restore version.
- Fix: compute `nothing` as `!diff.truncated && added === 0 && removed === 0 && imageChanges.length === 0`.
  Have the server return a `textIdentical` flag (byte compare) and use it for the message.

## 7. nit: a no-op restore still adds a "before restore" version

- File: `apps/server/src/services/versions.ts:134,156-157`.
- `before` is recorded before the code knows whether anything changes. On the
  `!textChanged && images.length === 0` path the transaction still commits.
- Scenario: the user restores an older version whose content equals the current document, while
  the newest version differs (for example an export of other content). A new auto "before
  restore" row is added and the response is `changed: false`.
- Fix: work out `textChanged` and the image list first. Record `before` only when something
  will change. Or throw a sentinel to roll back the no-op case.

## 8. nit: dedupe compares only against the newest version, and drops a manual label

- File: `apps/server/src/services/manifest.ts:96-99`.
- Case 1: a `conflict` row (manifest_sha null) or a lossy import row becomes `latest`. The next
  idle or auto version then always inserts a duplicate of the previous content.
- Case 2: `POST /versions {kind:'manual', label:'Before review'}` right after an idle auto version
  of the same content returns `created: false` with the auto row. The user's manual label is
  silently discarded, and the timeline shows no named version.
  - The UI sends no label today, so only API callers hit this.
- Case 3 (lossy docs): two different byte sequences can decode to the same lossy string, so
  they get the same manifest. Dedupe then returns a row whose `md_sha` is other bytes, and an
  Undo from it writes those bytes.
- Fix:
  - Dedupe against the newest version that has a non-null manifest.
  - For `manual` with a label, either always insert or update the label.
  - Hash the raw-bytes sha into the manifest for lossy docs, or compare `md_sha` as well.

## 9. nit: the Undo banner can land on the wrong document

- File: `apps/web/src/App.tsx:79-86`.
- `onRestored` closes over the restore's session. If the active doc changes while the restore
  request is in flight (hash change, browser Back), the `activeId` effect clears `restored`.
  Then the late `.then` calls `setRestored({undoVersionId})` for the old doc's version.
- Result: the new document shows "Restored the version from …". Undo then calls
  `restoreVersion(newDocId, oldVersionId)` and gets a 404 toast.
- Fix: carry the docId in `restored` and ignore it (or the late result) when it differs from `activeId`.

## Resolution (applied after review, before the PR)

- 1 fixed: the editor is read-only while a restore or Undo runs (`Editor readOnly`), the drawer cannot close mid-restore, and a `changed: false` result no longer remounts the editor.
- 2 fixed: the "before restore" snapshot also covers every image the target draws (`extraImages`), so Undo puts back layers the current text no longer shows. Test added.
- 3 fixed: detail and restore share `restorableImages`; the preview lists only changes restore applies. Test added.
- 4 fixed: Myers updates `v` in place and keeps only the window each step reads (O(D²)), `MAX_EDITS` 2000.
- 5 accepted: file written before COMMIT, same as `saveDoc`.
- 6 fixed: "matches current" needs an untruncated diff and a manifest.
- 7 fixed: a no-op restore records nothing; `undoVersionId` is the target itself. Test added.
- 8 case 1 fixed (`newestSnapshot` skips manifest-less rows, test added). Cases 2 and 3 deferred: the UI sends no label, and lossy docs are rare; noted in DECISIONS follow-ups.
- 9 fixed: `runRestore` drops a result whose doc is no longer active.
