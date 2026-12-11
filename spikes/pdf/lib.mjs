// Shared helpers for the S1/S2 spikes (throwaway code).
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { marked } from 'marked';

export const HERE = path.dirname(fileURLToPath(import.meta.url));
export const OUT = path.join(HERE, 'out');
export const REPO = path.resolve(HERE, '..', '..');
export const SAMPLES = path.join(REPO, 'assignment', 'samples');
fs.mkdirSync(OUT, { recursive: true });

// Print CSS from plans/ambitious-plan.md section 5: A4, margins 18 top / 20 bottom / 16 sides.
export const PRINT_CSS = `
@page { size: A4; margin: 18mm 16mm 20mm 16mm; }
html { font-family: Arial, Helvetica, sans-serif; font-size: 10.5pt; line-height: 1.5; color: #111; }
body { margin: 0; }
h1 { font-size: 22pt; line-height: 1.25; margin: 0 0 4mm; }
h2 { font-size: 15pt; line-height: 1.25; margin: 8mm 0 3mm; }
h3 { font-size: 12pt; line-height: 1.25; margin: 6mm 0 2mm; }
h1, h2, h3, h4 { break-after: avoid; }
p { margin: 0 0 3mm; }
img { display: block; max-width: 100%; max-height: 250mm; break-inside: avoid; }
p > img:only-child { margin: 2mm 0; }
pre { background: #f4f4f5; padding: 3mm; font-size: 8.5pt; line-height: 1.4; white-space: pre-wrap; overflow-wrap: anywhere; orphans: 3; widows: 3; }
code { font-family: Consolas, 'Courier New', monospace; font-size: 0.92em; }
table { border-collapse: collapse; width: 100%; margin: 3mm 0; }
thead { display: table-header-group; }
tr { break-inside: avoid; }
th, td { border: 0.3mm solid #999; padding: 1.5mm 2mm; text-align: left; overflow-wrap: anywhere; }
blockquote { margin: 3mm 0; padding: 1mm 4mm; border-left: 1mm solid #888; background: #f7f7f7; }
hr { border: 0; border-top: 0.3mm solid #bbb; margin: 5mm 0; }
`;

export function htmlDoc(body, css = PRINT_CSS, baseDir = null) {
  const base = baseDir ? `<base href="${pathToFileURL(baseDir + path.sep).href}">` : '';
  return `<!DOCTYPE html><html><head><meta charset="utf-8">${base}<style>${css}</style></head><body>${body}</body></html>`;
}

export function mdToHtml(md) {
  return marked.parse(md, { gfm: true });
}

export const PDF_OPTS = {
  preferCSSPageSize: true,
  printBackground: true,
  tagged: true,
  outline: true,
};

export async function waitReady(page) {
  await page.evaluate(async () => {
    await document.fonts.ready;
    await Promise.all(
      [...document.images].map((img) => (img.decode ? img.decode().catch(() => {}) : Promise.resolve())),
    );
  });
}

export const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
