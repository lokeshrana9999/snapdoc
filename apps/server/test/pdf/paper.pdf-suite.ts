/**
 * Paper (phase 7.5d): every export job freezes its metadata, and the PDF prints it. Through the
 * real routes, queue and Chromium, for the three supplied documents:
 *
 * - two forced exports of one version are byte-identical, so page count and text positions match;
 * - the footer "<brand> · <title> · <revision> · <date> — Page N of M" is the same on every page
 *   apart from the page numbers, and the first page's title block shows owner, version and date;
 * - every bookmark resolves to a page destination that sits on its heading (Chromium writes the
 *   outline from the print layout, so destinations follow pagination; retitleOutline only retitles);
 * - editing the document after an export changes neither that job's PDF nor its stored metadata, and
 *   a render that starts after the edit still prints the metadata frozen at acceptance.
 *
 * Run by `npm run test:paper`.
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { getDocument } from 'pdfjs-dist/legacy/build/pdf.mjs';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { ExportAcceptedSchema, ExportJobSchema, ExportMetaSchema, type ExportJob, type ExportMeta } from '@snapdoc/contracts';
import { footerText } from '@snapdoc/markdown/print';
import type { RenderInput, Renderer } from '../../src/ports.js';
import { DOC1, DOC2, DOC3, ifMatch, makeEnv, sha, type TestEnv } from '../helpers.js';
import { sleep } from '../proof/support.js';
import { checkPageFooters, footerLead, inspectPdf, type Page } from './check.js';

const FINISH_MS = 120_000;
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const compact = (text: string) => text.normalize('NFKC').replace(/\s/g, '');

/** "12 Dec 2026" computed here on its own, so the suite does not trust the code under test. */
function explicitDate(iso: string): string {
  const at = new Date(iso);
  return `${at.getUTCDate()} ${MONTHS[at.getUTCMonth()]} ${at.getUTCFullYear()}`;
}

let env: TestEnv;
beforeAll(async () => { env = await makeEnv(); });
afterAll(async () => { await env?.close(); });

async function finished(jobId: string): Promise<ExportJob> {
  const deadline = Date.now() + FINISH_MS;
  for (;;) {
    const reply = await env.app.inject(`/api/exports/${jobId}`);
    expect(reply.statusCode, reply.body).toBe(200);
    const job = ExportJobSchema.parse(reply.json());
    if (job.state === 'done' || job.state === 'failed') return job;
    if (Date.now() > deadline) throw new Error(`Job ${jobId} still ${job.state} after ${FINISH_MS} ms`);
    await sleep(100);
  }
}

interface Exported {
  job: ExportJob;
  pdf: Buffer;
  meta: ExportMeta;
}

/** The metadata stored with a job: server-side only, so the suite reads the row. */
function storedMeta(jobId: string): ExportMeta {
  const rows = env.query<{ meta_json: string | null }>('SELECT meta_json FROM export_jobs WHERE id = ?', jobId);
  expect(rows[0]?.meta_json, `meta_json of job ${jobId}`).toBeTruthy();
  return ExportMetaSchema.parse(JSON.parse(rows[0]!.meta_json!));
}

async function exportDoc(docId: string, force = true): Promise<Exported> {
  const accepted = await env.app.inject({ method: 'POST', url: '/api/exports', payload: { docId, force } });
  expect(accepted.statusCode, accepted.body).toBe(202);
  const { jobId, job: queued } = ExportAcceptedSchema.parse(accepted.json());
  // The frozen metadata exists the moment the job does.
  const meta = storedMeta(jobId);
  const job = await finished(jobId);
  expect(job.state, job.error ?? undefined).toBe('done');
  expect(job.versionId).toBe(queued.versionId);
  const pdf = await env.app.inject(`/api/exports/${jobId}/pdf`);
  expect(pdf.statusCode).toBe(200);
  return { job, pdf: pdf.rawPayload, meta };
}

