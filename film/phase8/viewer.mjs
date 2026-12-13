export const viewer = (pdfUrl) => `<!doctype html>
<html><head><meta charset="utf-8"><title>Exported PDF</title>
<style>
  body { margin: 0; font: 14px Inter, system-ui, sans-serif; background: #3a3833; color: #1c1a16; display: flex; height: 100vh; overflow: hidden; }
  aside { width: 300px; background: #fbf5ef; border-right: 1px solid #c2bdb4; overflow-y: auto; padding: 14px 10px; box-sizing: border-box; }
  aside h2 { font-size: 11px; letter-spacing: .08em; text-transform: uppercase; color: #8a857e; margin: 4px 8px 10px; }
  aside a { display: block; padding: 6px 8px; border-radius: 6px; color: #1c1a16; text-decoration: none; line-height: 1.3; cursor: pointer; }
  aside a:hover, aside a.on { background: #e3efd2; color: #4c5d44; }
  main { flex: 1; overflow-y: auto; padding: 18px 0; }
  .bar { position: fixed; top: 0; left: 300px; right: 0; height: 0; }
  canvas { display: block; margin: 0 auto 18px; box-shadow: 0 2px 12px rgba(0,0,0,.4); background: #fff; }
</style></head>
<body><aside><h2>Bookmarks</h2><div id="outline"></div></aside><main id="pages"></main>
<script type="module">
  import * as pdfjs from '/__pdfjs/pdf.mjs';
  pdfjs.GlobalWorkerOptions.workerSrc = '/__pdfjs/pdf.worker.mjs';
  const doc = await pdfjs.getDocument({ url: ${JSON.stringify(pdfUrl)} }).promise;
  const main = document.getElementById('pages');
  const canvases = [];
  for (let i = 1; i <= doc.numPages; i++) {
    const page = await doc.getPage(i);
    const viewport = page.getViewport({ scale: 1.25 });
    const canvas = document.createElement('canvas');
    canvas.width = viewport.width * 2; canvas.height = viewport.height * 2;
    canvas.style.width = viewport.width + 'px'; canvas.style.height = viewport.height + 'px';
    canvas.dataset.page = String(i);
    main.appendChild(canvas);
    canvases.push(canvas);
    await page.render({ canvasContext: canvas.getContext('2d'), viewport: page.getViewport({ scale: 2.5 }) }).promise;
  }
  const outline = (await doc.getOutline()) ?? [];
  const box = document.getElementById('outline');
  const add = async (items, depth) => {
    for (const item of items) {
      const a = document.createElement('a');
      a.textContent = item.title;
      a.style.paddingLeft = (8 + depth * 16) + 'px';
      if (depth === 0) a.style.fontWeight = '600';
      const dest = typeof item.dest === 'string' ? await doc.getDestination(item.dest) : item.dest;
      const index = dest ? await doc.getPageIndex(dest[0]) : 0;
      const top = dest && dest[3] != null ? dest[3] : null;
      a.dataset.page = String(index + 1);
      a.onclick = () => {
        document.querySelectorAll('aside a.on').forEach((x) => x.classList.remove('on'));
        a.classList.add('on');
        const canvas = canvases[index];
        const pageHeight = parseFloat(canvas.style.height);
        const offset = top == null ? 0 : pageHeight - top * 1.25;
        main.scrollTo({ top: canvas.offsetTop + Math.max(0, offset - 40), behavior: 'smooth' });
      };
      box.appendChild(a);
      await add(item.items ?? [], depth + 1);
    }
  };
  await add(outline, 0);
  document.body.dataset.ready = String(doc.numPages);
</script></body></html>`;
