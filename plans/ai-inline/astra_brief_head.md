# Brief for Astra: review and refine snapdoc's inline AI plan

Do not read any files or run any commands; you cannot, and everything you need is inlined below. Write your answer as one markdown document and nothing else.

## Context

snapdoc is a take-home for a Full Stack Developer role at Trupeer: a Typora-style markdown editor (Tiptap v3, own mdast <-> ProseMirror codec), a non-destructive screenshot editor, and deterministic 4K PDF export. Phases 0-2 are merged; phases 3-4 (PDF, export queue, proof suite) are being built now and always come first. Today is Sat 2026-12-12; submission is due Mon 2026-12-14 15:00. The reviewer judges product craft, reliability and engineering judgment over feature count. The next interview round is a live pairing session on this repo adding a small change with AI tools.

The candidate approved the plan below (inline AI in the markdown editor only, powered by the local Claude CLI, slotted between phases 5 and 6, after `p0-complete`). Screenshot AI is parked by the candidate; do not bring it back.

## Your task

1. Review the plan critically: wrong assumptions, gaps, risky pieces, things that will not work with Tiptap v3 / ProseMirror or with the verified CLI facts, places where complexity is higher than the value.
2. Then refine it to be **more ambitious in product value without much more complexity or development overhead**. The ship line is about 4.75 agent-assisted hours today; the refined ship line may grow by at most about 1 hour, and anything bigger goes below the line. Good ambition here means: ideas that reuse what the plan already builds (the port, the streaming card, the inline diff, the codec, the existing save/version machinery) to deliver noticeably more for the user or the reviewer. Prefer one sharp, demoable idea over many small ones. Remove or simplify anything that does not earn its hours.
3. Keep every hard constraint: no keys or paid APIs; AI only through the local CLI or a user-built shim; nothing written to the document without Accept; one Ctrl+Z per AI change; the PDF path never imports AI; core app unchanged when no agent is available; no shell, prompt text only on stdin.

## Output format

- Section A, "Review": numbered findings, each with severity (blocker / important / minor), the problem, and the fix. Mark anything you are unsure about as unverified.
- Section B, "What changed and why": a short table of additions, cuts and simplifications with hour deltas.
- Section C, "Refined plan": the complete refined plan, same section structure as the current plan, ready to replace it. Keep it concrete (files, interfaces, argv, UX states, hours). Keep the candidate's recorded decisions.

---

