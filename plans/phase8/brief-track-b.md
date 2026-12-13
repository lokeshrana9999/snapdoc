# Astra brief: Track B, the demo film (agent-demo-film, steps 1–3)

Make snapdoc's 2-minute submission video with the `agent-demo-film` pipeline. The pipeline is in `C:\Users\lokes\.claude\skills\agent-demo-film\`. Read its `SKILL.md`, the `references/` for each step you run, and the `examples/` closer to this request (`samatva-support`, a narrated product walkthrough).

You're in a worktree of the repo (branch `claude/phase8`, dependencies installed). `plans/phase8/plan.md` is the overall plan; see Track B and the "2-minute demo video" outline. There's an older `film/` folder with `record-product-use.ts`, a Playwright product recording; reuse what helps.

## the owner's rules for this run

- **Do every step yourself.** The skill routes work to Sonnet, Haiku and Opus subagents: ignore that, and do the fact sheet, frame checks, script and all later steps yourself.
  - The one exception is the **independent review of the finished video**, which Neon does later. Not you.
- **Lead story: the AI features.**
  - Write with AI at the cursor, with the review card, Accept, and one-step undo.
  - Selection transforms behind the same card.
  - AI process maps.
  - Local OCR redaction suggestions.
  - All of it behind one `AiPort`, with recorded demo replies.

  Then export and proof as the closing beat.
- **The owner reads a voice-over to camera** (webcam and mic) in one sitting, in the morning. Write in his voice: first person, plain spoken words, about 150 words a minute, about 2:00 in total. No marketing language and no AI tells.

## what to do now (steps 1–3 only)

1. **Prep.**
   - Write `film/phase8/facts.md` from the repo, every fact with its source file.
   - Write `film/phase8/outline.md` from the plan's video table: sections with target seconds, what's on screen, the footage each needs, the facts list and the "not claiming" list.
2. **Capture real footage.**
   - Build the app. Run it on port 3012 with a fresh `DATA_DIR` under `film/phase8/.data`. Use `AI_ADAPTER=fake` for the AI shots and real local OCR on sample 03.
   - Record Playwright takes per section, at 1920×1080 or 1440×900 to suit the film. Each take logs its marks with timestamps, as `references/capture.md` says.
   - Record the terminal `npm run verify` take, or a recorded table if that's too long, saying which.
   - Then check the frames of every take yourself: is the right thing on screen, and are there no secrets, no real personal data and no error states?
   - Stop the server when you're done.
3. **Script.** Write `film/phase8/script.md`, the dialogue only, in `## N. title` sections matching the outline. Also write `film/phase8/recording-guide.md`: the setup (OBS or the Camera app, framing, light, mic), how to handle retakes, and where to save the file (`film/phase8/raw/`).

**Stop after step 3.** Steps 4–8 (record, cut, cue plan, build, verify) come later, after the owner records.

## housekeeping

Add `film/phase8/raw/`, `film/phase8/.data/` and the large take media to `.gitignore`. Commit the text files (facts, outline, script, recording guide, capture scripts, marks) as `Phase 8: film prep, capture and script`. No push and no destructive git. Don't touch the repo's `data/` or other worktrees.

## final reply

- the outline table;
- the takes captured, with their durations and anything you couldn't capture;
- the script's word count and estimated time;
- what the owner needs to do next.
