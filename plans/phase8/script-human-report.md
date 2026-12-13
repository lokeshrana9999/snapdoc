## 1. Intro

Hi, I'm Lokesh.  
I built snapdoc to write guides like this one from screenshots.  
I wanted help with the writing, but I didn't want AI quietly changing my instructions.  
I'm using recorded replies for this demo.

## 2. Write & transform

So here's my guide to single sign-on.  
I type slash AI and ask for a quick sign-in check.  
Here's the draft, still outside the guide.  
Once I accept it, the heading and both steps go in together.  
One Control Z takes them all out.  
Honestly, that was the bit I cared about most.

Now this paragraph's a little dense.  
Let's try it as steps.  
I can compare the two.  
I'll keep the five steps.

## 3. AI process maps

A list gets awkward when the pilot can go either way.  
I'll use slash flow to draw it out.  
If the pilot fails, we go back and review the claims.  
I'd like a way to contact support, too.  
There's the new branch.  
The map lives right in the Markdown file.

## 4. Smart redaction

Back to the invoice.  
I'd hate to send someone a screenshot with a bank account number in it.  
So I use OCR to read the text on my laptop.  
It spotted the IBAN.  
It can miss things, so I check the boxes before I mask anything.

I'll number this step and crop the screenshot.  
Even after a reload, I can get the full image back.

## 5. Export & proof

Watch the heading as I export.  
I'm changing it now, but the PDF still says "Verify the credit".  
The masks are part of the image.  
Here's what changed.  
I can go back a version and even undo that.

All 22 proof suites passed on this run, including twenty exports at once.

`<!-- needs: clean 22/22 verify retake -->`

## 6. Close

If you're curious how I wired this up, writing and maps share AiPort.  
Here's the repo and how to run it.

---

**297 spoken words · Estimated 1:59 at 150 wpm.**

### Footage caveats

- **“The map lives right in the Markdown file.”** Supported by the saved `takes/maps/map.md`. The cut needs to show that source file.
- **“All 22 proof suites passed…”** Pending the clean verification retake. The existing recording shows 21/22. The requested marker is in the script.

No other footage stretches identified against the capture log. I removed the old line about moving boxes because the recording never demonstrates a drag.

### Files and commit

- Rewrote `film/phase8/script.md`.
- Preserved the original verbatim in `film/phase8/script-v1.md`, verified by matching Git hashes.
- Updated `recording-guide.md` for the revised pronunciation tips and optional cut.

Committed as **`cc74b26` — Phase 8: warmer voice-over script**.

Working tree clean. Nothing pushed.