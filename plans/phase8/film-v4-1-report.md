**v4.1 is complete.** Committed as `22b15bc` — `Phase 8: film v4.1 opening`. No push. Both v4 renders are preserved.

### New opening

> Snapdoc is a local-first Markdown and screenshot editor for writing guides.
>
> I'll mark up a screenshot, review an AI draft before I add it, and export the guide as a PDF for a colleague.

The revised transition follows.

> My colleague needs to check whether a credit actually came off an invoice. I'll start with the heading.

The opening adds 12.5 seconds of real app footage, showing the finished guide, screenshot annotation, AI review and exported PDF. The original narration resumes at 20.5 seconds. The Fenrir voice, score, disclosure, caption style and end card are preserved.

### Deliverables

Both files are in `film/phase8/v4/out/`.

| File | Duration | Size |
|---|---:|---:|
| [snapdoc-demo-v4.1.mp4](film/phase8/v4/out/snapdoc-demo-v4.1.mp4) | 2:29.5 | 18.99 MB |
| [snapdoc-demo-v4.1-720p.mp4](film/phase8/v4/out/snapdoc-demo-v4.1-720p.mp4) | 2:29.5 | 11.92 MB |

### Verification

- **Delivery checks passed with 0 errors.**
- Both renders measured **−16.42 LUFS**, −1.81 dBTP.
- Decoded waveform checks found no discontinuities at either join. I did not perform a listening pass.
- Reviewed opening snapshots at 720p. Captions, disclosure and key actions are legible. Fine billing text remains small at full-window scale.
- Checked claims against `facts.md` and verified all three Fenrir reads with Whisper.
- H.264, AAC, 24 fps and faststart confirmed. Media remains gitignored.