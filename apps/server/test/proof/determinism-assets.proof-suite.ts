/**
 * Determinism when assets arrive late or out of order: the renderer's font, stylesheet and image
 * responses are held for random times (seeded, up to 400 ms), and every PDF must still be
 * byte-identical to the render with no delay. Catches a render that prints before a font face or
 * an image has loaded (a fallback face changes the subsets, the object order and the bytes).
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { ExportAcceptedSchema, ExportJobSchema, type ExportJob } from '@snapdoc/contracts';
import { PlaywrightRenderer } from '../../src/adapters/playwright-renderer.js';
import { DOC1, DOC2, DOC3, makeEnv, sha, type TestEnv } from '../helpers.js';
import { sleep } from './support.js';

const ROUNDS = Number(process.env.SNAPDOC_DELAY_ROUNDS ?? 6);
const MAX_DELAY_MS = 400;
const OUT = path.join(import.meta.dirname, '..', 'out');

/** Deterministic PRNG (mulberry32), so a failing seed can be replayed. */
function prng(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

let random: (() => number) | null = null;
const renderer = new PlaywrightRenderer({
  assetDelayMs: (pathname) => (random && pathname !== '/' ? Math.floor(random() * MAX_DELAY_MS) : 0),
});

let env: TestEnv;
beforeAll(async () => { env = await makeEnv({ renderer }); });
afterAll(async () => { await env?.close(); await renderer.close(); });

async function finished(jobId: string): Promise<ExportJob> {
  for (;;) {
    const job = ExportJobSchema.parse((await env.app.inject(`/api/exports/${jobId}`)).json());
    if (job.state === 'done' || job.state === 'failed') return job;
    await sleep(100);
  }
}

async function forcedExport(docId: string): Promise<Buffer> {
  const accepted = await env.app.inject({ method: 'POST', url: '/api/exports', payload: { docId, force: true } });
  expect(accepted.statusCode, accepted.body).toBe(202);
  const job = await finished(ExportAcceptedSchema.parse(accepted.json()).jobId);
  expect(job.state, job.error ?? undefined).toBe('done');
  return (await env.app.inject(`/api/exports/${job.id}/pdf`)).rawPayload;
}

describe(`determinism with late assets: ${ROUNDS} delayed renders per sample match the undelayed one`, () => {
  it.each([DOC1, DOC2, DOC3])('sample %s', async (docId) => {
    random = null;
    const reference = await forcedExport(docId);
    const mismatches: number[] = [];
    for (let seed = 1; seed <= ROUNDS; seed++) {
      random = prng(seed * 7919);
      const pdf = await forcedExport(docId);
      if (sha(pdf) !== sha(reference)) {
        mismatches.push(seed);
        mkdirSync(OUT, { recursive: true });
        writeFileSync(path.join(OUT, `delay-${docId}-ref.pdf`), reference);
        writeFileSync(path.join(OUT, `delay-${docId}-seed${seed}.pdf`), pdf);
      }
    }
    random = null;
    expect(mismatches, `seeds whose render differed from the undelayed one (${docId})`).toEqual([]);
  });
});
