**Built, verified and committed** as `16c9248` — `Phase 8: build and verify demo film`. Working tree clean. No push.

### Deliverables

Both files run **1:34.500** at 30 fps.

| File | Size |
|---|---:|
| [1080p master](film/phase8/out/snapdoc-demo.mp4) | 8.43 MB |
| [720p review copy](film/phase8/out/snapdoc-demo-720.mp4) | 3.84 MB |

### Verification

- HyperFrames check passed with **0 errors**.
- Personally reviewed all 53 cue snapshots.
- Verified all 46 subtitles, 10 flashes and source views by script.
- Both encoded videos passed all 53 frame comparisons.
- Audio measured −16.5 LUFS, with zero measured sync offset at the start, middle and end.
- Clean proof shows 22/22 suites and 20/20 exports. No old proof footage used.
- No exposed secrets or real customer data found.

### Frame issues fixed

- Clipped invoice sidebars, screenshot actions and numbered step.
- Clipped selection menu, toolbar and comparison controls.
- `/flow` flash overlapping Cancel.
- Misplaced Contact support highlight.
- Map controls underneath captions.
- Bank-field highlight crossing its label.
- Crop-editor distortion and obscured lower handles.
- Missing export tray and clipped export toolbar.
- Clipped history labels, misplaced diff outline and cropped undo sidebar.
- TypeScript comment markup triggering a HyperFrames error.

### For Neon

Check the reading pace around `map.md`, crop/reset, proof detail and AiPort. HyperFrames retained 31 reading-time warnings and 56 structural warnings. The approved timing was preserved.

The proof uses a two-column table followed by a highlighted load detail. The detailed metrics came from the isolated run’s matching `load-summary.json`.

[Frame-review notes](film/phase8/frame-review.md) · [HyperFrames report](film/phase8/check.json) · [Delivery checks](film/phase8/delivery-check.txt)

All media remains gitignored. Independent review is pending.