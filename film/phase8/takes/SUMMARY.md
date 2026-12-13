# Capture log

All sources are 1440 × 900 Playwright WebMs. Times below are seconds from ffprobe. Use the adjacent marks.json for each source. The local states folder holds page text and HTML, including app-generated markup. It stays out of Git with the media.

| Take | Seconds | Check against frames |
| --- | ---: | --- |
| intro | 11.36 | Finished invoice guide, numbered callout and opaque masks |
| write | 30.92 | Slash command, prompt, streaming draft, ready card at review, accepted heading and list, one undo, selection and menu, comparison and five steps |
| maps | 27.44 | Generate, five-step preview, Change map comparison and six-step result. Saved source in map.md |
| redact-safe | 50.68 | Use from billing at 10.044. Gray privacy covers over sample values, five candidates, app masks in black, step, crop, reload, reopen and reset |
| export | 28.00 | Tray rendering during heading edit, ready, actual PDF with earlier heading, bookmark and footer, diff, restore and undo |
| detail | 16.88 | Separate sample 02 PDF, 4K source and zoom. Simulated response failures belong to the pictured dashboard |
| proof | 10.72 | Recorded table from the 28.2 minute run. 21/22 passed, load failed. Separate retry passed and is visible at retry |
| redact | 16.84 | Exclude. First attempt waited for a canvas before any edits existed. Setup and hold sampled after capture |
| redact-2 | 50.68 | Local original for privacy.py only. Same timeline as redact-safe. Synthetic account and key visible before Mask all |

I inspected extracted frames at the logged marks. The review mark at 11.5 was added from a checked frame because draft still shows streaming text. The failed attempt has no DOM snapshots. No real personal data, credentials or snapdoc error screens found at the selected marks. The sample name is fictional. Keep raw captures local. The privacy covers are applied only to the recording, never to the OCR input.

## Reproduce on a fresh worktree

Run the following from the repository root with port 3012 free and a fresh film data directory. The recorder replaces the local sample 02 and 03 documents in this instance. Run only against this isolated server.

~~~powershell
$env:PORT = '3012'
$env:DATA_DIR = "$PWD/film/phase8/.data/app"
$env:AI_ADAPTER = 'fake'
$env:OCR_ADAPTER = 'tesseract'
npm start
~~~

In a second shell run the capture commands. Stop the server after the browser takes. Run verification separately with DATA_DIR under film/phase8/.data/tests. The proof recorder reads the full table even if a suite fails.

~~~powershell
Set-Location film/phase8
node --import tsx capture.mjs write maps redact intro export detail
Set-Location ../..
$env:DATA_DIR = "$PWD/film/phase8/.data/tests"
npm run verify
Set-Location film/phase8
# Only for a fresh load failure, save the standalone retry as UTF-16LE
# npm run test:load *> .data/load-retry.txt
node --import tsx capture.mjs proof
~~~

New takes get unique suffixes. Use python frames.py with the actual folder names as arguments. It needs Pillow, ffmpeg and ffprobe. Privacy coordinates and times are specific to this run. Recheck them before preparing another copy. The viewer module reuses film/record-product-use.ts to display the downloaded file with PDF.js.
