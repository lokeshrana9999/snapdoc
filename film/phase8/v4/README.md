# The copy I sent

This cut uses the actual editor at 1120 by 700 for the invoice and 1088 by 680 for writing and maps. The screenshot editor comes from the 1440 by 900 privacy copy. Ten short detail moves follow the active control or text. All other transitions are cuts. The subtitle and disclosure area is outside the captured window. The smallest overlay font is 30 px at 1080p.

## Rebuild on the edit machine

From this folder with the local recordings, voice models, Windows fonts, FFmpeg, Pillow, SoundFile and NumPy available, run the following.

~~~powershell
../voice-test/v/Scripts/python voice.py
python mix.py
python film.py render
python check.py encode
~~~

The script in VISION.md drives the voice and captions. The production start times in mix.py supersede the planning estimates. The score, percussion and click sounds are synthesized locally in mix.py. No reference audio or licensed samples enter the master. The local Whisper base.en pass checked the individual Fenrir reads for missing or changed words. Check.py decodes the two deliverables, verifies loudness, peak, codecs, dimensions, frame count, audio length, faststart and source bounds, and writes 720p review PNGs under out/review with times in out/index.json. Run it without encode to check existing files.

## Recapture

Start from a fresh output directory. Run npm start from the repo root with PORT=3012, AI_ADAPTER=fake and DATA_DIR set to a new absolute directory inside film/phase8/.data. Use the default local OCR adapter. The privacy recording is an input, never regenerate it from an unprotected take for this edit. In a second shell from this folder run the following.

~~~powershell
node opening.mjs
node --import tsx ai.mjs
ffmpeg -ss 28 -i ../takes/redact-safe/take.webm -vf "drawbox=x=280:y=262:w=98:h=20:color=0xb9bfc6:t=fill,crop=1056:594:48:142" -frames:v 1 out/masked.png
node --import tsx end.mjs
~~~

Retiming is necessary after any new capture. Compare marks.json in each take to the source seconds in film.py. The capture scripts seed separate documents through the local API. The opening excludes a duplicate invoice title from the list response for the recording. The app draws its own menus and handles the selection and Markdown shortcut. The invoice is a continuity edit with separate covered crops before and after annotation. The closing guide uses the flattened masked frame, so the PDF version correctly reports zero additional image edits. The map take starts from the saved five-step Markdown. The PDF viewer is the existing PDF.js capture tool in ../viewer.mjs. No document is sent to a recipient.

## Copy and frame register

- 0 to 16.5 s. Document names and the background runbook belong to the seeded workspace, including the example service target. The invoice title and credit heading follow the GUIDE fixture in ../facts.md. The hash shortcut and outline are documented in README.md and docs/product/10-how-snapdoc-works. The story about a colleague is illustrative.
- 16.5 to 51 s. Only ../takes/redact-safe enters the edit. The gray covers are recording precautions. Five suggestions, IBAN, the local scan, the possibility of misses, Mask all, step 1, crop and reset correspond to the registered billing take and demo suite. The edit cuts over loading and holds on the reloaded guide. The synthetic owner name has a further privacy cover after acceptance.
- 51 to 82 s. The disclosure stays on for the entire film. The sign-in prompt, Verify access, one undo, the original paragraph and five proposed steps are from the contracts and fake adapter cited in the register. Check out/write/states and result.md.
- 82 to 102.25 s. Pilot passed, Review claims and Contact support match the map example in the register. The change review shows one added step and link. Check out/maps/map.md.
- 102.25 to 130 s. The new take exercises the registered snapshot and restore behavior. Compare out/end/states/typing.txt, diff.txt, restored.txt and undo.txt. The selected version is Exported PDF. The two added words disappear on restore and return after Undo. The file shown is the actual one-page export. The editor time, job identifiers and revision are local sample metadata.
- 130 to 137 s. The repository URL and npm command are the registered strings. Install and start assume the viewer has checked out the repository and installed Node 24.

## Delivery review

The 137 s cut has 102.55 s at full window scale. Both files decoded with zero check errors at 24 fps, H.264 and AAC, moov before mdat. The 1080p file is 17,987,567 bytes and the 720p copy is 11,306,905 bytes. Both measure -16.42 LUFS integrated and -1.80 dBTP. Before mastering, narration RMS is 19.7 dB above the synthesized bed across the timeline.

Reviewed all 125 snapshots from the encoded 720p copy via contact sheets and inspected selected frames at native resolution. Captions and the disclosure clear the application. The smallest incidental billing text and thumbnail labels are difficult at full-window scale. The important billing fields, branch labels and heading difference get detail holds. The app itself truncates some suggestion and outline labels.

## v4.1 opening

With the original v4 takes and voice files in place, run these commands from this folder. The default commands above still build v4.

~~~powershell
../voice-test/v/Scripts/python read_intro.py
python mix.py --v41
python film.py render --v41
python check.py encode --v41
~~~

The three Fenrir reads in read_intro.py supply the captions too. The first 12.5 seconds preview the completed guide, annotation on the covered billing take, the recorded draft awaiting acceptance and the exported page. The revised introduction to the invoice runs over the original document list. The second original read resumes at 20.5 seconds. Five extra bars lead into the original score. The shot list keeps v4 time zero at the document list. Add 12.5 seconds for playback times. The v4.1 mix and review frames live under out/v41.

The opening uses the local Markdown guide, numbered annotation, AI writing acceptance and invoice PDF entries in ../facts.md. The colleague is an illustrative recipient. The film exports a PDF without claiming delivery.
