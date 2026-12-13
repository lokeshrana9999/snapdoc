# Writing with AI review

Locations refer to the branch before review. Inspected the five desktop captures. Streaming keeps provisional Markdown inert, ready renders a clear heading and numbered list, transform distinguishes both versions, and timeout gives a recovery action. The empty composer has two unrelated messages competing with the instruction.

## P1 · Summary guidance leaks into Write here
apps/web/src/editor/ai/AiCard.tsx:289 renders the unavailable summary reason below the active instruction. On a blank page this tells the writer to supply document text even though a prompt alone works.

**Fixed in `f5c6641`.** Attached the reason to the disabled Summarise option. Browser case 1 checks the visible copy and option description.

## P1 · Premature validation
apps/web/src/editor/ai/AiCard.tsx:248 displays an error immediately on opening an untouched composer. Generate is disabled without a programmatically associated reason.

**Fixed in `f5c6641`.** Generate carries the empty instruction reason while disabled. Browser case 1 checks both states.

## P0 · Composer survives a new destination
apps/web/src/editor/ai/AiCard.tsx:193 reuses local directions and inspection state despite resetting the ref. Type a private instruction, move the caret and invoke the toolbar again. The new site can submit the previous prompt.

**Fixed in `f5c6641`.** Keyed Composer by session. Browser case 18 changes destination and verifies both prompt and disclosure reset.

## P0 · Accept remains live during restore
apps/web/src/editor/Editor.tsx:186 keeps the review bound when the editor becomes read-only. A ready draft can still dispatch a programmatic replacement during history restore before document identity changes.

**Fixed in `f5c6641`.** Detached the controller during restore and guarded Accept on the live view. The controller test verifies zero edits.

## P0 · Unbounded client preview
apps/web/src/ai/aiClient.ts:169 forwards every parsed delta. A faulty stream can send two 300-unit inline chunks or a padded terminal over 400 units and bypass the raw limit. An unterminated frame also grows without bound.

**Fixed in `f5c6641`.** Bounded frames, raw deltas and final replies before publication. Client tests include malformed Unicode, padded output and incomplete frames.

## P0 · Lossy Markdown acceptance
packages/markdown/src/writing.ts:10 validates after trimming indentation and relies on the first ordered marker. Four spaces before a code line become prose and a second item numbered 9 becomes item 2 before fidelity checks. Both should fail closed.

**Fixed in `f5c6641`.** Rejected leading code indentation and nonsequential markers in the shared validator. Added three codec rejection cases.

## P0 · Silent worker never settles
apps/web/src/editor/ai/insertion.ts:108 terminates on abort and explicit errors but has no deadline. If the worker stalls after postMessage, writing remains active indefinitely after the server finishes.

**Fixed in `f5c6641`.** Added a 15-second deadline and one cleanup path. Tests cover silence, error, messageerror, cloning failure and stale cancellation.

## P1 · Keyboard focus disappears on recovery
apps/web/src/editor/ai/AiCard.tsx:119 only moves focus for running and ready. Activating Stop or receiving a timeout removes the focused button and leaves focus on the document body. Escape and Retry are then out of reach from the card.

**Fixed in `f5c6641`.** Focus moves to the first enabled action when focus belonged to the card. Browser cases 8 and 12 verify Retry.

## P1 · Narrow targets depend on pointer detection
apps/web/src/editor/ai/ai.css:94 covers card controls but misses the AI toolbar and transform menu on a 390 px fine-pointer viewport. The toolbar action stays 32 px tall and enabled menu rows 36 px.

**Fixed in `f5c6641`.** Applied narrow-width minimums to toolbar, slash and menu actions. Case 14 measures targets. A separate fine-pointer Chromium check measured 44 px heights.

## P2 · Examples interrupt typing
apps/web/src/editor/ai/AiCard.tsx:292 leaves focus on the example button. Choosing Draft a step and immediately typing fails to complete the prompt.

**Fixed in `f5c6641`.** Returned focus to the instruction after choosing a starter. Case 1 types immediately after choosing it.

## P1 · Keyboard gate starts before the map is interactive
apps/server/test/e2e/flow-editor.e2e-suite.ts:860 waits for Saved and a visible editor. Those can precede the lazy canvas. Tab can then pass the static drawing before the first node exists, as seen in the reduced-motion verification failure. This pre-existing test setup gap needs the interactive map precondition while retaining the complete keyboard sequence.

**Fixed in `f5c6641`.** Required the interactive map layer before keyboard traversal. Both motion variants passed in the second full verification.

## Review coverage

Reviewed origin/main...cf8ee5e excluding plans. The slash and Cancel assertions changed with the retired behaviours. The pending terminal frame, transport failure and stale focus assertions track the plan. No reduced performance thresholds found. Added browser, stream and codec checks for the gaps above. Checked history boundaries, sticky invalidation across appended transactions, attempt and identity checks, whole-document equality, context exclusions, budget order and limits, static prompt isolation, fake matching, route translation, service admission and AiPort use. Checked review subscriptions, reduced motion, status and alert paths against the browser and perf suites.

Re-inspected all five captures after regeneration. The empty instruction has a clear focus ring and no premature messages. Other captures preserve the review hierarchy and actions. SHA-256 comparisons matched across both verification runs.
