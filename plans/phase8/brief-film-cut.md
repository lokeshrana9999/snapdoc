# Astra brief: film steps 5–6, cut the voice-over and write the cue plan

The owner recorded the voice-over: `film/phase8/raw/morning-01.m4a`. It's **audio only** (AAC, 16 kHz mono, 2:10.6), with **no webcam**. Treat the original at `C:\Users\lokes\Documents\Sound Recordings\Recording (2).m4a` as read-only, and work from the copy.

Carry on the `agent-demo-film` pipeline (`C:\Users\lokes\.claude\skills\agent-demo-film\`). Read `references/cut.md` and the cue-plan parts of `SKILL.md` and `examples/samatva-support/`. As before, **do every step yourself**: no Sonnet or Haiku subagents. The script he read is `film/phase8/script.md`.

## steps

1. **Transcribe locally:** `npx hyperframes transcribe film/phase8/raw/morning-01.m4a --engine parakeet`. If parakeet fails on Windows, use the fallback in `references/cut.md` and say so.
2. **Words:** run `scripts/words.py` to get numbered words trimmed to real silences.
3. **Edit list.**
   - Write `film/phase8/edl.json`, which keeps the last complete version of every repeated or restarted line and drops fillers and false starts.
   - Flag any line that says something `facts.md` doesn't support, or that differs from the script in meaning.
   - Don't ask the owner about routine retakes; keep the last complete one. List any real meaning change or unsupported claim in the cue plan as a decision.
4. **No webcam,** so skip the crop and blur steps. Adapt `cut.py` (or its call) so it produces `vo.wav` and `timeline.json` without a camera track. Note what you changed.
5. **Cue plan.** For each section, work out the subtitles, the cues (which visual lands on which word, with its take and time) and the flashes yourself. Then run `scripts/cues.py cut` until it reports 0 errors, merging into `film/phase8/film.json`.
6. Write `film/phase8/CUE-plan.md` in the shape of `examples/samatva-support/CUE-plan.md`:
   - the section layout: full-frame screen footage, since there's no webcam;
   - line-by-line visuals;
   - the audio edits made;
   - the decisions only the owner can make.

## known footage gaps to plan for

- **"All 22 proof suites passed"** needs a clean verify take. The current proof take shows 21/22 from a run that competed with another verify run. Cue it to a placeholder named `proof-clean`. The orchestrator reruns verify alone and you re-capture that take before the build.
- **"The map lives right in the Markdown file"** needs the saved map source (`takes/maps/map.md`) on screen, eg the Markdown file view.

## stop after step 6

The build and verify come next, in a separate run. Commit the text outputs (`edl.json`, `timeline.json`, the cue files, `film.json`, `CUE-plan.md`) as `Phase 8: voice-over cut and cue plan`. Keep the audio and video outputs gitignored. No push and no destructive git.

## final reply

- the cut length;
- how many retakes or fillers were dropped;
- any flagged lines;
- the cue plan's section table;
- the owner decisions, if any.
