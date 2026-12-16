# How snapdoc works

## What you will build

In five minutes you will turn a blank page into a finished **Check an invoice** guide with steps, a masked screenshot, a process map, and a downloadable PDF.

![Finished Check an invoice guide with steps, masked screenshot, and process map](./images/finished-guide.png)

Use a sample invoice screenshot while you practise so you never expose real customer details.

The tour follows this path. Each box is one section below.

```snapdoc-flow
{
  "v": 1,
  "nodes": [
    {"id":"new","kind":"start","label":"Create a blank guide","x":100,"y":80},
    {"id":"ai","kind":"step","label":"Draft steps with AI","x":300,"y":80},
    {"id":"shot","kind":"step","label":"Add and mark a screenshot","x":500,"y":80},
    {"id":"hide","kind":"step","label":"Hide private details","x":700,"y":80},
    {"id":"map","kind":"step","label":"Draw a process map","x":700,"y":240},
    {"id":"hist","kind":"step","label":"Check version history","x":500,"y":240},
    {"id":"pdf","kind":"step","label":"Export a PDF","x":300,"y":240},
    {"id":"share","kind":"end","label":"Share the finished guide","x":100,"y":240}
  ],
  "edges": [
    {"from":"new","to":"ai"},
    {"from":"ai","to":"shot"},
    {"from":"shot","to":"hide"},
    {"from":"hide","to":"map"},
    {"from":"map","to":"hist"},
    {"from":"hist","to":"pdf"},
    {"from":"pdf","to":"share"}
  ]
}
```

## Create a blank guide

Start a fresh guide so your practice stays separate from the sample documents.

1. Click **Documents** (1) in the top bar.
2. Click **New guide** (2).
3. Type `# Check an invoice` and press Enter.

![Documents menu with New guide, Rename, Delete, and the Saved indicator](./images/new-guide.png)

snapdoc opens a blank page and saves as you type. **Saved** (3) appears in the top bar once your text is on disk. You can rename the guide at any time with **Rename** or move it to trash with **Delete**.

## Draft steps with AI

Use AI to draft the first steps at your cursor, then review before anything enters the guide.

1. Place your cursor on an empty line under the title.
2. Type `/ai` and pick **Write with AI** (or press `Ctrl+J`).
3. If the header shows **AI demo** (1), enter `Draft a sign-in check` (or click **AI demo** to copy it). With a signed-in Claude CLI, ask for two steps to check an invoice instead.
4. Click **Generate**, read the proposal (2), and click **Accept** (3).

![AI review card showing the proposed Verify access steps and Accept button](./images/ai-review.png)

Nothing touches your guide until you click **Accept**, and `Ctrl+Z` undoes the whole insertion in one step. In demo mode, edit the heading and two lines to read **Verify the credit**, `1. Open the invoice.`, and `2. Find Credit Applied and check the amount.`

You can also select existing text and open **AI** in the toolbar to **Rewrite**, **Shorten**, **Fix grammar**, or **Turn into steps**.

## Add and mark a screenshot

Point your reader straight to the row they need to check.

1. Press Enter twice after the numbered list to start a plain line, then paste, drag, or insert an invoice screenshot with the toolbar **Insert image** button.
2. Click the screenshot to open the image editor.
3. Choose **Rectangle** (`R`) and drag around the **Credit Applied** row.
4. Choose **Step number** (1) and click beside the row to place marker `1` (2).

![Image editor with Step number selected and red marker beside Credit Applied](./images/annotator.png)

The rectangle and step badge sit on a separate layer, so you can move or restyle them later without harming the screenshot. Leave the editor open for the next step.

## Hide private details

Scan the screenshot for sensitive text and cover it with opaque masks before you share the guide.

1. Click **Suggest redactions** in the image editor's top bar.
2. Check each dashed **Candidate** box (1) against the **Suggested redactions** list (2).
3. Click **Mask** on individual entries or **Mask all 5** (3) to cover every match in one undo step.
4. Choose **Mask** (`M`) and drag over anything else you want hidden, such as a customer name, then click **Done**.

![Suggested redactions highlighting sensitive fields with Mask all 5 button](./images/redaction.png)

Dashed boxes are only previews; only solid dark masks hide text. Check every mask in the exported PDF before sharing, because the original screenshot file is kept intact for editing.

## Draw a process map

Show what happens when the credit amount is wrong and needs a follow-up.

1. Click on a blank line below the screenshot, type `/flow` (or `/map`), and press Enter.
2. Choose **Start blank** (or **From steps** to build from numbered headings, or **Generate** when AI is ready).
3. Use **Add node** and **Connect** in the map toolbar (2) to draw the five-step map (1), linking **Correct?** to **Approve** (`Yes`) and **Ask billing** (`No`), and **Ask billing** back to **Find credit**.

![Process map editor showing the five-step invoice check and Map tools toolbar](./images/process-map.png)

The map stays editable inside the guide and prints as sharp vector graphics. On a narrow screen, swipe sideways across the map to view every step.

## Check version history

Save a checkpoint before making changes so you can compare or revert later.

1. Click **History** in the top bar and click **Save version**.
2. Close History and add a note at the bottom of the guide: `If the amounts differ, ask billing.`
3. Reopen **History**, pick your earlier version in **Versions** (1), and read **Changes** (2).

![Version history drawer comparing an earlier checkpoint with the added note](./images/history.png)

Crossed-out lines show what would be removed if you click **Restore this version**. Restoring saves your current state first, so **Undo** brings it straight back. Close History to keep your current text.

## Export a PDF

Export runs in the background so you can keep editing while snapdoc builds the file.

1. Click **Export PDF** (1) in the top bar.
2. Open **Exports** (2) in the bottom-right corner and click **Download** once the job shows **Ready**.

![Completed guide with Export PDF button and ready download in the Exports tray](./images/export.png)

The downloaded file is named after your guide's heading and captures the exact version at the moment you clicked **Export PDF**. Open it to check page breaks and masks before sharing.

## Fix it

**AI is off or needs sign-in.** Click the AI chip in the top bar (**AI off** or **AI · sign in**) to copy the install or sign-in command, then click **Check again**. To try recorded examples with no account and no network, restart snapdoc with `AI_ADAPTER=fake` and click **AI demo** in the top bar.

**Draft closed while you were typing.** Editing the guide while an AI card is open closes the draft so it cannot land in the wrong place. Click **Retry** to run your prompt against the updated text, or **Edit prompt** to change it first.

**`/ai` or `/map` will not open.** Both commands work only on a plain paragraph outside tables and lists. Click below the table, or press Enter twice to leave a list, then try again.

**Deleted a guide by mistake.** Open **Documents** (1), find the guide under **Trash**, and click **Restore** (2).

![Documents menu showing Trash section and Restore button for a deleted guide](./images/restore-guide.png)

Trashed guides keep their text, screenshots, and version history until you restore them.

## Shortcuts

| Action | Where | Keys |
| --- | --- | --- |
| Open the block menu | Editor | `/` |
| Open AI at the cursor | Editor | `Ctrl+J` |
| Bold, italic, link | Editor | `Ctrl+B`, `Ctrl+I`, `Ctrl+K` |
| Undo, redo | Editor and image editor | `Ctrl+Z`, `Ctrl+Shift+Z` |
| Close card, menu, or dialog | Anywhere | `Esc` |
| Select tool | Image editor | `V` |
| Rectangle, ellipse, arrow, text | Image editor | `R`, `O`, `A`, `T` |
| Blur, mask, crop | Image editor | `B`, `M`, `C` |
| Step number, spotlight | Image editor | `N`, `S` |
