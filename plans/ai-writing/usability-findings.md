# snapdoc usability findings

These are the bugs and UI/UX issues found by using the app the way a user would. The owner's own notes come first, then the blind test by Astra.

Each finding gives:
- **where:** the screen and the control
- **steps:** what was done, in order
- **expected / actual**
- **severity:** S1 is broken or data loss, S2 confusing or blocks a task, S3 polish
- **evidence:** a screenshot path

## owner notes (2026-12-13, app at http://127.0.0.1:3000, Claude CLI adapter)

### O1 · S1 · Write with AI times out with real Claude
- **fixed** (5ab1dff)
- **where:** the "How snapdoc works" doc, at an empty line under "Accept and edit the two steps"; Write with AI composer, Write here mode.
- **steps:** Open Write with AI, enter an instruction, click Generate.
- **expected:** a draft streams into the card.
- **actual:** the card shows "Couldn't finish · AI timed out." with Retry and Discard.
  - The server log has `POST /api/ai/run` (req-3z) with no completion line.
  - `/api/ai/status` reports `claude-cli` ready, version 2.1.336.
  - The server's default timeouts are 20 s to first byte, 25 s idle and 60 s total (`DEFAULT_AI_TIMEOUTS`).
- **also:** the error card overlaps the screenshot below the caret and covers its top bar.

### O2 · S2 · Every selection transform is disabled on ordinary text
- **fixed** (5ab1dff)
- **where:** the toolbar AI menu, with a whole paragraph selected. The paragraph contains bold words and an inline code span.
- **expected:** Rewrite, Shorten and Fix grammar are available for a normal paragraph.
- **actual:** all four rows are disabled.
  - Rewrite, Shorten and Fix grammar say "Select text with the same formatting throughout."
  - Turn into steps says "needs a plain paragraph: no formatting, links, code or images."
  - So any paragraph with one bold word can't be transformed. The rule is too strict for real docs, and the menu offers no way forward.

## blind test (Astra)

<!-- Astra appends findings below, one section per finding, as it finds them. -->

### O1 (retest)
- **where:** How snapdoc works, empty line after the paragraph under Accept and edit the two steps.
- **steps:** /ai → Write here → “Write two steps to check an invoice credit.” → Generate, AI ready on port 3100.
- **expected:** A reviewable draft.
- **actual:** No timeout this run. Still running at 7.4 s, Accept available by 13.5 s. Chromium reported HTTP 200 then ERR_ABORTED despite the usable review. Cannot confirm backend or error-card overlap from this run.
- **evidence:** C:\Users\lokes\AppData\Local\Temp\sd-blind\shots\real.png, C:\Users\lokes\AppData\Local\Temp\sd-blind\shots\real2.png

### O2 (retest)
- **where:** How snapdoc works → AI actions.
- **steps:** Select from “In Write here” through “sign-in” using Home and Shift+End. Also select the Type Check an invoice paragraph with Ctrl+Shift+Down.
- **expected:** Transform prose containing inline formatting.
- **actual:** Reproduced all four restrictions even on part of a paragraph. Including the trailing break changes the explanation to select within one paragraph, even when only one paragraph of words is highlighted. Status confirms Claude CLI 2.1.336.
- **evidence:** C:\Users\lokes\AppData\Local\Temp\sd-blind\shots\mixed.png, C:\Users\lokes\AppData\Local\Temp\sd-blind\shots\docs.png, C:\Users\lokes\AppData\Local\Temp\sd-blind\shots\o2.png, C:\Users\lokes\AppData\Local\Temp\sd-blind\shots\status.png

### B1 · S2 · Documents only switches between existing guides
- **fixed** (a80c765, 4b4ab91)
- **where:** Desktop header and Documents dropdown
- **steps:** Open Documents on How snapdoc works and inspect available actions.
- **expected:** Create a blank guide and manage names or delete a practice copy.
- **actual:** Only seven existing document links. No visible create, rename or delete controls, despite guide instructions to use a blank practice page.
- **evidence:** C:\Users\lokes\AppData\Local\Temp\sd-blind\shots\docs.png

