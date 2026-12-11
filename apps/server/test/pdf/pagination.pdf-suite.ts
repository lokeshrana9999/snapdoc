import { afterAll, expect, it } from 'vitest';
import { parseMarkdown } from '@snapdoc/markdown';
import { PlaywrightRenderer } from '../../src/adapters/playwright-renderer.js';
import { DOC3, sampleImage, sha } from '../helpers.js';
import { checkCaptionClearance, checkFigures, checkTextAndPagination, inspectPdf } from './check.js';

const renderer = new PlaywrightRenderer();
afterAll(() => renderer.close());

const name = 'checkout-fullpage-tall.png';
const tall = sampleImage(DOC3, name);
const dimensions = { width: 1920, height: 3740 };
const docs = Array.from({ length: 40 }, (_, n) => n);

async function render(id: string, markdown: string) {
  const pdf = await renderer.renderPdf({
    docId: id,
    markdown,
    createdAt: '2026-01-01T00:00:00.000Z',
    options: { pageSize: 'A4' },
    images: [{ name, ...dimensions, mime: 'image/png', sha256: sha(tall), layer: null, bytes: async () => tall }],
  });
  const pages = await inspectPdf(pdf.bytes);
  expect(pdf.pages).toBe(pages.length);
  const figures = checkFigures(pages, [dimensions]);
  checkTextAndPagination(parseMarkdown(markdown), pages, figures);
  return { pages, figures };
}

it.each(docs)('keeps the heading chain and figure together with %i extra filler lines', async (n) => {
  const id = String(n).padStart(3, '0');
  const filler = Array.from({ length: 30 + n }, (_, index) => `FILL${String(index + 1).padStart(3, '0')}`);
  const markdown = [
    filler.join('  \n'),
    `## HDGA${id} Heading A`,
    `PARA${id} first line of the paragraph  \nsecond line of the paragraph  \nthird line of the paragraph`,
    `## HDGB${id} Heading B`,
    '### Sub heading B',
    `![tall](./images/${name})`,
    `*CAPB${id} caption inside the figure*`,
  ].join('\n\n');
  const { pages, figures } = await render(`torture-${id}`, markdown);
  // The image gives up only the caption's space: the figure box stays within 230 mm.
  expect(figures[0]!.bottom - figures[0]!.top).toBeGreaterThan(223);
  const actualFiller = pages.flatMap((page) => page.text.match(/FILL\d{3}/g) ?? []);
  expect(actualFiller).toEqual(filler);
});

it.each([0, 12, 45])('keeps a two-line caption clear of the next paragraph after %i filler lines', async (n) => {
  const filler = Array.from({ length: n }, (_, index) => `LEAD${String(index + 1).padStart(3, '0')}`);
  const markdown = [
    ...(n ? [filler.join('  \n')] : []),
    `## Figure with a long caption ${n}`,
    `![tall](./images/${name})`,
    '*CAPSTART first caption line  \nsecond caption line CAPEND*',
    'BODYSTART the paragraph after the figure must start below the caption, never between its lines.',
  ].join('\n\n');
  const { pages, figures } = await render(`caption-${n}`, markdown);
  const figure = figures[0]!;
  const capEnd = pages.flatMap((page) => page.runs).find((run) => run.str.includes('CAPEND'))!;
  const capStart = pages.flatMap((page) => page.runs).find((run) => run.str.includes('CAPSTART'))!;
  expect(capEnd.baseline - capStart.baseline, 'two caption lines').toBeGreaterThan(3);
  // Figure box = image top to caption descender: within the 230 mm cap.
  expect(capEnd.baseline + capEnd.size * 0.25 - figure.top).toBeLessThanOrEqual(230.3);
  checkCaptionClearance(pages, 'CAPEND', 'BODYSTART');
});
