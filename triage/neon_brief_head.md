# Triage request: Trupeer take-home (Markdown & Screenshot Editor)

You are triaging an interview take-home before any code is written. Everything you need is inlined below: the assignment and the three sample markdown documents (with their image file names and sizes). Do not try to read files or run commands; answer from this brief.

Context: candidate is a full-stack developer, comfortable with TypeScript/React/Node. Deadline is 3 days (by 2026-12-14), the brief says ~1 focused day. Next round is a live pairing session on the repo, so the codebase must be easy to extend. The app must start with one command.

## What to produce

Write a triage report in markdown with these sections, in this order. Be concrete and opinionated; name libraries and versions you'd pick; no generic advice.

1. **Verdict (5 lines):** what this assignment is really testing, and the 3 things that decide pass/fail.
2. **Requirements matrix:** a table of every requirement (core + bonus), with: priority (P0/P1/P2), difficulty (S/M/L), main risk, how to verify it.
3. **Hard cases from the samples:** for each sample doc, what will break a naive implementation (page-boundary headings, tables, fenced code, 4k image, very tall image) and the specific mitigation.
4. **Architecture recommendation:** editor framework (e.g. Tiptap/ProseMirror vs Milkdown vs Lexical vs BlockNote) with markdown round-trip fidelity in mind; screenshot editor (Konva / Fabric / custom canvas) and the non-destructive data model (original image + JSON edit layer: shapes, text, blur regions, crop rect); how images and their edits are referenced from the markdown; backend + storage (e.g. Node/Fastify + SQLite + files on disk); PDF pipeline (headless Chromium via Playwright/Puppeteer vs alternatives) with how to get selectable text, no split images, no orphan headings, sharp hi-res images, and deterministic output; async export job queue with bounded concurrency for 10+ simultaneous exports (worker pool, browser reuse, job status polling or SSE). Give the tradeoff for each choice in one or two lines.
5. **The tall-image problem:** a very tall screenshot cannot fit on one page yet must not be split. State the options (scale to page height, treat as exception and slice with clear marks, etc.) and recommend one with reasoning a reviewer would accept.
6. **Determinism:** what makes two exports of the same doc differ (timestamps in PDF metadata, font loading, async image decode, IDs) and how to pin each.
7. **Version history bonus:** a cheap design that covers text and image edits, and whether it is worth doing in the time.
8. **Build plan:** ordered milestones for ~1-1.5 days, each with a done-check, P0 first. Mark what to cut if time runs short.
9. **Risks and unknowns:** top 5, each with a mitigation or a spike to run first.
10. **Submission note skeleton:** headings for the required short note (decisions/tradeoffs, what doesn't work yet).

Keep it under ~2,500 words.

---

