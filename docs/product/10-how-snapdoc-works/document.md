# How snapdoc works

## Verify the credit

1. Open the invoice.
2. Find Credit Applied and check the amount.

Make this guide on a blank practice page. Use a sample invoice so you can try masking without exposing customer details.

## Start a draft

Type **Check an invoice** as a heading. On the next line type `/ai` and choose **Write with AI** (1).

![Write with AI in the slash menu and the Saved indicator](./images/editor-slash.png)

The card opens at your cursor. **Saved** (2) tells you when your edits are on disk.

## Accept and edit the two steps

In **Write here**, ask for two steps to check an invoice. Click **Generate**. In AI demo, use `Draft a sign-in check` for the recorded example below. Review the draft (1) and click **Accept** (2).

![The recorded Verify access draft beside Accept](./images/ai-review.png)

The draft is now editable. For the demo, replace its heading and both lines with the example above. You can undo the whole insertion in one step.

## Mark the amount

Paste an invoice screenshot below the list. Click the image. Draw a **Rectangle** around the Credit Applied row. Choose **Step number** (1) and click beside the row (2).

![Step number tool and the red marker beside Credit Applied](./images/annotator.png)

The red number points to the row your reader needs. Leave the image open.

## Hide account details

Click **Suggest redactions**. Match each dashed box (1) to its entry (2). Choose **Mask all** (3) if all should be hidden. Drag **Mask** across any remaining private details, then click **Done**.

![An account number flagged for review and the Mask all button](./images/redaction.png)

Only solid masks hide text. Check the result and share the exported PDF. The original image still contains the details.

## Show what to do if the amount differs

On a blank line below the image, type `/flow` and choose **Start blank**. Copy the map (1) with **Add node** and **Connect** (2). Link **Correct?** to **Approve** for yes and **Ask billing** for no.

![Invoice check with a return path from Ask billing to Find credit](./images/process-map.png)

The return arrow shows where to resume after billing replies.

## Review an earlier version

Open **History** and choose **Save version**. Add a note about contacting billing, then reopen **History**. Select your earlier version (1) and read **Changes** (2).

![Version history showing the billing note crossed out in the restore preview](./images/history.png)

The crossed-out line would disappear on restore. Close History to keep your current text.

## Download the guide

Click **Export PDF** (1). Open **Exports** (2) and choose **Download** when the job says **Ready**.

![Export PDF above the completed invoice guide and its download link](./images/export.png)

The PDF keeps the version you exported. Open it and check the masks before sharing.

## Shortcuts

| Action | Keys |
| --- | --- |
| Open AI in a paragraph | Ctrl+J |
| Draw a rectangle | R |
| Place a step number | N |
| Mask a region | M |
| Undo | Ctrl+Z |
