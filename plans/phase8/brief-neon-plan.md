# Neon brief: plan phase 8 (hardening and submission) for snapdoc

You're planning, not building. Write the plan to `plans/phase8/plan.md` in this worktree (branch `claude/phase8`, from main). Save partial work as you go, and commit it as `Phase 8: plan`. Don't change anything else.

## context to read

- `assignment/ASSIGNMENT.md`: the brief, the deliverables and the deadline.
- `plans/phases.md`: phase 8 and GitHub issue #9.
- `plans/ambitious-plan.md`, especially section 9 (README outline, one-page note outline, demo script) and the P2 list.
- `README.md`, `docs/product/*/document.md` and `plans/` as they stand today.
- `C:\Users\lokes\.claude\skills\agent-demo-film\SKILL.md` and its `references/` and `examples/`: the video pipeline.

## fixed facts and decisions (don't reopen these)

- **Time.** It's 2026-12-13 23:45 IST. The Google Form must be submitted by **Mon 2026-12-14 15:00 IST**. Plan for done by about 13:00, leaving a buffer.
- **Repo.** `lokeshrana9999/snapdoc` is private today and will be made public once a secret and privacy scan of the full git history is clean.
- **Owner's choices:**
  1. **Lead story** for the note and video: the **AI features**. That means Write with AI at the cursor, selection transforms (Rewrite, Shorten, Fix grammar, Turn into steps) behind a review card, AI process maps and OCR redaction suggestions, all behind `AiPort`, with recorded fake replies and the safety validators.
  2. **No hosted demo.** Instead, include clear instructions so an AI coding agent (eg Claude Code or Codex) can set up the AI features locally: the Claude CLI adapter, the `fake` demo adapter, the env vars and the checks. Put them in the README and in an agent instruction file in the repo.
  3. **Keep `plans/` and the `.claude/` agent files in the repo.** The note describes honestly how AI agents were used (planning, implementation, review, docs, blind testing), with the models and the human checkpoints.
  4. **Video:** the owner records a voice-over (webcam and mic) reading a script. It's built with the `agent-demo-film` pipeline, about 2 minutes.
- **Who does what** (the owner's rules):
  - **Planning:** you (Neon).
  - **Video:** Astra 6.3 (`gpt-6.3-astra` via codex) runs the whole `agent-demo-film` pipeline itself, ignoring the skill's model routing to Sonnet, Haiku and Opus. The one exception is an **independent review of the finished video by Neon**. The owner approves the script, then records, then approves the cue plan.
  - **Small connecting actions:** Claude, the orchestrator in the main session. That covers making the repo public, filling the Google Form (the owner presses Submit), merging PRs, restarting the app, launching agents and checking their results.
  - **Other build work:** README, `docs/ARCHITECTURE.md`, `docs/EXTENDING.md`, the one-page note, the agent setup instructions, the stranger test (fresh clone to PDF in under 5 minutes, following only the README), and optional P2 items. Assign each to **Astra 6.3** or **Neon**, and say why. Tasks that don't share files can run in parallel in separate git worktrees.
- **Owner-only steps:** approving the script; recording the voice-over; approving the cue plan; uploading the video (YouTube unlisted or Loom) and giving the link; pressing Submit on the form.

## what the plan must contain

1. **Timeline:** a table of steps with start and end times (IST), owner (model or person), inputs, outputs (files or PRs), and what "done" means for each.
2. **The owner's checkpoints** with clock times. Batch them so the owner is interrupted as few times as possible. The script must be ready for approval early in the morning.
3. **Dependencies and parallel tracks.** Show which steps run in parallel and which wait. Draw one small ASCII diagram.
4. **Gates:** the tests each code change must pass before merge (`npm run typecheck`, `npm test`, `npm run build`, `npm run test:product-docs`, `npm run verify`), and the stranger-test pass criteria.
5. **Content outlines:**
   - the README (per section 9, plus the AI setup for agents);
   - the one-page note, with AI as the lead and the six decisions (re-pick them if the AI story calls for it);
   - the 2-minute video, as sections with seconds, what's on screen, and real footage per section (Playwright captures of the app with `AI_ADAPTER=fake`);
   - the submission doc (all links).
6. **Google Form.** You can't open it; it's https://forms.gle/aAEq4ydcrUPFrNae7. List the answers you expect it to need, and which come from where.
7. **Risks and fallbacks,** eg the video isn't ready by 13:00 (fallback: a silent captioned cut with the same footage), a quota runs out, or the stranger test fails.
8. **What's cut,** the P2 items left out, and why.

Keep it under about 200 lines. Your final reply is the plan's summary: the timeline table and the owner's checkpoints.