### B2 · S2 · AI demo described in guide is missing from header
- **fixed** (810f98d, 3cd3433)
- **where:** Header AI status
- **steps:** Follow the demo instructions and open the AI badge.
- **expected:** Choose demo before sending a prompt.
- **actual:** The badge only describes signed-in Claude. No demo switch or instructions for enabling it.
- **evidence:** C:\Users\lokes\AppData\Local\Temp\sd-blind\shots\status.png, C:\Users\lokes\AppData\Local\Temp\sd-blind\shots\docs.png

### B3 · S2 · No discoverable process map insertion
- **fixed** (af496d5)
- **where:** Editor slash menu and toolbar
- **steps:** Browse / then type /map in a paragraph.
- **expected:** Insert an editable process map.
- **actual:** No matching blocks. Full menu ends at Image and toolbar has no map control.
- **evidence:** C:\Users\lokes\AppData\Local\Temp\sd-blind\shots\slash.png, C:\Users\lokes\AppData\Local\Temp\sd-blind\shots\map.png

### B4 · S2 · Write here rejects a plain cursor far from a link
- **fixed** (5ab1dff)
- **where:** Ctrl+J inside prose
- **steps:** Link “checks” then put the caret inside “the” after the link and press Ctrl+J.
- **expected:** Insert at an unformatted caret or explain which part prevents drafting.
- **actual:** “Move to a plain paragraph” with only Close. Even unlinked words are blocked. Same action on a separate plain line opens the prompt.
- **evidence:** C:\Users\lokes\AppData\Local\Temp\sd-blind\shots\middle.png, C:\Users\lokes\AppData\Local\Temp\sd-blind\shots\middle2.png, C:\Users\lokes\AppData\Local\Temp\sd-blind\shots\link.png

### B5 · S2 · Typing anywhere throws away the AI prompt
- **fixed** (5ab1dff)
- **where:** Draft in middle of Confirm payment today
- **steps:** Generate, Stop, Retry, then type NOW in an unrelated heading while writing.
- **expected:** Keep the instruction available for retry.
- **actual:** After 0.55 s the draft closes on edit. Only Close remains. Unlike Stop there is no Retry or Edit prompt.
- **evidence:** C:\Users\lokes\AppData\Local\Temp\sd-blind\shots\stop.png, C:\Users\lokes\AppData\Local\Temp\sd-blind\shots\typed.png

### B6 · S2 · Edited prompt produces a literal placeholder joined to the next word
- **fixed** (5ab1dff)
- **where:** Mid-sentence Write here
- **steps:** Before today, generate “insert one word: online”, Edit prompt, replace with “insert securely”, Generate and Accept.
- **expected:** Confirm payment securely today.
- **actual:** After 7.6 s review and accepted text both show “Confirm payment [confirm]today”. Undo works. AI output may vary.
- **evidence:** C:\Users\lokes\AppData\Local\Temp\sd-blind\shots\midreview.png, C:\Users\lokes\AppData\Local\Temp\sd-blind\shots\edited.png, C:\Users\lokes\AppData\Local\Temp\sd-blind\shots\midaccepted.png

### B7 · S3 · Opening a fresh screenshot logs a 404
- **fixed** (af496d5)
- **where:** Edit screenshot
- **steps:** Insert docs.png via toolbar and open Edit screenshot for the first time.
- **expected:** Editor loads without resource errors.
- **actual:** Chromium reports HTTP 404 for /api/docs/02-webhook-delivery-runbook/edits/380160432593371a.png. Editor still opens. Screenshot shows resulting state.
- **evidence:** C:\Users\lokes\AppData\Local\Temp\sd-blind\shots\tools2.png

### B8 · S2 · Summary invents missing content and numbered placeholders
- **fixed** (5ab1dff)
- **where:** Summarise document, Claude CLI
- **steps:** On Invoice checks with linked prose, two screenshots and a table, generate at an empty line.
- **expected:** Describe visible content accurately.
- **actual:** 8 s later summary calls populated Details empty and claims unresolved [1], [2], [3] placeholders absent from the visible guide. Review needed.
- **evidence:** C:\Users\lokes\AppData\Local\Temp\sd-blind\shots\summaryai.png, C:\Users\lokes\AppData\Local\Temp\sd-blind\shots\paste.png, C:\Users\lokes\AppData\Local\Temp\sd-blind\shots\table.png

