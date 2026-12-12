/**
 * Determinism under load: for every sample, 10 pairs of forced exports of the same committed
 * version are requested at once (20 jobs racing through the queue and the shared browser), and
 * every PDF must be byte-identical. On a mismatch both PDFs are kept in test/out for diffing.
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { ExportAcceptedSchema, ExportJobSchema, type ExportJob } from '@snapdoc/contracts';
import { DOC1, DOC2, DOC3, makeEnv, sha, type TestEnv } from '../helpers.js';
import { sleep } from './support.js';

const PAIRS = Number(process.env.SNAPDOC_STRESS_PAIRS ?? 10);
const FINISH_MS = 300_000;
const OUT = path.join(import.meta.dirname, '..', 'out');

let env: TestEnv;
beforeAll(async () => { env = await makeEnv(); });
afterAll(async () => { await env?.close(); });

async function finished(jobId: string): Promise<ExportJob> {
  const deadline = Date.now() + FINISH_MS;
  for (;;) {
    const job = ExportJobSchema.parse((await env.app.inject(`/api/exports/${jobId}`)).json());
    if (job.state === 'done' || job.state === 'failed') return job;
    if (Date.now() > deadline) throw new Error(`Job ${jobId} still ${job.state} after ${FINISH_MS} ms`);
    await sleep(100);
  }
}

async function forcedExport(docId: string): Promise<{ job: ExportJob; pdf: Buffer }> {
  const accepted = await env.app.inject({ method: 'POST', url: '/api/exports', payload: { docId, force: true } });
  expect(accepted.statusCode, accepted.body).toBe(202);
  const job = await finished(ExportAcceptedSchema.parse(accepted.json()).jobId);
  expect(job.state, job.error ?? undefined).toBe('done');
  const pdf = await env.app.inject(`/api/exports/${job.id}/pdf`);
  expect(pdf.statusCode).toBe(200);
  return { job, pdf: pdf.rawPayload };
}

describe(`determinism under load: ${PAIRS} parallel export pairs per sample`, () => {
  it.each([DOC1, DOC2, DOC3])('sample %s', async (docId) => {
    const runs = await Promise.all(Array.from({ length: PAIRS * 2 }, () => forcedExport(docId)));
    expect(new Set(runs.map(({ job }) => job.versionId)).size, 'one committed version').toBe(1);
    const hashes = runs.map(({ pdf }) => sha(pdf));
    const distinct = [...new Set(hashes)];
    if (distinct.length > 1) {
      mkdirSync(OUT, { recursive: true });
      distinct.forEach((hash, i) => writeFileSync(path.join(OUT, `stress-${docId}-${i}.pdf`), runs[hashes.indexOf(hash)]!.pdf));
    }
    expect(distinct.length, `distinct PDFs for ${docId}: ${distinct.map((h) => `${h.slice(0, 12)}×${hashes.filter((x) => x === h).length}`).join(' ')}`).toBe(1);
  }, FINISH_MS);
});
