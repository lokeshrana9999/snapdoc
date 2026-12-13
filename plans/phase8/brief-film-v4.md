# Astra brief: film v4, recreate the demo

You made v3 (`film/phase8/v3/`, committed as `37440a2` and `ff46d01`). The owner watched it. His verdict:

> "This gets the spirit but misses the mark. I want to show the full app in the demo. Also not short AI-generated sentences. Recreate it. Be creative, precise and legible."

Recreate the film as v4 in `film/phase8/v4/`. Keep v1, v2 and v3 untouched. You may reuse anything from v3 that serves v4: the energy, the score and sound tools, the Fenrir pipeline, captures, and the reference notes in `v3/REFERENCE-NOTES.md`. The reference film is still `film/phase8/reference/reference.mp4`.

## what the owner wants

1. **Show the full app.**
   - Most of the time the viewer should see the whole snapdoc window: the editor, sidebar or doc list, toolbar, and panels, at a size where it reads as a real product.
   - Zooms are for pointing at a detail, briefly. Return to the full window so the viewer always knows where they are.
   - Also cover the app as a whole, not only the AI moments:
     - opening a doc from the list;
     - writing Markdown with screenshots;
     - annotating a screenshot (callouts, masks, crop);
     - AI writing and transforms;
     - process maps;
     - OCR redaction;
     - version history and restore;
     - PDF export.
   - Find out what the app actually has: run it with `AI_ADAPTER=fake` on port 3012 and a fresh data folder under `film/phase8/.data`, and read `docs/product/` and `README.md`. Capture new footage wherever the existing takes don't show the full window well.
2. **No short AI-generated sentences.** v3's narration was clipped and punchy, and it sounded machine-written. Write narration the way a developer talks when showing a friend something he built:
   - complete, flowing sentences of varied length, with connective words ("so", "and then", "which means");
   - concrete details from the screen;
   - no slogan fragments, no rhetorical one-liners, no "Two words. One question." style.

   Read the script aloud in your head. If a line sounds like ad copy, rewrite it. The voice is Kokoro `am_fenrir` (setup in `film/phase8/voice-test/`). Use natural pauses.
3. **Creative, precise, legible.**
   - **Creative:** a clear idea and good rhythm. It shouldn't be a feature list read out.
   - **Precise:** every visual lands on the words describing it; every claim matches `film/phase8/facts.md`; motion is purposeful, not decorative.
   - **Legible:** all on-screen text, both UI and captions, is readable at 720p. Captions don't cover the action. Each shot holds long enough to read what matters. No text smaller than about 28 px at 1080p for overlays.

## unchanged rules

- Only real app footage. Never fake UI.
- Keep a visible note that the AI replies are recorded for the demo.
- Use only the covered redaction footage, or new captures of the covered sample.
- No test-results section.
- The owner's name is optional. If used, follow `film/phase8/voice-name.txt` (phoneme mode).
- Music and sound must be original, synthesised locally, or truly licence-free with the licence recorded.
- The end card shows `https://github.com/lokeshrana9999/snapdoc` and `npm install && npm start`.
- Length is your call, ideally 1:45–2:30.

## delegate, to keep your context small

You're the director. Hand self-contained chunks to helper Astras, eg:
- the capture pass;
- voice generation;
- one section's build;
- frame checks.

**At most 2 at a time.** Launch each like this:

```
Remove-Item Env:CODEX_HOME -ErrorAction SilentlyContinue
& "$env:USERPROFILE\.claude\scripts\agent-run.ps1" -Tool codex -Model gpt-6.3-astra -Prompt <brief file> -Out <report file> -Name p8-v4-helper-<n> -Extra '-s danger-full-access -c approval_policy=never'
```

This uses codex-org; the owner allowed it for this work.
- Helper briefs go in `film/phase8/v4/briefs/` and state:
  - the goal;
  - the inputs;
  - the exact output files;
  - which files the helper may touch (no overlap between helpers);
  - "no git commits, no push, no destructive git";
  - "write results to your output file as you go".
- Check each helper's output before you use it.
- Helpers don't launch helpers.

## steps

1. Write `v4/VISION.md`: the idea, the beat sheet (time, what's in the full window, the line), and the full script. Commit it as `Phase 8: film v4 vision`.
2. Capture, voice, build, sound, render.
3. Verify:
   - 0 check errors;
   - a snapshot at every beat and transition midpoint, looked at, with legibility judged at 720p;
   - every on-screen word checked against `facts.md`;
   - no secrets or personal data;
   - audio at −16 LUFS ±1, voice clearly above the music.
4. Render `v4/out/snapdoc-demo-v4.mp4` (1080p, H.264 and AAC, `+faststart`) and a 720p copy.

Commit the sources as `Phase 8: film v4`. Media stays gitignored. No push and no destructive git.

## final reply

- the idea;
- the beat sheet;
- the full script text;
- the duration and file sizes;
- the check results;
- the helpers you used;
- what to review.
