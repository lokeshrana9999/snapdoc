# Snapdoc film v4 — The copy I sent

**Finished, rendered and committed.**

- [Watch the 1080p film](film/phase8/v4/out/snapdoc-demo-v4.mp4) — 17.99 MB
- [Watch the 720p copy](film/phase8/v4/out/snapdoc-demo-v4-720p.mp4) — 11.31 MB
- [Vision and script](film/phase8/v4/VISION.md)
- [Production and verification notes](film/phase8/v4/README.md)

**Duration — 2:17**

## The idea

Follow a developer preparing a guide for a colleague. He writes the instructions, marks up a screenshot, explains how he handles a more complicated guide, and returns to the invoice for the payoff.

The heading he originally wrote survives in the exported PDF, even though he changes it during export. Version history brings that exact version back.

The film spends **102.55 seconds at full-window scale**, with ten brief detail moves. Captions sit below the application throughout.

## Beat sheet

| Time | What happens |
|---|---|
| 0:00 | Open the invoice guide from Documents |
| 0:08 | Type a Markdown heading above the screenshot |
| 0:16 | Open the screenshot editor |
| 0:23 | Run local OCR and inspect five suggestions |
| 0:31 | Apply the masks |
| 0:37 | Add a numbered callout and crop |
| 0:44 | Reopen and reset the crop |
| 0:51 | Switch to the single sign-on guide |
| 0:58 | Request and review an AI draft |
| 1:06 | Accept the draft and undo it |
| 1:14 | Transform the existing paragraph into five steps |
| 1:22 | Generate a process map |
| 1:31 | Explain the failed pilot and add a support branch |
| 1:39 | Return to the invoice and start exporting |
| 1:47 | Change the heading and inspect the PDF |
| 1:55 | Compare the exported version in History |
| 2:03 | Restore the version and undo the restore |
| 2:10 | Repository and installation command |
| 2:17 | End |

## Full narration

> I was writing a guide in Snapdoc for someone who needed to check whether a credit had actually come off an invoice.
>
> So above the screenshot I type two hash marks and a space, and you can see the heading appear in the outline as I write.
>
> Now, I want them to see where the credit is, but there's also a bank account number over on the left.
>
> I run the text recognition locally, and it picks up five things here, including the bank account number.
>
> It can miss things, so I check the picture myself before I mask all five.
>
> Then I put a number next to the bit I want them to look at, and crop the picture around it.
>
> I can even reload the page and get the rest of the picture back if I've cut off too much.
>
> Where I got stuck on this other guide was how to explain what to do before you invite the whole team.
>
> I'm using recorded AI replies for this demo, so when I ask for a sign-in check, here's the draft I get.
>
> When I accept it, the heading and both steps go in together, which means I can undo the whole thing in one go.
>
> What I'd actually keep is this paragraph, but split into steps so you can see exactly when to test the connection.
>
> The trouble with that last step is that it assumes the test works, so I use a process map to show both outcomes.
>
> If the pilot fails, we go back and review the claims, and I can add another path for someone who needs help.
>
> That gives them a way to contact support. Now, back on the invoice guide, watch the heading as I export the PDF.
>
> I added the words before approval while it was rendering, but the copy I sent still says Verify the credit.
>
> So if someone calls me about that copy, I can open the history and see exactly what I changed.
>
> I can bring back the version they're looking at, and then undo the restore when we're done.
>
> If you'd like to try it yourself, here's how to run Snapdoc locally.

## Verification

| Check | Result |
|---|---|
| Automated delivery checks | **0 errors** |
| Review snapshots | 125 inspected |
| Integrated loudness | −16.42 LUFS |
| True peak | −1.80 dBTP |
| Voice above music before mastering | 19.7 dB RMS |
| Video | H.264, 24 fps |
| Audio | AAC, 48 kHz |
| Faststart | Passed both files |
| Recorded AI disclosure | Visible throughout |
| Privacy | Covered sample, additional owner-name cover |
| Music and effects | Original, locally synthesized |
| Previous films | Untouched |

I checked the editorial copy against the source register and product documentation. Both deliverables decoded successfully. I reviewed the snapshot sheets and selected frames at native 720p resolution.

The smallest incidental billing text remains difficult to read at full-window scale. The important fields, process-map branches and heading comparison receive closer views.

## Helpers

- **p8-v4-helper-1** — Recorded the Documents menu, invoice opening and Markdown typing using Playwright.
- **p8-v4-helper-2** — Generated and verified all 18 Kokoro `am_fenrir` narration reads.

I handled the remaining captures, direction, editing, score, mixing, rendering and verification.

The opening capture filters a duplicate invoice title from the recording session. The invoice sequence combines separate real captures using covered sample images. No replacement UI was drawn.

## Commits

- `b26caec` — Phase 8: film v4 vision
- `e2ba30e` — Phase 8: film v4

Media remains gitignored. Nothing was pushed.

## What to review

I'd watch the **720p version first**, particularly these three sections.

- **0:00–0:16** — Whether the full application feels sufficiently prominent from the opening.
- **0:51–1:39** — Whether Fenrir's longer, conversational narration feels natural alongside the AI and map demonstrations.
- **1:39–2:10** — Whether the heading change, exported PDF and restore provide a satisfying conclusion.