# Round 3 · A guide that stays current

![Pair, Cutline, Replay and Trace in reading order](shots/directions.png)

**Trace wins.** Follow the reader’s eyes from the numbered outline to the step, then to the matching mark inside the capture. A small note alongside it can explain a change without shifting the text. Continuous prose also leaves room for a runbook’s log snippets and tables. Borrow Pair’s step selection and Cutline’s larger working area when editing a capture.

Scores are my design judgments after desktop inspection at 1440 × 940, out of five per criterion. Buildability assumes the existing Snapdoc editor and one day for the core interaction. No customer testing was performed.

| Study | Serenity | Intuitive | Craft | Trupeer fit | Originality | Buildability | Total |
|---|---:|---:|---:|---:|---:|---:|---:|
| [Pair](../../../prototypes/r3/reed-1.html) · [film](motion/reed-1.webm) |5|5|4|5|4|3|26|
| [Cutline](../../../prototypes/r3/reed-2.html) · [film](motion/reed-2.webm) |4|4|5|4|5|3|25|
| [Replay](../../../prototypes/r3/tide-1.html) · [film](motion/tide-1.webm) |3|4|4|5|5|2|23|
| [Trace](../../../prototypes/r3/tide-2.html) · [film](motion/tide-2.webm) |5|5|5|5|3|5|28|

- **Pair** holds the screen still while the highlighted instruction changes. The stamp makes two instructions on one capture easy to distinguish. Switching screens while selecting prose and translating this layout to paper both need extra work.
- **Cutline** makes excellent use of horizontal space. The thumbnail pointer makes a jump from billing to the state diagram easy to follow. One caption per screen leaves little room for nested steps, code and tables.
- **Replay** makes the move from a recording to an incident runbook tangible. The playhead competes with the real telemetry. A fabricated time axis would mislead someone opening plain Markdown. Reserve it for recordings with known timestamps.
- **Trace** keeps the page still when a suggestion is accepted and preserves landmarks during review. Its weak point is width. On compact screens put the note below the image. Use the full screenshot studio for small fields.

## Final inspection

[Editor](shots/editor.png) · [review](shots/review.png) · [slash](shots/slash.png) · [history](shots/history.png) · [export](shots/tray.png) · [map](shots/flow.png) · [studio](shots/annotate.png) · [paper](shots/pdf.png)

[Editor film](motion/editor.webm) · [Map film](motion/flow.webm) · [Capture film](motion/annotate.webm) · [PDF film](motion/pdf.webm) · [Three-page sample](../../../prototypes/final-r3/SSO-onboarding.pdf)

Open the HTML files directly from this checkout. Local scripts, fonts and assignment fixtures are required. Click a step number to move it. Use / for insertion and Edit with AI for paragraph review. Map prompts use comma-separated steps or an added review node. Try a vacant grid cell, then Connect and a destination. Screenshot swap accepts a local file. Undo returns to the original.

These are independent studies. AI, scan regions, history and job progress use fixtures. The studio opens on checkout to show all sensitive types. The SSO editor links to each respective capture. The editor strip summarizes the happy path. The map and printed sample share full SVG geometry. Edits are in memory per page. The PDF is a fixed example with flattened masks. Never use the prototype for confidential material.

Reproduce with [capture.mjs](capture.mjs) and a study stem, [finals.mjs](finals.mjs) for the four scripted journeys, [check.mjs](check.mjs) for viewport and motion checks, and [print.mjs](print.mjs) for Chromium output. Run from repository root with Node.

## Independent runs

Both used gpt-6.3-astra through codex-org. [Reed brief](sub-reed-prompt.md) · [notes](reed.md) · [result](sub-reed-out.md) · [Tide brief](sub-tide-prompt.md) · [notes](tide.md) · [result](sub-tide-out.md).
