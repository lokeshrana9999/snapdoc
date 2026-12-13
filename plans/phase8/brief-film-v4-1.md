# Astra brief: film v4.1, a better opening

The owner likes v4 (`film/phase8/v4/`, commits `b26caec`, `e2ba30e`). One change: **the start needs better context.** Within the first 10–15 seconds the viewer should know:
1. what snapdoc is: a local-first Markdown and screenshot editor for writing guides, with AI help you review before it lands, and PDF export;
2. what the demo will show, eg "I'll write a guide for a colleague: mark up a screenshot, get help from AI, and send it as a PDF".

Recreate only the parts that need it, and keep everything else in v4 as it is:
- the full-window style, Fenrir voice (`film/phase8/voice-test/`), score and sound, captions, and the end card;
- the same rules as before: real app footage only, the recorded-AI note on screen, the covered sample only, no test results, original music, every claim from `film/phase8/facts.md`;
- the same standard: creative, precise and legible.

## the change

- Write a short opening of about 8–15 s, in the same conversational tone as v4's narration: full sentences, no slogans. The visuals stay real app footage, eg the doc list and a finished guide in the full window, with a clear title or wordmark.
- Adjust the first narration line so it follows on naturally, if needed.
- Re-time the score and captions so the join is seamless.

Generate any new lines with the same Fenrir pipeline as v4. You may use up to 2 helper Astras (same rules as the v4 brief, `-Name p8-v41-helper-<n>`), but this is small, so doing it yourself is fine.

## output

Write to `film/phase8/v4/out/snapdoc-demo-v4.1.mp4` (1080p, H.264 and AAC, `+faststart`) and `snapdoc-demo-v4.1-720p.mp4`. Keep the v4 renders.

Verify the changed section:
- snapshots looked at, legible at 720p;
- the claims checked;
- audio at −16 LUFS ±1 across the whole film, with no click or jump at the join;
- the delivery checks pass with 0 errors.

Commit the sources as `Phase 8: film v4.1 opening`. Media stays gitignored. No push and no destructive git.

## final reply

- the new opening's narration text;
- what changed and where;
- the duration and file sizes;
- the check results.
