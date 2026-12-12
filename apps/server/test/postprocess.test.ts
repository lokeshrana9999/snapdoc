import { expect, it } from 'vitest';
import { postprocessPdf } from '../src/pdf/postprocess.js';
import { fixturePdf } from './pdf/fixture.js';

const INFO_DATES = "/CreationDate (D:20260101010101+00'00') /ModDate (D:20260101010102+00'00')";
const PINNED_DATES = "/CreationDate (D:20261211184545+00'00') /ModDate (D:20261211184545+00'00')";

it('patches only Info dates and structure ids, by rank, without changing offsets or input', () => {
  const objects = [
    `<< ${INFO_DATES} /Title (Heading ending in \\(node99999999) /Subject (node00000078) >>`,
    '<< /Type /Catalog /StructTreeRoot 3 0 R /Outlines 8 0 R >>',
    '<< /Type /StructTreeRoot /K [4 0 R 5 0 R] /IDTree 6 0 R >>',
    '<< /Type /StructElem /S /TD /ID (node00000078) /T (node00000078) /A [<< /O /Table /Headers [(node00000010)] >>] >>',
    '<< /Type /StructElem /S /TH /ID (node00000010) /K [9 0 R] >>',
    '<< /Kids [7 0 R] >>',
    '<< /Limits [(node00000010) (node00000078)] /Names [(node00000010) 5 0 R (node00000078) 4 0 R] >>',
    '<< /Title (A heading \\(node00000010) >>',
    `<< /Type /StructElem /S /P /Alt (${INFO_DATES.slice(0, 40)}) >>`,
    `<< ${INFO_DATES} >>`,
  ];
  const bytes = fixturePdf(objects, '/Info 1 0 R /Root 2 0 R');
  const before = bytes.toString('latin1');
  const result = postprocessPdf(bytes, '2026-12-12T00:15:45.987+05:30');
  expect(result).toHaveLength(bytes.length);
  expect(bytes.toString('latin1')).toBe(before);
  const expected = before
    .replace(INFO_DATES, PINNED_DATES) // the first occurrence is object 1, the trailer's /Info
    // Ranks follow the structure tree (the TD comes first), not Skia's numbers.
    .replace('/ID (node00000078)', '/ID (node00000001)')
    .replace('/Headers [(node00000010)]', '/Headers [(node00000002)]')
    .replace('/ID (node00000010)', '/ID (node00000002)')
    .replace('/Limits [(node00000010) (node00000078)]', '/Limits [(node00000001) (node00000002)]')
    // The leaf's pairs are put back in key order within the same bytes.
    .replace('/Names [(node00000010) 5 0 R (node00000078) 4 0 R]', '/Names [(node00000001) 4 0 R (node00000002) 5 0 R]');
  expect(result.toString('latin1')).toBe(expected);
  // Document text that merely looks like an id or a date is untouched.
  expect(result.toString('latin1')).toContain('/Title (Heading ending in \\(node99999999)');
  expect(result.toString('latin1')).toContain('/Title (A heading \\(node00000010)');
  expect(result.toString('latin1')).toContain('/T (node00000078)');
  expect(result.toString('latin1')).toContain(`<< ${INFO_DATES} >>`);
  expect(postprocessPdf(result, '2026-12-11T18:45:45Z')).toEqual(result);
});

it('gives the same bytes whatever order Skia numbered the table headers in', () => {
  // Skia numbers ids in the order Chromium creates the cells' accessibility nodes, which load
  // timing can swap. Two renders of one table, differing only in that numbering:
  const table = (first: string, second: string, objs: [string, string]) => fixturePdf([
    `<< ${INFO_DATES} >>`,
    '<< /Type /Catalog /StructTreeRoot 3 0 R >>',
    '<< /Type /StructTreeRoot /K [4 0 R 5 0 R 6 0 R] /IDTree 7 0 R >>',
    `<< /Type /StructElem /S /TH /ID (node${first}) >>`,
    `<< /Type /StructElem /S /TH /ID (node${second}) >>`,
    `<< /Type /StructElem /S /TD /A [<< /O /Table /Headers [(node${first})] >>] >>`,
    '<< /Kids [8 0 R] >>',
    `<< /Limits [(node00000001) (node00000002)] /Names [(node00000001) ${objs[0]} (node00000002) ${objs[1]}] >>`,
  ], '/Info 1 0 R /Root 2 0 R');
  const a = postprocessPdf(table('00000001', '00000002', ['4 0 R', '5 0 R']), '2026-12-11T18:45:45Z');
  const b = postprocessPdf(table('00000002', '00000001', ['5 0 R', '4 0 R']), '2026-12-11T18:45:45Z');
  expect(b.toString('latin1')).toBe(a.toString('latin1'));
  expect(a.toString('latin1')).toContain('/Names [(node00000001) 4 0 R (node00000002) 5 0 R]');
});

it('rejects an unexpected Info date width or timestamp, and a file without an xref table', () => {
  const bytes = fixturePdf(['<< /ModDate (D:20260101010101Z) >>'], '/Info 1 0 R');
  expect(() => postprocessPdf(bytes, '2026-01-01T00:00:00Z')).toThrow('Unexpected PDF date width');
  expect(() => postprocessPdf(bytes, '+010000-01-01T00:00:00Z')).toThrow('Unexpected PDF timestamp width');
  expect(() => postprocessPdf(Buffer.from(`/ModDate (D:20260101010101+00'00')`), '2026-01-01T00:00:00Z'))
    .toThrow('Unrecognised PDF structure');
});

it.each([
  ['a direct length and whitespace before >>', (n: number) => `${n} \n  `],
  ['an indirect length', () => '3 0 R '],
  ['an unresolvable length', () => '9 0 R '],
])('never patches inside a stream with %s', (_label, length) => {
  const payload = "/CreationDate (D:20260101010101+00'00') /ID (node00000001)\nendobj\n2 0 obj\n<< /ModDate (unexpected) >>";
  const bytes = fixturePdf([
    `<< /Type /StructElem /ID (node00000005) /Length ${length(payload.length)}>>\nstream\n${payload}\nendstream`,
    "<< /ModDate (D:20260101010102+00'00') >>",
    String(payload.length),
    '<< /Type /Catalog /StructTreeRoot 5 0 R >>',
    '<< /K 1 0 R >>',
  ], '/Info 2 0 R /Root 4 0 R');
  expect(postprocessPdf(bytes, '2026-01-01T00:00:00Z').toString('latin1')).toBe(
    bytes.toString('latin1')
      .replace('D:20260101010102', 'D:20260101000000')
      .replace('/ID (node00000005)', '/ID (node00000001)'),
  );
});

it('updates same-width dates in an uncompressed catalog XMP packet and leaves other widths', () => {
  const xmp = '<xmp:CreateDate>2026-03-04T00:00:00Z</xmp:CreateDate>' +
    '<xmp:ModifyDate>2026-03-04T00:00:00.123-05:00</xmp:ModifyDate>';
  const bytes = fixturePdf([
    '<< /Type /Catalog /Metadata 2 0 R >>',
    `<< /Type /Metadata /Subtype /XML /Length 3 0 R >>\nstream\n${xmp}\nendstream`,
    String(xmp.length),
  ], '/Root 1 0 R');
  expect(postprocessPdf(bytes, '2026-01-01T00:00:00Z').toString('latin1')).toBe(
    bytes.toString('latin1').replace('2026-03-04T00:00:00Z', '2026-01-01T00:00:00Z'),
  );
});