async function docRev(docId: string): Promise<number> {
  return ((await env.app.inject(`/api/docs/${docId}`)).json() as { rev: number }).rev;
}

/** What the metadata of an export of `docId` must be, from the stored version and document row. */
function expectedMeta(job: ExportJob, rev: number, title: string): ExportMeta {
  const [version] = env.query<{ created_at: string; manifest_sha: string }>(
    'SELECT created_at, manifest_sha FROM versions WHERE id = ?', job.versionId,
  );
  return {
    brand: 'snapdoc', title, owner: 'Local workspace',
    revision: `r${rev} · ${version!.manifest_sha.slice(0, 7)}`, date: explicitDate(version!.created_at),
  };
}

interface TextPosition {
  page: number;
  str: string;
  x: number;
  y: number;
}

/** Every text run of the PDF with its position in points, in content order. */
async function textPositions(bytes: Buffer): Promise<TextPosition[]> {
  const task = getDocument({ data: Uint8Array.from(bytes), isOffscreenCanvasSupported: false });
  try {
    const doc = await task.promise;
    const out: TextPosition[] = [];
    for (let number = 1; number <= doc.numPages; number++) {
      const content = await (await doc.getPage(number)).getTextContent();
      for (const item of content.items) {
        if ('str' in item) out.push({ page: number, str: item.str, x: Math.round(item.transform[4]! * 100) / 100, y: Math.round(item.transform[5]! * 100) / 100 });
      }
    }
    return out;
  } finally {
    await task.destroy();
  }
}

interface Bookmark {
  title: string;
  depth: number;
  /** 1-based page of the destination. */
  page: number;
  /** Top of the destination in PDF points from the page bottom, or null when the destination has none. */
  top: number | null;
}

/** Native bookmarks resolved to their page destinations (pdfjs follows the /Dest or the named destination). */
async function bookmarks(bytes: Buffer): Promise<{ items: Bookmark[]; headingText: (b: Bookmark) => Promise<string> }> {
  const task = getDocument({ data: Uint8Array.from(bytes), isOffscreenCanvasSupported: false });
  const doc = await task.promise;
  const items: Bookmark[] = [];
  const walk = async (nodes: { title: string; dest: unknown; items: unknown[] }[] | null, depth: number): Promise<void> => {
    for (const node of nodes ?? []) {
      const dest = typeof node.dest === 'string' ? await doc.getDestination(node.dest) : node.dest as unknown[] | null;
      if (!Array.isArray(dest)) throw new Error(`Bookmark "${node.title}" has no destination`);
      const page = await doc.getPageIndex(dest[0] as { num: number; gen: number }) + 1;
      const top = typeof dest[3] === 'number' ? dest[3] : null;
      items.push({ title: node.title, depth, page, top });
      await walk(node.items as typeof nodes, depth + 1);
    }
  };
  await walk(await doc.getOutline() as Parameters<typeof walk>[0], 0);
  // The text near the destination: from a little above its top down through three heading lines.
  const headingText = async (b: Bookmark): Promise<string> => {
    const content = await (await doc.getPage(b.page)).getTextContent();
    return content.items
      .filter((item) => 'str' in item && b.top !== null && item.transform[5]! <= b.top + 2 && item.transform[5]! >= b.top - 90)
      .map((item) => ('str' in item ? item.str : '')).join('');
  };
  (items as Bookmark[] & { close?: () => Promise<void> }).close = () => task.destroy();
  return { items, headingText };
}

