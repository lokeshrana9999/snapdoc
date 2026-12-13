# Astra brief: replan the snapdoc demo film from scratch

The owner watched v1 (`film/phase8/out/snapdoc-demo.mp4`). His verdict: correct, but **too ordinary**. He wants you to rethink the whole film: the concept, the structure, the script and the edit. Treat this as your film.

Don't follow the `agent-demo-film` skill as a process. Its folder (`C:\Users\lokes\.claude\skills\agent-demo-film\`) is a parts bin: reuse any script or idea from it that fits your vision (HyperFrames build, cue tooling, frame checks), and ignore the rest. Do all the work yourself, with no subagents.

## the reference film

The owner gave a reference for the feel he wants: `film/phase8/reference/reference.mp4`, a 3:23 launch video for an agentic video-editing tool, at 1080p. Study it before you plan:
- extract frames, eg one per second plus every scene change (`ffmpeg ... select='gt(scene,0.3)'`);
- transcribe its audio locally.

Write what makes it work into `film/phase8/v3/REFERENCE-NOTES.md`: the hook, pacing, shot lengths, type style, transitions, the use of sound and music, and how it shows the product. Then use those lessons in your plan.

It's someone else's work. Learn from its style and structure, but don't copy its footage, music, wording or branding into our film.

## delegate, to keep your context small

You're the director. Keep your own context for the vision, the decisions and the final checks. Hand bulky, self-contained work to helper Astras, eg:
- studying the reference;
- frame extraction and frame-by-frame checks;
- voice generation;
- capturing new footage;
- building one section;
- the audio mix.

Rules:
- **At most 2 helpers running at a time.** Launch each through the wrapper, from this worktree, with the prompt in a file:

  ```
  Remove-Item Env:CODEX_HOME -ErrorAction SilentlyContinue
  & "$env:USERPROFILE\.claude\scripts\agent-run.ps1" -Tool codex -Model gpt-6.3-astra -Prompt <brief file> -Out <report file> -Name p8-v3-helper-<n> -Extra '-s danger-full-access -c approval_policy=never'
  ```

  This uses codex-org; the owner allowed it for this work.
- Put each helper brief in `film/phase8/v3/briefs/`. A brief states:
  - the goal;
  - the inputs and the exact output files;
  - which files it may touch (no two helpers touch the same files);
  - "no git commits, no push, no destructive git";
  - "write results to your output file as you go".
- Read each helper's report and check its output yourself before you build on it. You commit; helpers don't.
- Helpers may not launch helpers of their own.

## fixed inputs

- **Audience:** a hiring team at Trupeer (an AI video and docs company) watching a take-home submission. They decide in about 2 minutes whether this person builds things worth using.
- **Product:** snapdoc, a local-first Markdown and screenshot editor. The lead story is the AI features: write with AI, where nothing lands until you accept and one Ctrl+Z undoes it; process maps drawn from text; local OCR redaction; and deterministic PDF export.
  - Source of truth for claims: `film/phase8/facts.md`, including its "not claiming" list.
  - Existing real footage: `film/phase8/takes/`.
- **Voice:** a generated voice. Kokoro `am_fenrir` (Apache 2.0). The local setup is in `film/phase8/voice-test/` (`v` venv, `kokoro-v1.0.onnx`, `voices-v1.0.bin`, `gen.py`). Generate the whole narration yourself, line by line, with natural pauses and pace variation. No more squeezed pauses: v1 felt rushed.
- **No test-results section.** Don't mention test suites, 22/22 or export counts.
- **The owner's name:** he picked a pronunciation. If the script says his name, generate it exactly as `film/phase8/voice-name.txt` says: a phoneme string, in phoneme mode. On screen it's spelled "Lokesh". Whether to say the name at all is your call.
- **Truth rules:**
  - Every app screen must be real footage from the real app. Zoom, crop, re-time, freeze and composite it freely, but never fake UI or show a state the app didn't produce.
  - New captures come from `AI_ADAPTER=fake` on port 3012 with a fresh data folder under `film/phase8/.data`.
  - Keep a visible note that the AI replies are recorded for the demo.
  - Use only the covered redaction footage (`redact-safe`).
- **Length:** your call, ideally 1:30–2:15.

## go crazy

v1 was screen footage under subtitles. Be bold. You could have:
- a hook in the first 5 seconds;
- a narrative with tension, eg "AI that rewrites your docs behind your back" against snapdoc's "nothing lands until you accept";
- kinetic type, camera moves into the exact control, split screens, match cuts, true visual gags (Ctrl+Z rewinding, masks stamping down, the map drawing itself);
- sound design, and a music bed you generate locally (code or ffmpeg-synthesised) or that is truly licence-free with its licence recorded;
- an end card with the repo, `https://github.com/lokeshrana9999/snapdoc`, and `npm install && npm start`.

Those are suggestions. Better ideas win.

## steps

1. **Plan first:** write `film/phase8/v3/VISION.md` with the concept, the beat sheet (time, visual, line), the new script, the style frame, and the sound. Commit it as `Phase 8: film v3 vision`.
2. Then build: generate the voice, capture any new footage, edit, add sound, and render.
3. **Verify:**
   - `npx hyperframes check` (or your own equivalent) with 0 errors;
   - a snapshot at every beat and transition midpoint, which you look at yourself;
   - every on-screen word checked against `facts.md`;
   - no secrets or personal data in any frame;
   - audio at −16 LUFS ±1, no clipping, voice clearly above the music.
4. **Render:** `film/phase8/v3/out/snapdoc-demo-v3.mp4` (1080p, H.264 and AAC, `+faststart`), plus a 720p copy.

Keep v1 and the partial v2 files. Media stays gitignored. Commit the sources as `Phase 8: film v3`. No push and no destructive git.

## final reply

- the concept in two lines;
- the beat sheet;
- the duration and file sizes;
- the check results;
- what a reviewer should look at.
