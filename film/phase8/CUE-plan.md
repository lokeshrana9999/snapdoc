# snapdoc voice-over and cue plan

Full-frame screen footage throughout, with source views and a closing card. No webcam. The cut runs 1:34.483 at natural speed. Hold the opening frame through the lead and the repo card through the tail. Section times below cover speech in film seconds.

| Section | Speech (s) | Full-frame visual |
|---|---:|---|
| Intro | 0.30–11.73 | Finished invoice and recorded replies |
| Write & transform | 12.12–34.93 | Draft, acceptance, undo and five steps |
| AI process maps | 35.34–50.50 | Pilot decision, support branch and map.md |
| Smart redaction | 50.89–70.14 | OCR review, masks, crop and reset |
| Export & proof | 70.54–86.81 | PDF snapshot, restore and proof-clean |
| Close | 87.21–93.98 | Shared AiPort and repo card |

## Audio edits

Raw times refer to morning-01.m4a. Parakeet ran locally. The silence pass and listening checks identified four cuts.

| Raw seconds | Removed | Kept |
|---|---|---|
| 66.61–66.89 | Partial “ri-” | Complete “right” at m-w157 |
| 82.29–82.39 | “uh” before the warning | “It can miss things” at m-w196 |
| 92.69–92.92 | “uh” after reload | “I can get” at m-w221 |
| 121.48–121.90 | “uh” at m-w287 | “writing” at m-w288 |

The first three cuts use the gap between kept words. The last uses an explicit drop. No whole line repeated. Pauses over 0.35 s shrink to 0.25 s, with 0.40 s between sections. The lead is 0.30 s and the tail is 0.50 s. Corrected word boundaries keep Control Z together and remove trailing silence after “it.”

The EDL omits camera, so cut.py writes only the audio and timing files. No crop, blur or code patch. To regenerate from this folder, run words.py raw/transcript.json m raw --media raw/morning-01.m4a, then cut.py edl.json and cues.py cut --out film.json with Python and the skill scripts.

## Screen direction

Each row starts at a spoken word in film seconds. Source seconds are marks within the named take.webm. Hold or trim between marks. Static sources use file references. Keep subtitles below the active controls and use only redact-safe from billing onward for the scan.

## Intro

| Spoken line | Film second and word | On screen | Source |
|---|---|---|---|
| Hi, I’m Lokesh. | 0.297 · Hi, | Open on the finished invoice guide with the presenter’s name. | intro / guide 2.165s |
| I built snapdoc to write guides like this one from screenshots. | 1.980 · snapdoc | Show snapdoc above the numbered screenshot. | intro / guide 2.165s |
| I wanted help with the writing, | 5.307 · I | Frame the original guide and the empty insertion point. | write / cursor 1.453s |
| but I didn't want AI quietly changing my instructions. | 7.717 · AI | Underline the unchanged instructions. | write / cursor 1.453s |
| I'm using recorded replies for this demo. | 10.107 · recorded | Point to the AI demo chip and keep it visible through writing and maps. | write / cursor 1.453s |

## Write & transform

| Spoken line | Film second and word | On screen | Source |
|---|---|---|---|
| So here's my guide to single sign-on. | 12.120 · So | Bring the single sign-on heading into focus. | write / cursor 1.453s |
| I type slash AI | 14.793 · slash | Show /ai at the cursor. | write / slash 4.101s |
| and ask for a quick sign-in check. | 16.313 · ask | Hold the sign-in request in the prompt. | write / prompt 7.155s |
| Here's the draft, still outside the guide. | 18.010 · Here's | Show the complete Verify access card with Accept and Discard. | write / review 11.500s |
|  | 19.027 · still | Trace the card boundary against the unchanged guide. | write / review 11.500s |
| Once I accept it, | 20.693 · accept | Land the heading and both list items together. | write / accepted 13.697s |
| the heading and both steps go in together. | 21.4 | Hold the previous view. | Same |
| One Control Z takes them all out. | 24.710 · Z | Remove the whole insertion in one undo. | write / undo 15.851s |
| Honestly, that was the bit I cared about the most. | 26.047 · Honestly, | Hold on the restored text and cursor. | write / undo 15.851s |
| Now this paragraph is a little dense. | 28.587 · Now | Highlight the dense paragraph. | write / selected 18.367s |
| Let's try it as steps. | 30.770 · Let's | Open the selection menu and point to the steps action. | write / menu 20.544s |
| I can compare the two. | 32.373 · I | Compare the original with the five proposed steps. | write / steps 23.459s |
| I'll keep the five steps. | 33.783 · keep | Replace the paragraph with the accepted list. | write / list 26.897s |

## AI process maps

| Spoken line | Film second and word | On screen | Source |
|---|---|---|---|
| A list gets awkward when the pilot can go either way. | 35.337 · A | Hold the linear list as the narration introduces a decision. | write / list 26.897s |
| I'll use slash flow to draw it out. | 39.397 · slash | Reveal /flow and its Process map entry. | maps / slash 3.700s |
|  | 40.277 · to | Show the generation request. | maps / generate 7.530s |
| If the pilot fails, | 41.173 · If | Center the inserted Pilot passed? diamond. | maps / inserted 14.134s |
|  | 41.733 · fails, | Follow No to Review claims and back to Map claims. | maps / inserted 14.134s |
| we go back and review the claims. | 42.423 | Hold the previous view. | Same |
| I would like a way to contact support too. | 44.467 · I | Open Change map. | maps / change 16.303s |
|  | 45.347 · contact | Highlight Contact support in the comparison. | maps / comparison 19.299s |
| There's the new branch. | 46.730 · There's | Show the saved Needs help branch. | maps / saved 24.167s |
| The map lives right in the Markdown file. | 48.123 · The | Open map.md in source view with the snapdoc-flow fence visible. | takes/maps/map.md lines 5–14 |
|  | 49.777 · Markdown | Emphasize the fence and the contact_support node together. | takes/maps/map.md lines 5–14 |

