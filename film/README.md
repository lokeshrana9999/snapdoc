# Product-use recording

`out/product-use.mp4` is a real session with the app: 1280x720, H.264, about 2 min 14 s, no edits or cuts. It was recorded by Playwright driving the built app at human pace, with a drawn cursor. In order, it shows:

1. On sample 03: jump with the outline, type a heading and a list, insert an image from the slash menu (`/ima`), insert and fill a table (`/tab`), then jump again with the outline.
2. On the billing screenshot: Suggest redactions with real local OCR, then Blur all, three step callouts (N), an arrow (A) restyled with the Highlight preset, and a spotlight (S).
3. Inline AI in demo mode (`AI_ADAPTER=fake`): copy the example paragraph, paste it, run AI > Turn into steps, then Accept.
4. History: pick the first version and read its diff, Restore it, then Undo from the banner.
5. Export PDF, then show the PDF: its bookmarks (each one clicked) and the "Page 3 of 5" footer.

## Record it again

From Git Bash at the repo root, after `npm install` and `npm run build`:

```
sh film/take.sh
ffmpeg -y -i film/out/raw/<file>.webm -c:v libx264 -pix_fmt yuv420p -crf 22 -preset medium -movflags +faststart film/out/product-use.mp4
```

`take.sh` starts the server on port 3011 with `AI_ADAPTER=fake` on a fresh `film/.data`, then runs `film/record-product-use.ts` and stops the server. `PACE=1` gives a brisker take. The PDF view at the end is a small pdf.js page served by the script itself, because headless Chromium has no PDF viewer.
