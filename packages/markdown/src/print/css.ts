import type { ExportMeta } from '@snapdoc/contracts';

/** The Paper metadata the print path draws: brand line, title block and footer (frozen per export job). */
export type PrintMeta = ExportMeta;

/** The footer's title is clipped to this many characters so the line stays on one row of an A4 page. */
export const FOOTER_TITLE_MAX = 48;

/** A CSS string literal: no way out of the quotes, and no `<` that could end the surrounding <style>. */
export function cssString(text: string): string {
  let out = '"';
  for (const char of text) {
    const code = char.codePointAt(0)!;
    if (char === '\\' || char === '"') out += `\\${char}`;
    else if (code < 0x20 || code === 0x7f || char === '<' || char === '>' || char === '&') out += `\\${code.toString(16)} `;
    else out += char;
  }
  return `${out}"`;
}

/** Footer text without the page numbers: identical on every page of an export and across repeated exports. */
export function footerText(meta: PrintMeta): string {
  const title = [...meta.title].length > FOOTER_TITLE_MAX
    ? `${[...meta.title].slice(0, FOOTER_TITLE_MAX - 1).join('').trimEnd()}…`
    : meta.title;
  return [meta.brand, title, meta.revision, meta.date].join(' · ');
}

function pageCss(meta?: PrintMeta): string {
  const content = meta
    ? `${cssString(`${footerText(meta)} — Page `)} counter(page) " of " counter(pages)`
    : '"Page " counter(page) " of " counter(pages)';
  return `
@page {
  size: A4; margin: 18mm 16mm 20mm 16mm;
  @bottom-center {
    content: ${content};
    font: 7.5pt/1 Inter, sans-serif; color: #637373; vertical-align: middle;
  }
}`;
}

/** Brand line above the document and the title block (owner, version, date) under its title. */
const PAPER_CSS = `
.brand-line {
  margin: 0 0 5mm; padding-bottom: 2mm; border-bottom: 0.2mm solid #dfe6e3;
  font-size: 8pt; line-height: 1; font-weight: 600; color: #637373;
}
.doc-title { font-size: 22pt; font-weight: 700; line-height: 1.2; margin: 0 0 4mm; color: #182130; }
.doc-meta {
  display: flex; flex-wrap: wrap; gap: 1.5mm 9mm; margin: 0 0 6mm;
  font-size: 9pt; line-height: 1.3; color: #394949; break-inside: avoid;
}
.doc-meta small { display: block; margin-bottom: 0.6mm; font-size: 7pt; line-height: 1.2; color: #637373; }
`;

/** The print stylesheet; with `meta`, the footer and the paper blocks carry the frozen export metadata. */
export function printCss(meta?: PrintMeta): string {
  return pageCss(meta) + BODY_CSS + (meta ? PAPER_CSS : '');
}

const BODY_CSS = `
html { font: 10.5pt/1.5 Inter, sans-serif; color: #182130; }
body { margin: 0; overflow-wrap: anywhere; }
h1, h2, h3, h4, h5, h6 { break-after: avoid; line-height: 1.2; }
h1 { font-size: 22pt; margin: 0 0 4mm; }
h2 { font-size: 15pt; margin: 5mm 0 2mm; }
h3 { font-size: 12pt; margin: 3mm 0 2mm; }
p { margin: 0 0 3mm; orphans: 2; widows: 2; }
figure, img { break-inside: avoid; max-width: 100%; max-height: 230mm; }
img { display: block; width: auto; height: auto; }
/* The figure box, caption included, is at most 230 mm: the image gives up the caption's space
   (it shrinks in the column, object-fit keeps its aspect), so text after it never overlaps. */
figure { display: flex; flex-direction: column; align-items: flex-start; margin: 0 0 2mm; }
figure > img { flex: 0 1 auto; min-height: 0; object-fit: contain; object-position: left top; }
figcaption { flex: none; align-self: stretch; margin-top: 1mm; font-size: 9pt; line-height: 1.3; color: #46546a; }
/* A process map is vector SVG scaled to the column. Kerning is off because flow measures labels as
   the sum of Inter's advances; static, so nothing to animate, focus or hover in print. */
figure.flow { display: block; break-inside: avoid; margin: 1mm 0 4mm; }
figure.flow svg { display: block; width: 100%; height: auto; }
figure.flow text { font-kerning: none; font-feature-settings: "kern" 0; }
code { font-family: "JetBrains Mono", monospace; font-size: 0.9em; font-variant-ligatures: none; }
pre {
  white-space: pre-wrap; overflow-wrap: anywhere; tab-size: 4; orphans: 3; widows: 3;
  background: #f4f6f9; padding: 2.5mm; margin: 0 0 3mm; font-size: 8.5pt; line-height: 1.4;
}
pre code { font-size: inherit; }
pre.short-code { break-inside: avoid; }
ol + pre { break-before: avoid; }
ol, ul { padding-inline-start: 6mm; }
li.task-list-item { list-style: none; position: relative; }
.task-glyph {
  position: absolute; left: -4.5mm; top: 0.8mm; width: 2.6mm; height: 2.6mm;
  box-sizing: border-box; border: 0.25mm solid #4a5a70; border-radius: 0.4mm;
}
.task-glyph.checked::after {
  content: ""; position: absolute; width: 0.65mm; height: 1.35mm; left: 0.6mm;
  border: solid #24354d; border-width: 0 0.3mm 0.3mm 0; transform: rotate(45deg);
}
table { width: 100%; border-collapse: collapse; margin: 0 0 3mm; }
thead { display: table-header-group; background: #eef2f7; }
tr { break-inside: avoid; }
th, td { border: 0.2mm solid #aab4c1; padding: 1.3mm 1.7mm; overflow-wrap: anywhere; }
blockquote { margin: 0 0 3mm; padding: 1mm 3mm; border-left: 0.8mm solid #8595aa; background: #f4f6f9; }
blockquote > :last-child { margin-bottom: 0; }
hr { border: 0; border-top: 0.2mm solid #aab4c1; margin: 4mm 0; }
a { color: #214d83; }
`;

/** The stylesheet without export metadata: the footer is just "Page X of Y". */
export const PRINT_CSS = printCss();
