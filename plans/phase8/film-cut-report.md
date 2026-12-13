Completed steps 5–6 and committed as `ed384cf` — **Phase 8: voice-over cut and cue plan**.

- **Cut length:** 1:34.48 at natural speed, down from 2:10.6.
- **Removed:** Three fillers and one partial-word restart. No repeated complete lines.
- **Transcription:** Parakeet succeeded locally.
- **Cue validation:** 46 subtitles, 53 cues, 10 flashes, **0 errors**.
- **Audio-only:** Omitted `camera` from the EDL using `cut.py`’s existing support. No script patch required.

## Section plan

Full-frame screen footage throughout, with no webcam.

| Section | Speech timing | Visuals |
|---|---:|---|
| Intro | 0.30–11.73s | Finished invoice and recorded replies |
| Write & transform | 12.12–34.93s | Draft, acceptance, undo and five steps |
| AI process maps | 35.34–50.50s | Pilot decision, support branch and saved `map.md` |
| Smart redaction | 50.89–70.14s | OCR review, masks, crop and reset |
| Export & proof | 70.54–86.81s | PDF snapshot, restore and `proof-clean` |
| Close | 87.21–93.98s | Shared AiPort and repository card |

## Flagged line

**“All 22 proof suites passed on this run, including 20 exports at once.”**

The existing evidence shows 21/22 with a separate passing retry. The cue reserves `proof-clean` pending the isolated verification run and recapture.

No other unsupported claims or confirmed changes in meaning were found.

## Owner decisions

- Approve the [cue plan](film/phase8/CUE-plan.md) before building.
- If the isolated verification run falls short of 22/22, choose between removing the proof sentence and recording the actual result.

Audio and video remain gitignored. The working tree is clean. No build, verify run or push was performed.