describe.each([DOC1, DOC2, DOC3])('paper: %s', (docId) => {
  let first: Exported;
  let second: Exported;
  let pages: Page[];
  let title: string;

  beforeAll(async () => {
    first = await exportDoc(docId);
    second = await exportDoc(docId);
    if (sha(first.pdf) !== sha(second.pdf)) {
      // Keep both renders for diagnosis (byte determinism is the claim under test).
      const dir = path.join(import.meta.dirname, '..', 'out');
      mkdirSync(dir, { recursive: true });
      writeFileSync(path.join(dir, `paper-mismatch-${docId}-a.pdf`), first.pdf);
      writeFileSync(path.join(dir, `paper-mismatch-${docId}-b.pdf`), second.pdf);
    }
    pages = await inspectPdf(first.pdf);
    const markdown = (await env.app.inject(`/api/docs/${docId}`)).json() as { markdown: string; title: string };
    title = markdown.title;
  });

  it('freezes brand, title, owner, revision and an explicit date with the job', async () => {
    const rev = await docRev(docId);
    expect(first.meta).toEqual(expectedMeta(first.job, rev, title));
    expect(first.meta.date).toMatch(/^\d{1,2} [A-Z][a-z]{2} \d{4}$/);
    expect(first.meta.revision).toMatch(/^r\d+ · [0-9a-f]{7}$/);
  });

  it('exports the same version twice with identical bytes, page count and text positions', async () => {
    expect(second.job.versionId).toBe(first.job.versionId);
    expect(second.meta).toEqual(first.meta);
    expect(sha(second.pdf)).toBe(sha(first.pdf));
    expect(second.job.pages).toBe(first.job.pages);
    expect(await textPositions(second.pdf)).toEqual(await textPositions(first.pdf));
  });

  it('prints the same footer on every page apart from the page numbers', () => {
    expect(pages.length).toBeGreaterThan(0);
    const lead = footerText(first.meta);
    expect(lead).toBe(`snapdoc · ${first.meta.title.length > 48 ? `${first.meta.title.slice(0, 47).trimEnd()}…` : first.meta.title} · ${first.meta.revision} · ${first.meta.date}`);
    expect(new Set(pages.map(footerLead)).size, pages.map(footerLead).join(' | ')).toBe(1);
    checkPageFooters(pages, lead);
  });

  it('shows owner, version and date in the title block of the first page', () => {
    const text = compact(pages[0]!.text);
    for (const part of [first.meta.owner, first.meta.revision, first.meta.date, 'snapdoc']) {
      expect(text, `first page text should contain "${part}"`).toContain(compact(part));
    }
    for (const label of ['Owner', 'Version', 'Updated']) expect(text).toContain(label);
    // The title is the document's own first heading, printed once above the block.
    expect(text).toContain(compact(first.meta.title.replace(/[*_`]/g, '')));
  });

  it('resolves every bookmark to a page destination that carries its heading', async () => {
    const { items, headingText } = await bookmarks(first.pdf);
    expect(items.length).toBeGreaterThan(0);
    let previousPage = 0;
    for (const bookmark of items) {
      expect(bookmark.page, `page of "${bookmark.title}"`).toBeGreaterThanOrEqual(1);
      expect(bookmark.page).toBeLessThanOrEqual(pages.length);
      // Document order: destinations never move backwards.
      expect(bookmark.page, `"${bookmark.title}" is before the previous bookmark`).toBeGreaterThanOrEqual(previousPage);
      previousPage = bookmark.page;
      // The page really contains the heading's text, and the destination's position sits on it.
      expect(compact(pages[bookmark.page - 1]!.text), `page ${bookmark.page} text`).toContain(compact(bookmark.title));
      expect(bookmark.top, `top of "${bookmark.title}"`).not.toBeNull();
      expect(compact(await headingText(bookmark)), `text at the destination of "${bookmark.title}"`).toContain(compact(bookmark.title));
    }
  });
});

describe('paper: metadata is frozen', () => {
  it('leaves an exported job, its PDF and its stored metadata untouched when the document is edited', async () => {
    const before = await exportDoc(DOC1);
    const doc = (await env.app.inject(`/api/docs/${DOC1}`)).json() as { rev: number; markdown: string };
    const edited = doc.markdown.replace(/^# .*$/m, '# Renamed after the export') + '\n\nAn added closing paragraph.\n';
    const saved = await env.app.inject({
      method: 'PUT', url: `/api/docs/${DOC1}`, headers: ifMatch(doc.rev), payload: { markdown: edited },
    });
    expect(saved.statusCode, saved.body).toBe(200);

    // The first job: same bytes, same metadata row.
    const again = await env.app.inject(`/api/exports/${before.job.id}/pdf`);
    expect(again.statusCode).toBe(200);
    expect(sha(again.rawPayload)).toBe(sha(before.pdf));
    expect(storedMeta(before.job.id)).toEqual(before.meta);
    const pages = await inspectPdf(again.rawPayload);
    checkPageFooters(pages, footerText(before.meta));

    // A new export prints the new state: another job, other metadata, other bytes.
    const after = await exportDoc(DOC1);
    expect(after.job.id).not.toBe(before.job.id);
    expect(after.meta.title).toBe('Renamed after the export');
    expect(after.meta.revision).not.toBe(before.meta.revision);
    expect(after.meta.title).not.toBe(before.meta.title);
    expect(sha(after.pdf)).not.toBe(sha(before.pdf));
    checkPageFooters(await inspectPdf(after.pdf), footerText(after.meta));
    // And the first job is still what it was.
    expect(storedMeta(before.job.id)).toEqual(before.meta);

    await env.reboot();
    const rebooted = await env.app.inject(`/api/exports/${before.job.id}/pdf`);
    expect(sha(rebooted.rawPayload)).toBe(sha(before.pdf));
    expect(storedMeta(before.job.id)).toEqual(before.meta);
  });
});

/** A renderer that waits for the test before it starts, and keeps what it was asked to render. */
class GatedRenderer implements Renderer {
  readonly version = 'gated-paper-1';
  readonly inputs: RenderInput[] = [];
  private release!: () => void;
  private readonly open = new Promise<void>((resolve) => { this.release = resolve; });
  go(): void { this.release(); }
  async renderPdf(input: RenderInput) {
    await this.open;
    this.inputs.push(input);
    return { bytes: Buffer.from('%PDF-1.7\n%%EOF\n'), pages: 1 };
  }
}

describe('paper: metadata frozen between acceptance and render', () => {
  it('renders an edited document with the metadata it was accepted with', async () => {
    const gated = new GatedRenderer();
    const local = await makeEnv({ renderer: gated, queue: { concurrency: 1 } });
    try {
      const accepted = await local.app.inject({ method: 'POST', url: '/api/exports', payload: { docId: DOC1 } });
      expect(accepted.statusCode, accepted.body).toBe(202);
      const { jobId } = ExportAcceptedSchema.parse(accepted.json());
      const [row] = local.query<{ meta_json: string }>('SELECT meta_json FROM export_jobs WHERE id = ?', jobId);
      const frozen = ExportMetaSchema.parse(JSON.parse(row!.meta_json));

      const doc = (await local.app.inject(`/api/docs/${DOC1}`)).json() as { rev: number; markdown: string };
      const saved = await local.app.inject({
        method: 'PUT', url: `/api/docs/${DOC1}`, headers: ifMatch(doc.rev),
        payload: { markdown: doc.markdown.replace(/^# .*$/m, '# Edited while the job waited') },
      });
      expect(saved.statusCode, saved.body).toBe(200);

      gated.go();
      for (let i = 0; i < 200 && gated.inputs.length === 0; i++) await sleep(25);
      expect(gated.inputs).toHaveLength(1);
      expect(gated.inputs[0]!.meta).toEqual(frozen);
      // The content is the committed version's, the metadata is the job's: both from acceptance.
      expect(gated.inputs[0]!.markdown).toBe(doc.markdown);
      expect(gated.inputs[0]!.meta!.title).not.toBe('Edited while the job waited');
    } finally {
      await local.close();
    }
  });
});
