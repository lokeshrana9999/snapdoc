# Neon brief: independent review of the snapdoc demo film

Astra built the 1:34 submission video for snapdoc, a local-first markdown and screenshot editor with AI writing, process maps, OCR redaction and PDF export. You didn't build it. Review it as a demanding outside reviewer would, before it's sent to a hiring team.

## the film

- `film/phase8/out/snapdoc-demo.mp4` (1080p master) and `film/phase8/out/snapdoc-demo-720.mp4`.
- What it should be: `film/phase8/CUE-plan.md` (the approved plan), `film/phase8/script.md`, `film/phase8/facts.md` (claims and their sources, plus a "not claiming" list), and `film/phase8/proof-clean/` (the verify run the proof shot uses).
- Astra's own checks: `film/phase8/frame-review.md`, `film/phase8/check.json` and `film/phase8/delivery-check.txt`. Read them, but don't trust them. Form your own view first.

## how to review

1. **Watch the video** if your tools can. Either way, extract frames with ffmpeg:
   - every 0.5 s: `ffmpeg -i film/phase8/out/snapdoc-demo.mp4 -vf fps=2 film/phase8/review/f_%04d.png`;
   - one frame at each cue time in `film/phase8/cues.json`.

   Look at them.
2. **Check the audio:** level and clipping with `ffmpeg -af ebur128` or `volumedetect`, any gaps or cut glitches between kept words (check against `timeline.json`), and sync of subtitles to the words.

## what to judge

| area | check |
|---|---|
| Truth | Every on-screen claim and number matches `facts.md` and `proof-clean/`. Nothing on the "not claiming" list appears. |
| Privacy | No real secrets, personal data, local paths or account ids in any frame. Sample data must be visibly synthetic or covered. |
| Timing | Each visual lands on the word that names it. Nothing important is on screen too briefly to read. Astra flagged the reading pace around `map.md`, crop and reset, the proof detail, and AiPort. |
| Readability | Text big enough at 720p, subtitles not covering the control being shown, nothing clipped, no visual glitches or black frames. |
| Story | Does it make a viewer want to try it? Is the AI-review idea clear in the first 30 s? Is the ending clear: repo and how to run it? |
| Technical | Duration, resolution, frame rate, file size, and that it plays in a browser (H.264/AAC, faststart). |

## output

Write `plans/phase8/video-review.md` as you go:
- a verdict: **PASS**, **PASS WITH FIXES** or **FAIL**;
- a table of issues with timestamp, severity (blocker, should fix, nice to have), what you see, and the exact fix;
- what works well, in 3 lines.

Commit only that file and the review frames list (not the PNGs; add `film/phase8/review/` to `.gitignore`) as `Phase 8: independent video review`. Don't edit the film. No push and no destructive git.

## final reply

The verdict and the issue table.
