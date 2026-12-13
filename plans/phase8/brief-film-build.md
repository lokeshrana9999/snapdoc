# Astra brief: film steps 7–8, build and verify the demo film

Continue the `agent-demo-film` pipeline (`C:\Users\lokes\.claude\skills\agent-demo-film\`). Read `references/hyperframes.md`, `references/verify.md` and `assets/build_film.py`.

As before, do every step yourself, with no subagents. An independent review by Neon comes after you, so you don't do one.

The cue plan `film/phase8/CUE-plan.md` is **approved**: build to it.

## the proof take (unblocked)

A clean, isolated verify run passed **22/22 suites (27/27 brief lines, 20.7 min)**. It finished at 2026-12-14 00:46 IST, with no competing run, on the same application code as main.

Its logs are in `film/phase8/proof-clean/`:
- `verify-table.md`, the full table;
- `load.log`, with 20/20 forced exports done, 0 failed, in 12.5 s, and 61 concurrent saves at p95 52.7 ms.

Capture `proof-clean` from these files. Show the real table, eg a rendered or terminal view of `verify-table.md` that scrolls to the load row, with the `PASS` column readable. Copy text by script, never retype it. Replace both placeholder cues with measured marks. Don't use the old 21/22 take anywhere.

## build

1. Copy `build_film.py` into `film/phase8/` and build from `film.json`. Render an animatic first if the timing is in doubt. Then put the real footage on each section, cut to the cue times, with no webcam:
   - full-frame takes;
   - the `map.md` source view;
   - the AiPort code view from `apps/server/src/ports.ts`;
   - the closing repo card with `https://github.com/lokeshrana9999/snapdoc` and `npm install && npm start`.
2. Subtitles and flashes follow the cue plan.
3. **Audio:** your cut `vo.wav`. If the level is low (it was recorded at 16 kHz mono), normalise it to about −16 LUFS, with no other processing.

## verify (steps in `references/verify.md`)

1. Run `npx hyperframes check --json` until it reports 0 errors.
2. Take a snapshot at every cue time (`cues.json`), and check each frame yourself against the cue plan. Look for leaked secrets or personal data, unreadable text, and subtitles that cover the active control.
3. Compare the on-screen text with its sources by script.
4. Render:
   - `film/phase8/out/snapdoc-demo.mp4` (1080p master);
   - `film/phase8/out/snapdoc-demo-720.mp4` (review copy).

Keep the media gitignored. Commit the build sources, check outputs and frame-review notes as `Phase 8: build and verify demo film`. No push and no destructive git.

## final reply

- the final duration and file sizes;
- the check results;
- every frame issue you found and fixed;
- anything left that a reviewer should look at.