## Smart redaction

| Spoken line | Film second and word | On screen | Source |
|---|---|---|---|
| Back to the invoice. | 50.887 · Back | Return to the invoice screenshot with gray privacy covers intact. | redact-safe / billing 10.044s |
| I would hate to send someone a screenshot | 53.830 · screenshot | Frame the covered bank field without exposing the value. | redact-safe / billing 10.044s |
| with a bank account number in it. | 54.39 | Hold the previous view. | Same |
| So I use OCR to read the text on my laptop. | 56.603 · OCR | Show local text recognition in progress. | redact-safe / scan 12.269s |
| It spotted the IBAN. | 59.483 · It | Reveal the five candidate boxes. | redact-safe / suggestions 20.660s |
|  | 60.243 · IBAN. | Highlight the IBAN candidate. | redact-safe / suggestions 20.660s |
| It can miss things, | 61.200 · miss | Keep all suggestions visible for review. | redact-safe / suggestions 20.660s |
| so I check the boxes before I mask anything. | 62.320 · check | Follow the box outlines across the covered fields. | redact-safe / suggestions 20.660s |
|  | 63.680 · mask | Show the applied black masks. | redact-safe / masks 24.933s |
| I'll number this step and crop the screenshot. | 64.773 · number | Land the numbered callout. | redact-safe / step 27.435s |
|  | 66.177 · crop | Show the crop handles. | redact-safe / crop 30.555s |
|  | 66.737 · screenshot. | Show the cropped result. | redact-safe / cropped 37.024s |
| Even after I reload, | 67.390 · Even | Show the document after reload. | redact-safe / reload 40.754s |
| I can get the full image back. | 68.737 · I | Reopen the screenshot editor. | redact-safe / reopen 44.616s |
|  | 69.167 · full | Restore the full image with masks intact. | redact-safe / reset 46.805s |

## Export & proof

| Spoken line | Film second and word | On screen | Source |
|---|---|---|---|
| Watch the heading as I export. | 70.543 · Watch | Frame “Verify the credit” and the export tray. | export / ready 2.130s |
| I'm changing it now, | 72.367 · changing | Show “Verify the credit before approval” while the PDF renders. | export / typing 6.594s |
| but the PDF still says “Verify the credit”. | 73.493 · PDF | Show the original heading in the exported PDF. | export / PDF 12.096s |
| The masks are part of the image. | 75.717 · masks | Move down to the black masks in the flattened screenshot. | export / PDF 12.096s |
| Here's what's changed. | 77.697 · Here's | Highlight the changed lines in version history. | export / diff 21.739s |
| I can go back a version | 79.307 · back | Show the restored version and its Undo control. | export / restored 24.816s |
| and even undo that. | 81.027 · undo | Return to the previous state. | export / undo 26.398s |
| All 22 proof suites passed on this run, | 82.117 · All | Reserve the full frame for the isolated run’s 22/22 table. Block until captured. | proof-clean |
| including 20 exports at once. | 85.230 · 20 | Highlight the passing load row beside the 20-export test definition. | proof-clean + apps/server/test/proof/load.proof-suite.ts:21,40 |

## Close

| Spoken line | Film second and word | On screen | Source |
|---|---|---|---|
| If you're curious how I wired this up, | 87.213 · If | Show the AiPort interface and stream signature. | apps/server/src/ports.ts:405–414 and apps/server/src/app.ts |
| writing and maps share AiPort. | 89.370 · writing | Connect Writing and Process maps to the same AiPort. | apps/server/src/ports.ts:405–414 and apps/server/src/app.ts |
| Here's the repo and how to run it. | 91.743 · Here's | Hold https://github.com/lokeshrana9999/snapdoc and npm install && npm start through the tail. | plans/phase8/plan.md and package.json |

## Subtitles and flashes

Subtitles follow the read, including “Honestly” and “I would hate to send.” Recognition errors are corrected. No confirmed change in meaning. Flash above the subtitles in order — Lokesh, Recorded replies, SSO, /ai, Ctrl+Z, /flow, OCR, IBAN, 20 concurrent exports, AiPort. Keep the export count conditional on the clean proof take.

## Evidence needed before build

The saved Markdown view comes directly from takes/maps/map.md. Show the actual source, including the fence and Contact support. No local path or editor sidebar.

“All 22 proof suites passed on this run, including 20 exports at once” (m-w266–m-w278) is unsupported by the current table. It records 21/22 and the load retry passed separately. The test defines 20 concurrent exports. The orchestrator must run verify alone, then the capture pass must record proof-clean and replace both placeholder cues with measured marks. Never combine the old table and retry into one passing run.

## Owner decision

Approve the cue plan before build. If the isolated run passes all 22, no wording decision remains. If it falls short, choose between dropping the proof sentence and recording the actual result.
