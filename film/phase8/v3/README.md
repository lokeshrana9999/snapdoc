# Before approval | production notes

Run from this directory on the edit machine. Keep FFmpeg and ffprobe on PATH. System Python uses Pillow, NumPy and SoundFile with Windows Arial Bold and Consolas Bold. The voice environment needs the supplied Kokoro model and voice bank. Use the original local WebMs from the adjacent takes directory. Frame times and privacy crops are specific to those recordings.

~~~powershell
New-Item -ItemType Directory -Force out
../voice-test/v/Scripts/python voice.py
python mix.py
python film.py render
python deliver.py encode
~~~

The script table in VISION.md drives the reads. The final cut uses 90 percent of the planning timeline rounded to 24 fps, then holds the closing card through 108 seconds. No generated speech is time-compressed. The music, transients and sweeps are synthesized directly in mix.py. There are no external music samples. The reference is absent from the render pipeline.

Run python film.py for bounds checks or python deliver.py for delivery checks without encoding. The latter decodes both files and writes a frame index and review sheets under out. Review those sheets after any change. Clear the local frame cache if replacing input WebMs.

## Copy and privacy review

- The opening plus two counts the added words in the real export heading. Compare takes/export/states/typing.txt with the earlier heading in the PDF. The question is resolved by matching the two strips. This demonstrates snapshot behavior during editing. It makes no byte identity claim.
- Writing, Draft, Review, Guide, Accept, Undo, Ctrl+Z, Steps, Compare, The paragraph, /ai and Markdown follow the sign-in take and the writing entry in facts.md. The disclosure stays above the wipe on every frame.
- Process maps, /flow, Pilot passed?, Yes, No, Review claims, Branch and Support follow the recorded proposal and the saved graph. The source line comes directly from takes/maps/map.md. The yellow fork is an editorial diagram.
- The invoice, IBAN, Local OCR, Check the boxes, Mask all and Numbered step refer to the covered sample and suggestion panel in facts.md. The voice explains that recognition can miss text. Only five allowlisted timestamps from redact-safe enter the renderer. After masking, the close crops exclude the fictional owner name. Export uses the heading, button, tray and PDF crops. No console, local path, credentials or unprotected banking fields are used.
- The heading, Export, Guide, PDF and the sign-off use the registered invoice example, repo and start command. Other app text comes from the captures, including the app's own truncated labels. The AI replies are recorded examples. No live inference or benchmark claims.
