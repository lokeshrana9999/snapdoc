# Phase 6 review (43f8856..HEAD)

Reviewed by reading the diff and surrounding code; no tests were run.

## 1. Card pattern fails open when the number is followed by more digits on the same line (HIGH)

- Where: apps/server/src/services/redact/patterns.ts:105-111 (card pattern), together with the match loop at :136-150.
- Problem: `\b\d(?:[ -]?\d){12,18}\b` is greedy. When the card is followed on the same OCR line by a short number (expiry, CVV), the regex takes up to 19 digits. Luhn then fails on the over-long run, `check` returns `'reject'`, and `re.exec` carries on *after* the rejected match. Shorter prefixes or other alignments are never tried, so the real 16-digit card is never suggested.
- Scenario: OCR line `4242 4242 4242 4242 12/34`. The match is the 18 digits `424242424242424212`, ending at the `\b` before `/`. Luhn sum = 84, so it is rejected and the card is missed. `4242 4242 4242 4242 123` (CVV) fails the same way: 19 digits, Luhn fails. A card printed with its expiry or CVV next to it is the usual layout.
- Fix: when a card candidate fails Luhn, try the 13-19-digit windows inside it, longest first, on 4-digit group boundaries first. Alternatively, match digit groups with a non-greedy or bounded pattern, then validate sub-runs. Or, on reject, set `re.lastIndex = m.index + 1` so the scan keeps going from inside the match. Add tests for card+expiry and card+CVV lines.

## 2. Tesseract adapter can start a new worker after close(), so shutdown can hang (MEDIUM)

- Where: apps/server/src/adapters/ocr-tesseract.ts:187-216 (`run`) and :218-221 (`close`).
- Problem: `closed` is checked only when a request is accepted. Requests already queued on `this.chain` call `run` after `close()` and `run` calls `this.start()`, which creates a new worker that nothing will terminate. A live worker_thread keeps the event loop alive.
- Scenario: two suggest requests are queued and the server shuts down (app.close, test teardown). onClose calls `ocr.close()`, which terminates the current worker. The running job rejects, the next queued `run` starts a fresh tesseract worker, and that worker is leaked: the process does not exit, or the tests hang.
- Fix: in `run`, `if (this.closed) throw new OcrError('unavailable', ...)` before `start()`. In `start()`, refuse when closed.

## 3. stop() can wait forever on a worker that never finishes starting, wedging the queue for good (MEDIUM)

- Where: apps/server/src/adapters/ocr-tesseract.ts:181-185 (`stop`), called from the catch at :204-207 before `pending--` in `finally`.
- Problem: `await worker.then((w) => w.terminate())` waits for the `createWorker` promise to settle. That promise settles only through messages from the worker thread. Suppose the thread dies or hangs during load (a wasm abort, OOM, a corrupt cache file in ocr-cache). The 60 s deadline fires, then `stop()` never resolves, so `finally` never runs: `pending` is never decremented and `this.chain` never settles. After that, every request either waits forever or gets `busy` once `pending > maxQueued`, until the process restarts. This contradicts the file's own promise that "a wedged worker never blocks later requests".
- Fix: do not await the start promise in `stop()`. Fire-and-forget the terminate (`worker.then((w) => w.terminate()).catch(noop)`), or race it against a short timeout. Decrement `pending` before the cleanup await.

## 4. Lowercase or single-case tokens are never suggested as secrets (LOW)

- Where: apps/server/src/services/redact/patterns.ts:89-98.
- Problem: the generic token pattern requires upper and lower case and a digit. The `prefix_tail` pattern allows only a single lowercase prefix segment, and its `\b` fails inside `a_b_...` because `_` is a word character. Lowercase hex tokens (40-char hex API keys, `ghp`-less PATs, session ids) are missed, and so are multi-segment names such as `prod_db_password_9f8e7d6c5b4a`. The prefix `[A-Za-z][A-Za-z0-9]*` cannot span `prod_db`, and no `\b` sits before `db`.
- Scenario: a screenshot showing `API key: 3f9a0c1e5b7d2a4c6e8f0a1b3c5d7e9f01234567` gets no suggestion. The file's stated policy is "lean towards matching".
- Fix: also accept long (32+) runs of hex or of mixed letters and digits. Let the named-secret prefix allow `_` segments, e.g. `\b[A-Za-z][A-Za-z0-9_]*?_(?:secret|key|token|pass|password|pwd)_...`. This stays linear: the lazy class is bounded by the literal keyword.

