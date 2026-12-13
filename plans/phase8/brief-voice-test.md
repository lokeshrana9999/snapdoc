# Astra brief: test run, can we generate a natural human voice-over?

The owner wants to know whether you can **generate a voice-over that sounds like a real person**, instead of using his own recording. This is a **test run** only: produce short samples, then stop. Don't touch the film build.

Work only in `film/phase8/voice-test/` in this worktree, and keep it gitignored except your notes.

## the text

Use section 1 of `film/phase8/script.md`, about 40 words:

> Hi, I'm Lokesh. I built snapdoc to write guides like this one from screenshots. I wanted help with the writing, but I didn't want AI quietly changing my instructions. I'm using recorded replies for this demo.

## what to try

Try the options you can actually run on this machine (Windows, Python 3.10, Node 24, ffmpeg, no GPU assumed). Prefer quality over speed. For each one, produce `sample-<n>-<engine>-<voice>.wav`:

1. **Local open-source neural TTS** from well-known packages on PyPI or npm (eg Kokoro, Piper, or similar), with a natural, conversational male voice. Indian-English if a good one exists, otherwise neutral.
2. **A hosted TTS you can reach without an account or key,** if one exists and its terms allow this use, eg Microsoft Edge read-aloud voices through `edge-tts`. Pick the most natural male voices, including an Indian-English one (eg `en-IN-PrabhatNeural`).
3. **A clone of the owner's own voice** from his recording `film/phase8/raw/morning-01.m4a`, with a local open-source voice-cloning model (eg F5-TTS, XTTS or OpenVoice), if one runs on CPU in reasonable time. It's his voice for his own video. Label it clearly as a clone.

## rules

- Only well-known packages from PyPI or npm, or models from their official repos. Install into a venv inside `film/phase8/voice-test/`, not globally. No paid APIs, no sign-ups, no keys.
- Make it sound human:
  - natural pauses between sentences (about 0.5–0.8 s);
  - slight pace variation;
  - no robotic flat reading.

  Use SSML, the engine's speed and prosody controls, or split by sentence and join with real pauses.
- Loudness: about −16 LUFS for every sample, so they compare fairly.
- Each option gets at most about 15 minutes of effort. If an option fails, note why and move on.

## output

Write `film/phase8/voice-test/RESULT.md` with a table:
- sample file
- engine and voice
- install size and time
- generation time
- your honest rating out of 5 for naturalness
- licence or terms notes
- whether it could do the full ~2-minute script with natural pacing

Name the 2 best samples. Commit only `RESULT.md` (and `.gitignore` entries) as `Phase 8: voice generation test`. No push and no destructive git.

## final reply

The table, the 2 best sample paths, and your recommendation.
