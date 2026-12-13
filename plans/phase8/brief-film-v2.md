# Astra brief: film v2, natural pacing and a much bolder edit

You built `film/phase8/out/snapdoc-demo.mp4` (v1, 1:34). The owner watched it. His verdict: **"It's correct. But the pauses are too short, it doesn't feel natural, and the video is too boring. Go crazy."**

Keep v1's files. Write v2 next to them (eg `edl-v2.json`, `film-v2.json`, `out/snapdoc-demo-v2.mp4`, `out/snapdoc-demo-v2-720.mp4`), so nothing from v1 is overwritten.

As before, do every step yourself, with no subagents. The `agent-demo-film` pipeline is in `C:\Users\lokes\.claude\skills\agent-demo-film\`.

## 0. two updates from the owner (read first)

- **Drop the test-results beat entirely.** The owner doesn't want the passing-tests section in this video. Cut the spoken sentence "All 22 proof suites passed on this run, including twenty exports at once" from the audio, at clean silences. Remove every proof visual too: the `proof-clean` shot, the 22/22 and 20-exports flashes, and any "22/22" kinetic type. Section 5 now ends on "…and even undo that.", then goes into the close.
- **You were stopped once and restarted with this brief.** Your partial v2 work is in the tree (`recut_v2.py`, `edl-v2.json`, `cut-v2/`, `film-v2.json`). Review it against this brief, keep what's right, and continue. Don't start over unless it's wrong.

## 1. re-cut for natural pacing

v1 squeezed every pause over 0.35 s down to 0.25 s, and that's what made it sound rushed and robotic. Re-cut from the same recording (`film/phase8/raw/morning-01.m4a`, transcript already in `raw/`):

- Keep his natural pauses. Only trim pauses longer than about 1.2 s, and trim them to about 0.7–0.9 s, never shorter than the breath that's there.
- Keep sentence-end pauses longer than pauses inside a sentence. Leave a real beat (about 1 s) between sections.
- Still drop the "uh"s and the half-word restart. Every edit point must sit in real silence: no clipped consonants and no clicks. Listen to each cut point by checking the waveform energy at the boundaries.
- Expect roughly 1:50–2:05 without the proof sentence. That's fine.

Re-run `cut.py` and the cue merge, then re-time every cue to the new word times.

## 2. rebuild it so it's exciting to watch: go crazy

v1 was mostly full-frame screen footage held under subtitles. Make v2 feel like a launch film from a sharp product team: kinetic, playful, confident. You have full creative license on the visuals within the truth rules below. Ideas to steal from, as many as you like:

- **Motion on every shot.**
  - Smooth zoom and pan onto the exact control being named, eg punch in on the review card, the Accept button, the IBAN box.
  - Ease-in and ease-out camera moves, parallax between UI layers, gentle 3D tilt on the app window.
- **Kinetic typography.** Key words slam, slide or type onto the screen in sync with his voice: "/ai", "Accept", "Ctrl+Z", "IBAN", "AiPort". Bigger and bolder than v1's flashes.
- **A cold open.** First 3–4 s: fast montage hits of the best moments (a draft landing, a map growing, masks snapping onto the IBAN, a PDF flying out), then the title card, then "Hi, I'm Lokesh."
- **Transitions with energy.** Whip pans, match cuts (eg the slash menu turning into the next section), masks and wipes, split screens for before and after (draft vs accepted, the paragraph vs its steps, the unmasked frame vs the masked one).
- **Visual gags that are true:**
  - the Ctrl+Z moment rewinds visibly;
  - the PDF still says "Verify the credit" while the heading changes, shown side by side;
  - the map's branches draw themselves on;
  - the redaction masks stamp down.
- **Rhythm.** Cut on the beat of his speech. Vary shot length, and use a few quick cuts to break up the long holds.
- **Sound design.**
  - Subtle UI whooshes, clicks and stamp sounds on the big moments, kept low under the voice.
  - Optional light music bed, only if you generate it yourself locally (eg ffmpeg or code-synthesised), or it's truly licence-free with the licence recorded in the repo. Duck it under the voice. Voice stays clear at about −16 LUFS overall.
- **The ending.** A strong end card: snapdoc logo or wordmark, the repo URL, `npm install && npm start`, and one line like "Every AI edit, reviewed." Hold it for about 3 s after he finishes.
- Consistent, tasteful styling: the app's own colours (the Trace design tokens in `plans/astra/design-system.md`), one font family, and subtitles that stay readable.

## truth rules (don't break)

- **Every app screen is real captured footage.** You may zoom, crop, re-time, speed-ramp or freeze it. Never fake UI, retype app text, or show a state the app didn't produce.
  - Any new captures you need must come from the real app with `AI_ADAPTER=fake`, as before: port 3012 and a fresh data folder under `film/phase8/.data`.
- **Words and numbers on screen** come from `facts.md` by script. Show no test-result numbers (see section 0). Nothing from the "not claiming" list.
- **Privacy:** keep using the covered redaction footage (`redact-safe`). No secrets or real data in any frame.
- Keep the line that the demo uses recorded replies on screen in the intro.

## verify, then render

- Run `npx hyperframes check --json` until it reports 0 errors.
- Snapshot every cue and every transition midpoint, and look at them. Check for clipped text, unreadable motion blur, subtitles covering the action, glitches and black frames.
- Measure the audio: −16 LUFS ±1, no clipping, and voice clearly above music and effects.
- Render:
  - `out/snapdoc-demo-v2.mp4` (1080p, H.264 and AAC, `+faststart`);
  - `out/snapdoc-demo-v2-720.mp4`.

Commit the sources and check outputs as `Phase 8: film v2, natural pacing and bolder edit`. Media stays gitignored, including `film/phase8/review/`. No push and no destructive git.

## final reply

- duration and file sizes;
- what you changed in pacing, with numbers: the pause policy, and the v1 vs v2 length;
- the creative moves you made, per section;
- the check results;
- anything a reviewer should look at.
