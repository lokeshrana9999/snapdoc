# Astra brief: make the voice-over script sound human

You wrote `film/phase8/script.md` for the snapdoc demo film. The owner (Lokesh) read it and wants it to **sound more human**: like a developer showing a friend something he built, not a narrated feature list.

Before rewriting, read:
- `C:\Users\lokes\.claude\skills\agent-demo-film\references\script.md`;
- the narrated example under `C:\Users\lokes\.claude\skills\agent-demo-film\examples\samatva-support\`;
- your `film/phase8/outline.md`, `facts.md` and `takes/SUMMARY.md`.

## what "more human" means here

- Talk the way you'd talk at a desk:
  - contractions;
  - mixed sentence lengths, some very short;
  - the odd aside ("which, honestly, was the bit I cared about most");
  - a reason before a feature ("I didn't want AI quietly rewriting my docs, so…").
- One small thread runs through it: the problem he had and why he built it this way. Each section links to the next, rather than every line being "I click X. Y happens."
- Fewer UI names read aloud. Name a control only when the viewer needs it to follow the screen.
- No marketing words, no AI tells:
  - no "seamless", "powerful" or "effortlessly";
  - no "not just X but Y";
  - no lists of three for rhythm;
  - no rhetorical questions as filler.
- Easy to say aloud in one breath per sentence. Read every line out loud in your head; if it trips, rewrite it.

## constraints (don't break these)

- **Every line must still match footage that exists** in `film/phase8/takes/`, in the same order, with the same section headings (`## N. title`) and roughly the same seconds per section. The cut lands visuals on spoken words, so if a line names something on screen, that thing must be in a take.
- **Every claim must stay true to `facts.md`**, and nothing on the "not claiming" list may slip in. Keep the line that says the demo uses recorded replies.
- **Total 270–310 words** (about 2:00 at 150 words a minute).
- **Section 5's verification lines.** Drop "the load test failed… passed separately". That failure came from two full verify runs competing on one machine; the suite is being rerun alone.
  - Write the proof beat as one line for a clean pass, eg that all 22 proof suites pass, including twenty exports under load.
  - Mark it `<!-- needs: clean 22/22 verify retake -->` so the orchestrator re-records that take.

## output

- Overwrite `film/phase8/script.md`. Keep the old version as `film/phase8/script-v1.md`.
- Update `recording-guide.md` only if the reading tips change.
- Commit as `Phase 8: warmer voice-over script`. No push, no destructive git, and don't touch other worktrees.

## final reply

Show the new script in full, then its word count and estimated time. List any line whose footage is a stretch (eg it describes a moment the take only half shows).