### B9 · S3 · Download keeps old document name after rename
- **fixed** (af496d5, 3cd3433)
- **where:** PDF export
- **steps:** Replace the runbook title with H1 Invoice checks, export and download.
- **expected:** Filename reflects Invoice checks.
- **actual:** Tray and PDF title say Invoice checks, downloaded file is 02-webhook-delivery-runbook.pdf.
- **evidence:** C:\Users\lokes\AppData\Local\Temp\sd-blind\shots\pdf.png, C:\Users\lokes\AppData\Local\Temp\sd-blind\shots\opened.png

### B3 (follow-up)
Correction to B3. /process finds Flow, subtitled Process map. /map still returns no matches. The issue is discovery by the visible word “map”. Evidence in C:\Users\lokes\AppData\Local\Temp\sd-blind\shots\process.png

### B10 · S3 · Phone map hides Start with no scroll cue
- **fixed** (af496d5, 4b4ab91)
- **where:** 390×844 process map
- **steps:** Open two nodes side by side, tap Add node and name the third.
- **expected:** Keep orientation with a visible way to see the full flow.
- **actual:** Start moves off the left edge, leaving only a sliver and arrow. No visible scroll indicator or fit control.
- **evidence:** C:\Users\lokes\AppData\Local\Temp\sd-blind\shots\phoneflow2.png, C:\Users\lokes\AppData\Local\Temp\sd-blind\shots\phone3.png

### B3 (isolated to tables)
The initial /map test was in a table. Both /map and /process find Flow in a plain paragraph. In a table /map and /ai silently disappear with “No matching blocks”. Expected a hint to move outside the table. Map creation, keyboard rename and keyboard connection succeeded outside it. Evidence in C:\Users\lokes\AppData\Local\Temp\sd-blind\shots\mapagain.png, cellmap.png, cellai.png and connect.png

### B11 · S2 · Shorten makes the heading longer
- **fixed** (5ab1dff)
- **where:** Heading → Ctrl+J → Shorten
- **steps:** Select “Check balance NOW”, Ctrl+J, ArrowDown, Enter.
- **expected:** Shorter wording or feedback that it is already concise.
- **actual:** After 4.6 s returns “Check your balance now.”, 23 characters instead of 17, identical to the earlier Rewrite.
- **evidence:** C:\Users\lokes\AppData\Local\Temp\sd-blind\shots\headshort.png, C:\Users\lokes\AppData\Local\Temp\sd-blind\shots\headingrewrite.png

### summary
**11 new findings** — 0 S1, 8 S2, 3 S3. Owner retests counted separately. O1 did not recur. O2 reproduced even with one bold word.

**Five issues with the most impact**

1. B5 — Typing in another heading discards the live AI prompt with no retry.
2. B1 — Documents offers no visible way to create or delete a guide.
3. O2 — A single bold word disables all four selection actions.
4. B8 — The summary called a populated section empty and invented missing placeholders.
5. B6 — An edited prompt inserted “[confirm]today” into the sentence.

**Coverage limits** — No visible AI demo switch or create/delete controls. I cleared a throwaway guide and renamed it through its first H1. List drafting and several selection transforms were disabled, so I could only test their messages. B3 was specific to table cells. Both /map and /process worked in normal paragraphs.

**Real AI timings** — Empty-line draft ready between 7.4 and 13.5 s. Mid-sentence draft 5.5 s, edited prompt 7.6 s, summary 8.0 s. Stopped one run around 1 s and interrupted its retry by typing at 0.55 s. Plain Rewrite, Shorten and Fix grammar each displayed 2.9 s and Turn into steps displayed 3.3 s. End-to-end waits were roughly 5–7 s. Heading Rewrite took 6.0 s, Retry 5.6 s, Shorten 4.6 s and Fix grammar 4.4 s.

Immediate reload preserved typing, two tabs raised a conflict, and both exported PDF pages opened in Chromium.
