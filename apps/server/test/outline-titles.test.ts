import { describe, expect, it } from 'vitest';
import { retitleOutline } from '../src/pdf/postprocess.js';
import { pdfOutline } from './pdf/check.js';
import { fixturePdf } from './pdf/fixture.js';

describe('retitleOutline', () => {
  // 1 catalog, 2 pages, 3 page, 4 outlines, 5-6 top items, 7 child of 5.
  const outlinePdf = () => fixturePdf([
    '<< /Type /Catalog /Pages 2 0 R /Outlines 4 0 R >>',
    '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] >>',
    '<< /Type /Outlines /First 5 0 R /Last 6 0 R /Count 3 >>',
    '<< /Title (RedactionChecklist) /Parent 4 0 R /First 7 0 R /Last 7 0 R /Next 6 0 R /Dest [3 0 R /XYZ 0 800 0] >>',
    '<< /Title <FEFF00480069> /Parent 4 0 R /Prev 5 0 R /Dest [3 0 R /XYZ 0 700 0] >>',
    '<< /Title (Twice Twice) /Parent 5 0 R /Dest [3 0 R /XYZ 0 600 0] >>',
  ], '/Root 1 0 R');

  it('rewrites every bookmark title as an appended update, leaving the original bytes in place', async () => {
    const bytes = outlinePdf();
    const titles = ['Redaction Checklist', 'Twice', 'Hi & bye (é)']; // depth-first: 5, 7, 6
    const result = retitleOutline(bytes, titles);
    expect(result.subarray(0, bytes.length).equals(bytes)).toBe(true);
    expect(await pdfOutline(result)).toEqual(['0:Redaction Checklist', '1:Twice', '0:Hi & bye (é)']);
    // Deterministic: same input, same bytes.
    expect(retitleOutline(outlinePdf(), titles).equals(result)).toBe(true);
  });

  it('leaves the PDF alone when the titles do not match the outline one to one', () => {
    const bytes = outlinePdf();
    expect(retitleOutline(bytes, ['only one'])).toBe(bytes);
    const none = fixturePdf(['<< /Type /Catalog >>'], '/Root 1 0 R');
    expect(retitleOutline(none, [])).toBe(none);
  });
});
