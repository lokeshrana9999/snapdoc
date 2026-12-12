/**
 * The in-product docs (docs/product, seeded beside the samples) exist, open, and export to PDFs that
 * meet every print rule the samples meet: figures whole and at native size, text selectable and in
 * order, no orphan headings, a footer on every page, one bookmark per heading.
 *
 * SNAPDOC_WRITE_DOC_PDFS=1 also writes each PDF to docs/pdf/<id>.pdf (how the committed copies are made).
 */
import { existsSync, mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { ImageInfoSchema, type DocSummary } from '@snapdoc/contracts';
import { parseMarkdown } from '@snapdoc/markdown';
import { referencedPrintImages } from '@snapdoc/markdown/print';
import { makeEnv, type TestEnv } from '../helpers.js';
import { checkFigures, checkPageFooters, checkTextAndPagination, inspectPdf, pdfOutline } from './check.js';

const REPO = path.resolve(import.meta.dirname, '..', '..', '..', '..');
const PRODUCT = path.join(REPO, 'docs', 'product');
const PDF_DIR = path.join(REPO, 'docs', 'pdf');
const DOCS = existsSync(PRODUCT)
  ? readdirSync(PRODUCT).filter((name) => statSync(path.join(PRODUCT, name)).isDirectory()).sort()
  : [];

let env: TestEnv;
beforeAll(async () => { env = await makeEnv({ extraSeedDirs: [PRODUCT] }); });
afterAll(async () => { await env?.close(); });

/** Headings outside fenced code, as the outline titles them. */
function headings(markdown: string): string[] {
  const prose = markdown.replace(/^(`{3,}|~{3,})[^\n]*\n[\s\S]*?^\1[ \t]*$/gm, '');
  return [...prose.matchAll(/^(#{1,6}) +(.+?) *$/gm)].map((m) => m[2]!.replace(/[*_`]/g, ''));
}

describe('in-product docs', () => {
  it('ships at least the four docs and seeds every one into the document list', async () => {
    expect(DOCS.length).toBeGreaterThanOrEqual(4);
    const listed = (await env.app.inject('/api/docs')).json<DocSummary[]>().map((doc) => doc.id);
    for (const id of DOCS) expect(listed, `${id} is listed`).toContain(id);
  });

  it.each(DOCS)('%s opens and exports to a PDF that meets the print rules', async (id) => {
    const opened = await env.app.inject(`/api/docs/${id}`);
    expect(opened.statusCode, opened.body).toBe(200);
    const markdown = readFileSync(env.docFile(id), 'utf8');
    expect(opened.json<{ markdown: string }>().markdown).toBe(markdown);

    const reply = await env.app.inject(`/api/docs/${id}/export.pdf`);
    expect(reply.statusCode, reply.headers['content-type'] === 'application/json' ? reply.body : undefined).toBe(200);
    const pdf = reply.rawPayload;

    const originals = ImageInfoSchema.array().parse((await env.app.inject(`/api/docs/${id}/images`)).json());
    const expected = referencedPrintImages(markdown).map((name) => {
      const info = originals.find((image) => image.name === name);
      expect(info, `image ${name} of ${id}`).toBeDefined();
      return { width: info!.width, height: info!.height };
    });
    const pages = await inspectPdf(pdf, true);
    const figures = checkFigures(pages, expected);
    checkTextAndPagination(parseMarkdown(markdown), pages, figures);
    checkPageFooters(pages);
    const outline = await pdfOutline(pdf);
    expect(outline.map((line) => line.replace(/^\d+:/, ''))).toEqual(headings(markdown));

    if (process.env.SNAPDOC_WRITE_DOC_PDFS === '1') {
      mkdirSync(PDF_DIR, { recursive: true });
      writeFileSync(path.join(PDF_DIR, `${id}.pdf`), pdf);
    }
  });
});
