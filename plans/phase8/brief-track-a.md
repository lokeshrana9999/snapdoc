# Neon brief: Track A, the submission docs

You wrote `plans/phase8/plan.md`. Now carry out **Track A** from it in this worktree (branch `claude/p8-docs`, dependencies installed). Write these seven files to the plan's content outlines:

| file | what it is |
|---|---|
| `README.md` | rewritten |
| `AGENTS.md` | the local AI setup for coding agents and humans |
| `CLAUDE.md` | a short pointer to `AGENTS.md` |
| `docs/ARCHITECTURE.md` | |
| `docs/EXTENDING.md` | |
| `docs/NOTE.md` | the one-page note, with the AI features as the lead story |
| `docs/SUBMISSION.md` | every link |

## rules

- **Every command, env var, path and number must be true for the current code.** Check each one by reading the code or running it.
  - Run the AI setup commands you document (`AI_ADAPTER=fake`, and `GET /api/ai/status`) against a server on a spare port (eg 3020) with a throwaway `DATA_DIR`. Stop that server when you're done.
  - Take the numbers from a fresh `npm run verify` and load run, not from memory.
- **The video URL stays `[CP3]`.** The owner fills it in later. No other placeholders.
- **Style.** Plain, short sentences, no marketing words. The note fits on one page.
- **Section 6 of the note** ("how AI agents were used") is honest and specific:
  - the main session (Claude Opus) orchestrated, merged and checked results;
  - Astra (`gpt-6.3-astra` via codex) planned and implemented the AI writing work, reviewed it, ran the blind browser test and fixed what it found;
  - Sol (`gpt-6.2-sol`) implemented AI writing phases 1–3;
  - Neon (`gemini-4-neon-high`) did perf review, docs rewrites, this plan and the gate audits;
  - the owner set direction and approved at checkpoints.

  Name `plans/` as the trail of briefs, plans, reviews and run records.
- If the README changes in-product behaviour text or screenshots under `docs/product/`, regenerate them. Prefer not to touch `docs/product/`.

## gate

Run `npm run typecheck`, `npm test`, `npm run build`, `npm run test:product-docs`, `npm run verify`. Record each run in `plans/phase8/progress-a.md`: command, exit code, passed, failed, commit, log path. Fix causes; never weaken a test.

Commit as `Phase 8: <summary>`. No `git push`, no destructive git, and don't touch `data/`.

## final reply

The files written, the numbers you used and where they came from, the gate table, and anything you couldn't verify.
