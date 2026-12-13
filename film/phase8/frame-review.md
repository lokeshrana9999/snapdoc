# Snapdoc demo frame review

I inspected all 53 HyperFrames snapshots at the exact film times in cues.json, in cue order starting at 0. After corrections I regenerated all 53 and inspected the changed shots again. This is the build pass. Neon’s independent review is pending.

| Cues | What I checked and changed |
| --- | --- |
| 0–1 | Finished guide, snapdoc logo, presenter flash and numbered screenshot. Widened the invoice framing to retain the number and avoid a cut-off sidebar and image actions. |
| 2–5 | Empty caret, underlined instructions, AI demo chip and SSO heading. The toolbar remains visible through the app views of writing and maps. |
| 6–9 | Slash command, request, full review card and outlined boundary. Generate, Accept and Discard clear the captions. |
| 10–13 | Heading and both steps appear together. Ctrl+Z returns to the original paragraph and the selection is visible. |
| 14–17 | Restored the clipped top of the selection menu and toolbar. Reframed the comparison so the original, suggestion and Accept fit. Five accepted items hold into the next section. |
| 18–19 | Process map entry, then the actual generation prompt. Moved the prompt up so the trailing /flow flash clears Cancel. |
| 20–24 | Pilot decision, No, Review claims, Map claims, Change map and Needs help. Moved the comparison outline off the connector onto Contact support. Set a caption strip below the graph to clear inactive map controls and the cut-off comparison actions. |
| 25–26 | Source lines 5–14, fence and contact_support highlighted together. No local file path. |
| 27–33 | Gray covers, scan status, five outlines and IBAN row. Moved the bank outline off the field label. Only redact-safe frames used for this section. |
| 34–40 | Black masks, numbered step, crop, cropped result, reload, reopen and reset. Fit the editor above the captions without squeezing it or hiding lower handles. Widened reload to show the document context. |
| 41–44 | Corrected a crop that lost the export tray and clipped the toolbar. Both headings and rendering state are visible, followed by the original PDF heading and a closer view of flattened masks. |
| 45–47 | Widened diff to include the history labels, shifted the outline below the diff header and widened undo to restore the sidebar. Restore banner, Undo and restored heading are readable. |
| 48–49 | All 22 suite names, results and times in two columns. Full load row, actual test lines 21 and 40, export counts and flash. No workspace path. |
| 50–52 | Interface and stream signature, shared port, repository URL and shell command. Escaped slashes in TypeScript comments to fix a HyperFrames markup error. Decoded text matches ports.ts. |

No exposed credentials, contact details or real customer data found. The sample account name visible after masking is synthetic, also used in apps/server/test/fixtures/privacy/generate.ts. The presenter name and public repository handle are intentional.

## Evidence and limitations

The app shots hold real frames extracted at the approved marks. The proof view cuts from the two-column table to the highlighted load detail. The first view omits the long What descriptions to keep every PASS readable. The load view includes its What cell. proof.py measures the decoded change at frame 120 of the 30 fps proof take. The local load.log records one passing test and exit code 0. The metric source is load-summary.json copied from the isolated sd-p8-docs workspace named by that log, written at 00:31:49 IST during the test starting at 00:31:26. The earlier workspace summary was excluded.

HyperFrames 0.8.206 returned zero errors with browser checks enabled. check.json retains the findings with the workspace prefix replaced by a relative path. The 56 lint warnings concern the dense tracks and inline shot structure. The 31 reading-time warnings cover 11 spoken captions and 20 source lines including comments, counted across successive views. The approved speech timing is preserved. Review the pace at the map source, crop/reset sequence, load detail and AiPort in the 720p copy. No webcam or lip-sync check applies.

## Delivery

The fast browser capture failed and HyperFrames automatically retried with screenshot capture. It captured all 2,835 frames. The intermediate stereo mix measured -14.4 LUFS. The final mux takes the normalized mono WAV directly, with one AAC encode shared between both videos. The original cut WAV is 48 kHz mono, 94.456875 seconds, and measured -26.0 LUFS with a -2.9 dB true peak. Two-pass FFmpeg loudnorm was the only audio filter. At 30 fps the timeline rounds to 94.500 seconds.

## Reproduction

Run in film/phase8 with local takes, cut/vo.wav, proof-clean/load.log, FFmpeg, Python with Pillow and NumPy, Node, Windows Arial and Consolas, and Chrome headless shell. Use the HyperFrames browser path environment variable when needed. Media, project and screenshots remain local.

```powershell
$env:HYPERFRAMES_NO_TELEMETRY='1'
$env:DO_NOT_TRACK='1'
New-Item -ItemType Directory -Force .data,out
python proof.py
python build_film.py
$times = (Get-Content cues.json -Raw | ConvertFrom-Json).snap -join ','
Push-Location project
npx hyperframes@0.8.206 check --json
npx hyperframes@0.8.206 snapshot --at $times --no-end -o ../.data/snaps
Pop-Location
python sheet.py .data/snaps
python verify_film.py
Push-Location project
npx hyperframes@0.8.206 render -o ../.data/hf-master.mp4 --fps 30 --quality delivery --quiet
Pop-Location
ffmpeg -n -i .data/hf-master.mp4 -vf scale=-2:720 -c:v libx264 -crf 24 -an .data/hf-review.mp4
ffmpeg -n -i .data/hf-master.mp4 -i project/assets/vo.wav -map 0:v:0 -map 1:a:0 -c:v copy -c:a aac -b:a 192k -movflags +faststart out/snapdoc-demo.mp4
ffmpeg -n -i .data/hf-review.mp4 -i out/snapdoc-demo.mp4 -map 0:v:0 -map 1:a:0 -c copy -movflags +faststart out/snapdoc-demo-720.mp4
python delivery_check.py
```
