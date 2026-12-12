# Trace · Snapdoc design system

## What changed from round 2

Pressroom’s cover, serif scale, hard outlines and poster colours go away. The numbered step becomes the recurring visual element. Use it in the outline, beside the instruction, on the screenshot, inside the map and on paper. The same person should be able to fix a capture and verify the resulting SOP without learning a second layout.

[Editor](../../prototypes/final-r3/editor.html) · [Map](../../prototypes/final-r3/flow.html) · [Studio](../../prototypes/final-r3/annotate.html) · [PDF](../../prototypes/final-r3/pdf.html) · [Comparison](r3/compare.md)

![SSO guide at desktop width](r3/shots/editor.png)

## Reading surface

Start with one continuous Markdown editor. Reserve the central 760 px for writing at desktop size. At 1440 px use 58vw up to that cap. A 66 px sticky header keeps the workspace, local status, history and PDF action stable. Under it leave 55 px to the first title. Set the outline 4vw from the left, align its first control with the title, and key each 106 px capture thumbnail by heading ID. Never truncate a step number. Update the reading position at 55% viewport height. Keep focus and selection in the manuscript during scrolling.

Leave 30 px between screenshot and contextual note. Use one short rule to attach privacy or replacement actions to their own capture. No permanent inspector. At 1000 px fold notes under the capture, move the outline to a header popover in production and let the manuscript use 90% of the width. The study hides its thumbnail rail at this width. At 850 px drop breadcrumbs and secondary labels. Keep tap targets at least 44 px on touch. Allow internal pan on broad tables and diagrams. Preserve the full resolution underneath.

## Material and type

| Role | Value | Use |
|---|---|---|
| Ink | #202F32 / #394949 | Heading / reading text |
| Quiet | #637373 | Metadata on white |
| Action | #086C5E / #E6F4EF | Commit, selected step / tint |
| Proposal | #6551BF / #F2EFFF | AI and selected graph node |
| Caution | #946120 / #FFF9EF | Decisions and candidate fields |
| Paper | #FFFFFF / #E9EFED | Page / preview surround |
| Rule | #DFE6E3 | Hairline separating contexts |

Bundled Inter 400, 500, 600, 700. Title 32/40, tracking −1.35 px. Step 20/27, tracking −0.65 px. Body 15/26. Controls 13 medium. Metadata 12 regular. Code 13/21 monospace. Buttons 36 px tall on desktop with 9 px corners. Captures 12 px corners. Lift only an interactive capture, floating palette or overlay. Pair each status colour with a verb, label or icon. Use a 2 px violet focus ring, offset 3 px. Keep a visible caret in editable content.

## Finishing a procedure

- **Map.** Summarize the main path above step one. Give the full branch graph its own editing space. Use stable coordinates and shared SVG on paper. Number source steps, label checks and outcomes, reserve gaps for route labels. Source shows the complete fenced block. Validate on Apply and preserve invalid drafts. Walk the successful path by default. Expose Stop and keep manual navigation available.
- **Writing.** Slash opens at the insertion point in production. Offer heading, table, checklist, code, screenshot and map. Keep the current paragraph visible while reviewing rewrite, grammar, shortening or steps. Accept once, undo once. Escape restores selection. The study uses a centered dialog and an active paragraph.
- **History.** Pair a word-level deletion and insertion with an image thumbnail and counts of moved, retained or removed marks. Include time, version and author. Restoring should create a recoverable revision. Warn on unsaved local changes.
- **Studio.** Keep Arrow, Rect, Text, Blur, Crop, Step and Spotlight in a single order. Distinguish the numbered pin from the translucent candidate box and the opaque accepted mask. Offer one-field and whole-set acceptance. Keep mask geometry in original image space. Manual blur is cosmetic. Flatten redactions before publishing and exclude raw pixels. Show a replacement preview, keep drawings, reset recognition and require placement review.
- **Paper.** Freeze revision and metadata when the job starts. Leave the tray out of the typing path and announce ready once. On A4 use 16 mm side margins, an understated brand line, title, owner, version, explicit date, audience and anchored footer. Keep the map and figures whole. Include native heading bookmarks and a clickable on-screen index. The [sample](../../prototypes/final-r3/SSO-onboarding.pdf) uses Acme Cloud from the screenshots with illustrative metadata.

## Motion

| Event | Target | What stays stable |
|---|---|---|
| Button press / release | 110 / 180 ms, scale .98 → 1 | Hit area and focus ring |
| Popover, tray, step | 260–280 ms, opacity and 6 px rise | Text baseline after settling |
| AI review | Buffer words every 30–60 ms, 260 ms bounds transition | Original text, Discard and undo target |
| Map generation | 320 ms fade, 75 ms offsets capped at six | Validated geometry and wire endpoints |
| Drag / connect | One transform or preview path per frame | Saved graph until release |
| Change / walk | Compare by stable ID, 1550 ms per stop | Visible branch labels and stop action |
| Scan / stamp | 1250 ms single pass / 280 ms settle | Image position and field geometry |
| Spotlight / swap | 200–280 ms opacity | Uncropped coordinates |

Use cubic-bezier(.2,.75,.22,1) for entrances. Interrupt the previous transition on reversal. Animate transforms and opacity only for decoration. Restrict necessary SVG geometry writes to the active gesture. Keep shadows, filters, layout and large images static. Under reduced motion show complete content immediately, omit scans and stagger, use instant anchor jumps and retain deliberate playback with discrete states. Never wait on animation completion for a save. Check both preferences, touch, Escape and focus return against the [motion gates](phase75-plan.md).

The HTML studies use local fixtures, synthetic timing and page-local state. The production plan specifies the one-day subset and follow-up work.
