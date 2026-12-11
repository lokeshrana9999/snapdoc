// Fixtures that each check of the PDF checker must reject, so a green PDF suite means something.
import { describe, expect, it } from 'vitest';
import { parseMarkdown } from '@snapdoc/markdown';
import { checkCaptionClearance, checkFigures, checkTextAndPagination, inspectPdf, type Page, type TextRun } from './check.js';
import { fixturePdf } from './fixture.js';

/** One A4 page painting a 2x4 px image at 200x400 pt, inside the given clip rectangle. */
function imagePdf(clip: string): Buffer {
  const pixels = '\xff\x00\x00'.repeat(8);
  const content = `q ${clip} re W n q 200 0 0 400 100 200 cm /Im1 Do Q Q`;
  return fixturePdf([
    '<< /Type /Catalog /Pages 2 0 R >>',
    '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Resources << /XObject << /Im1 5 0 R >> >> /Contents 4 0 R >>',
    `<< /Length ${content.length} >>\nstream\n${content}\nendstream`,
    `<< /Type /XObject /Subtype /Image /Width 2 /Height 4 /ColorSpace /DeviceRGB /BitsPerComponent 8 /Length ${pixels.length} >>\nstream\n${pixels}\nendstream`,
  ], '/Root 1 0 R');
}

describe('figure clipping', () => {
  it('accepts a figure painted fully inside its clip', async () => {
    const pages = await inspectPdf(imagePdf('50 50 495 742'));
    expect(checkFigures(pages, [{ width: 2, height: 4 }])).toHaveLength(1);
  });

  it('rejects a figure whose clip hides part of its painted box', async () => {
    const pages = await inspectPdf(imagePdf('100 200 200 300'));
    const [figure] = pages[0]!.figures;
    expect(figure!.visible.top - figure!.top).toBeGreaterThan(30);
    expect(() => checkFigures(pages, [{ width: 2, height: 4 }])).toThrow(/clipped figure/);
  });

  it('tracks the clip through save and restore', async () => {
    const pages = await inspectPdf(imagePdf('50 50 495 742'));
    expect(pages[0]!.figures[0]!.visible).toEqual(expect.objectContaining({ top: pages[0]!.figures[0]!.top }));
  });
});

function page(number: number, text: string, runs: TextRun[] = []): Page {
  return { number, text, runs, figures: [] };
}

describe('orphan headings', () => {
  const markdown = 'Intro paragraph text here.\n\n> ## NESTED heading\n>\n> Quoted body text that follows.\n\n- item one\n- ### LISTED heading\n- item three';

  it('accepts nested headings that sit on the page of their next block', () => {
    const pages = [page(1, 'Intro paragraph text here. NESTED heading Quoted body text that follows. item one LISTED heading item three')];
    expect(() => checkTextAndPagination(parseMarkdown(markdown), pages, [])).not.toThrow();
  });

  it('rejects a heading inside a blockquote left at the bottom of a page', () => {
    const pages = [
      page(1, 'Intro paragraph text here. NESTED heading'),
      page(2, 'Quoted body text that follows. item one LISTED heading item three'),
    ];
    expect(() => checkTextAndPagination(parseMarkdown(markdown), pages, [])).toThrow(/orphan heading: NESTED heading/);
  });

  it('rejects a heading inside a list item left at the bottom of a page', () => {
    const pages = [
      page(1, 'Intro paragraph text here. NESTED heading Quoted body text that follows. item one LISTED heading'),
      page(2, 'item three'),
    ];
    expect(() => checkTextAndPagination(parseMarkdown(markdown), pages, [])).toThrow(/orphan heading: LISTED heading/);
  });
});

describe('caption clearance', () => {
  const size = 9 * 25.4 / 72;
  const body = 10.5 * 25.4 / 72;

  it('accepts body text that starts below the caption', () => {
    const pages = [page(1, '', [
      { str: 'first caption line', baseline: 240, size },
      { str: 'second line CAPEND', baseline: 244.1, size },
      { str: 'BODYSTART of the paragraph', baseline: 251.2, size: body },
    ])];
    expect(() => checkCaptionClearance(pages, 'CAPEND', 'BODYSTART')).not.toThrow();
  });

  it('rejects a paragraph whose first line lands between the caption lines', () => {
    const pages = [page(1, '', [
      { str: 'first caption line', baseline: 240, size },
      { str: 'second line CAPEND', baseline: 244.1, size },
      { str: 'BODYSTART of the paragraph', baseline: 242.5, size: body },
    ])];
    expect(() => checkCaptionClearance(pages, 'CAPEND', 'BODYSTART')).toThrow(/overlaps the caption/);
  });
});