## 5. Overlap merge in toSuggestions can leave overlapping boxes (LOW)

- Where: apps/server/src/services/redact/patterns.ts:162-178.
- Problem: the loop walks `merged` once, from the end. After it merges entry `i`, the box grows, but entries with a higher index were already compared against the smaller box and are not looked at again.
- Scenario: `merged = [P, Q]`, where a new box N overlaps P but not Q, and `union(N, P)` overlaps Q. Q (index 1) is checked first and skipped; then P merges and the grown box now overlaps Q, which is never rechecked. Two stacked boxes are emitted. The result is cosmetic (two blur boxes); nothing is uncovered.
- Fix: repeat the scan until no merge happens (`while (changed)`).

## 6. Undoing an accepted suggestion does not restore it to the list (LOW)

- Where: apps/web/src/annotate/store.ts:288-298 (`acceptSuggestions`).
- Problem: accepting removes the suggestion from `redaction.suggestions` outside history. Undo removes the blur item, but the panel still says "All N suggestions handled", the dashed box is gone, and the value is unblurred with no prompt.
- Scenario: the user clicks "Blur all", presses Ctrl+Z to check the original, then saves. The PII is visible and the panel says everything was handled.
- Fix: keep accepted suggestions in state with the item id they created. Show a suggestion as pending again when its item is no longer in `history.present.items`. This is a derived selector, so no history coupling is needed.

## 7. Step colour cannot be changed from the Inspector; adding a tool still needs Inspector edits (LOW, extensibility)

- Where: apps/web/src/annotate/Inspector.tsx:19-36 (`colorOf` and `withColor` special-case `item.type === 'text'` for a top-level `color`).
- Problem: `step` stores `color` at top level like text, but `colorOf(step)` returns `undefined`. When a step is selected the Colour section is hidden, and the only way to recolour it is a preset. Any future tool with top-level `color` or `size` hits the same gap, which breaks "one file + one index line".
- Fix: add optional `getColor`/`setColor` (or `restyle({ color })` with partial style) to ToolDef, and have the Inspector use those instead of type checks.

## 8. Suggestion overlay is not clipped to the crop window (LOW)

- Where: apps/web/src/annotate/Stage.tsx:170-174.
- Problem: the suggestions Layer has no `clipX/Y/W/H`, unlike the content layer, while the boxes are in original-image coordinates. On a cropped layer, suggestions outside the crop are drawn over the empty canvas area outside the image, and "Blur all" adds invisible blur items outside the crop.
- Fix: clip the layer to `win` as the content layer does, and/or filter out suggestions that do not intersect `layer.crop`.

## 9. Redaction route has no local-origin guard (LOW)

- Where: apps/server/src/routes/redactions.ts:5-8.
- Problem: this is a bodiless POST, so any web page can send it cross-site as a "simple" request without a preflight. Each call costs up to 60 s of tesseract CPU. The page cannot read the answer, so nothing leaks, but it is a cheap local CPU DoS that the AI routes guard against with `aiGuard`.
- Fix: reuse `aiGuard` (or a general local-only hook) as `onRequest` for this route.

## 10. Server cache key can disagree with the bytes that were OCR'd (LOW)

- Where: apps/server/src/services/redact/suggest.ts:50-63.
- Problem: `info.sha256` comes from `requireImage`, and the bytes are read later by `readAsync`. For a non-content-addressed name (the file is replaced on disk), the suggestions for the new bytes get cached and returned under the old sha. The client's sha check then passes for the wrong pixels.
- Fix: hash the bytes actually read (or have `readAsync` return the sha) and key the cache and response on that.

## Checked and fine

- Matched text never leaves the server: responses carry kind and box only, ids are built from kind and box, and errors do not include OCR text.
- ReDoS: every pattern is bounded or linear per start position. The email local-part is at worst quadratic in line length, which is harmless for OCR lines.
- The tesseract queue bound (`pending > maxQueued`) matches its doc.
- The in-flight promise has a rejection handler, so there is no unhandled rejection.
- Fail-closed for blur moved to `blur.failClosed` with the same behaviour.
- The registry rejects duplicate and reserved hotkeys.
- Konva hit area for spotlight is its box only, so items under the veil stay selectable.
- `addItems` is one undo step.

Verdict: one high-severity fail-open (cards next to an expiry or CVV are never suggested) and two worker-lifecycle bugs in the tesseract adapter should be fixed before merge; the rest are low.
