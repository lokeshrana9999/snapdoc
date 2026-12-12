# Progress 7.5c (issue #24)

- shared Trace tokens (colours, type, buttons, inputs, chips, focus, motion), Icon set + Logo, Inter 500/700, motion suite wiring, agent rules: 2260a4b
- menus slice (slash menu icons/rows, flow chooser, 390 px fit): 0d524de
- history slice (drawer, word-level del/ins, image mark chips, hasUnsavedChanges warning, focus return): c0717b4
- exports slice (tray card, status chips, one live announcement, dock under 768 px, kept out of typing path): 5fb21fe
- annotator slice (light studio, registry-order toolbar card, handles, candidate chips, parity/compositor/redact green): 53b57dc
- shell slice (header, popovers, outline rail with numbers and thumbs, 55% active line, e2e 26/26): 85cd69f
- lead wiring (hasUnsavedChanges, tray title, SaveIndicator icon+verb, toast placement): fd56e57
- AI review slice (proposal card with verb header, del/ins, segmented Original/Proposed): d808b38
- motion suite (23 tests; traces drag p95 16.8 ms, reversal 16.7, drawer+OCR 16.7, 0 long tasks): d09febf
- surface slice (prose scale, capture lift + 30 px note folding at 1000 px, code/tables pan, map block header): 0b208c4
- integration fixes (header wrap at 390, review timing aria-hidden, one ready announcement): c920b1a
- gate at c920b1a: npm run typecheck exit 0; npm test exit 0 (2,009); npm run verify exit 0 (18/18 PASS, motion 138 s)
