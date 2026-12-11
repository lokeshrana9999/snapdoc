/**
 * Determinism: the same committed content exports to byte-identical PDFs, 3 forced renders in one
 * process and a 4th after a restart (fresh app and browser on the same data dir). Identical bytes
 * imply identical page rasters, so no raster pass is needed. Real Chromium, through the real routes.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  EditLayerSchema, ExportAcceptedSchema, ExportJobSchema, ImageInfoSchema,
  type EditLayer, type ExportJob,
} from '@snapdoc/contracts';
import { DOC1, DOC2, DOC3, makeEnv, sha, type TestEnv } from '../helpers.js';
import { sleep } from './support.js';

const EDITED_IMAGE = 'billing-redaction-screen.png';
const FINISH_MS = 120_000;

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

/** Export through the HTTP contract; returns the finished job and the downloaded PDF bytes. */
async function exportDoc(docId: string, force: boolean): Promise<{ job: ExportJob; pdf: Buffer }> {
  const accepted = await env.app.inject({ method: 'POST', url: '/api/exports', payload: { docId, force } });
  expect(accepted.statusCode, accepted.body).toBe(202);
  const { jobId } = ExportAcceptedSchema.parse(accepted.json());
  const job = await finished(jobId);
  expect(job.state, job.error ?? undefined).toBe('done');
  const pdf = await env.app.inject(`/api/exports/${jobId}/pdf`);
  expect(pdf.statusCode).toBe(200);
  expect(pdf.headers['content-type']).toBe('application/pdf');
  return { job, pdf: pdf.rawPayload };
}

/** 3 forced exports, then 1 after app.close() and a fresh buildApp on the same data dir. Returns the common hash. */
async function proveIdentical(docId: string): Promise<{ pdfSha: string; bytes: number; pages: number }> {
  const runs: { job: ExportJob; pdf: Buffer }[] = [];
  for (let i = 0; i < 3; i++) runs.push(await exportDoc(docId, true));
  await env.reboot();
  runs.push(await exportDoc(docId, true));

  const [first] = runs;
  const hashes = runs.map(({ pdf }) => sha(pdf));
  expect(new Set(hashes).size, `PDF sha256 per run: ${hashes.join(' ')}`).toBe(1);
  expect(runs.map(({ job }) => job.pdfSha)).toEqual(hashes);
  expect(runs.every(({ job }) => job.cached === false && job.renderMs !== null)).toBe(true);
  expect(new Set(runs.map(({ job }) => job.versionId)).size, 'one committed version').toBe(1);
  expect(new Set(runs.map(({ job }) => job.cacheKey)).size).toBe(1);
  expect(new Set(runs.map(({ pdf }) => pdf.length)).size).toBe(1);

  // A non-forced request for the same version is served from the cache, not rendered again.
  const cached = await exportDoc(docId, false);
  expect(cached.job.cached).toBe(true);
  expect(cached.job.pdfSha).toBe(hashes[0]);
  expect(sha(cached.pdf)).toBe(hashes[0]);
  return { pdfSha: hashes[0]!, bytes: first!.pdf.length, pages: first!.job.pages ?? 0 };
}

const results: Record<string, { pdfSha: string; bytes: number; pages: number }> = {};

describe('determinism: identical bytes across repeated and post-restart exports', () => {
  it.each([DOC1, DOC2, DOC3])('sample %s', async (docId) => {
    results[docId] = await proveIdentical(docId);
    console.log(`determinism ${docId}: ${results[docId].pages} pages, ${results[docId].bytes} bytes, sha256 ${results[docId].pdfSha}`);
  });

  it('sample 03 after saving an image edit (blur + crop + rect)', async () => {
    const info = ImageInfoSchema.array().parse((await env.app.inject(`/api/docs/${DOC3}/images`)).json())
      .find((image) => image.name === EDITED_IMAGE);
    if (!info) throw new Error(`${EDITED_IMAGE} missing from sample 03`);
    const layer: EditLayer = EditLayerSchema.parse({
      schema: 1,
      source: { sha256: info.sha256, width: info.width, height: info.height },
      crop: { x: 20, y: 10, w: Math.floor(info.width * 0.8), h: Math.floor(info.height * 0.8) },
      items: [
        { id: 'blur-1', type: 'blur', box: { x: 60, y: 80, w: 220, h: 60 }, mode: 'mosaic', block: 12 },
        { id: 'rect-1', type: 'rect', box: { x: 40, y: 40, w: 180, h: 90 }, style: { color: '#e5484d', width: 4 } },
      ],
    });
    const saved = await env.app.inject({ method: 'PUT', url: `/api/docs/${DOC3}/edits/${EDITED_IMAGE}`, payload: layer });
    expect(saved.statusCode, saved.body).toBe(200);

    const edited = await proveIdentical(DOC3);
    console.log(`determinism ${DOC3} edited: ${edited.pages} pages, ${edited.bytes} bytes, sha256 ${edited.pdfSha}`);
    // The edit must reach the PDF (otherwise the test would prove nothing about edited output).
    expect(edited.pdfSha).not.toBe(results[DOC3]?.pdfSha);
  });
});
