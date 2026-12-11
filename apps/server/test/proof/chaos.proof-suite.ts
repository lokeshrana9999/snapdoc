/**
 * Failure injection: kill Chromium mid-job, kill the whole server mid-job, and a render that never
 * finishes. Each case ends with a job that either completes (the first two) or fails with a
 * readable error (the third). Real Chromium and a real server process, except the timeout case,
 * where a renderer that never answers is the point.
 */
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { ExportAcceptedSchema, ExportJobSchema, HealthSchema, type ExportJob } from '@snapdoc/contracts';
import { buildApp } from '../../src/app.js';
import type { Renderer } from '../../src/ports.js';
import { DOC2, SEED_DIR, makeEnv, sha, type TestEnv } from '../helpers.js';
import { killTree, pidAlive, sleep, startServer, waitFor, type ServerProcess } from './support.js';

const FINISH_MS = 120_000;

describe('chaos: Chromium killed mid-job (in-process app, real Chromium)', () => {
  let env: TestEnv;
  beforeEach(async () => { env = await makeEnv(); });
  afterEach(async () => { await env.close(); });

  const health = async () => HealthSchema.parse((await env.app.inject('/api/health')).json());
  const job = async (id: string): Promise<ExportJob> => ExportJobSchema.parse((await env.app.inject(`/api/exports/${id}`)).json());
  const exportDoc = async (force: boolean) => {
    const reply = await env.app.inject({ method: 'POST', url: '/api/exports', payload: { docId: DOC2, force } });
    expect(reply.statusCode, reply.body).toBe(202);
    return ExportAcceptedSchema.parse(reply.json()).job;
  };

  it('retries on a fresh browser and finishes with the same bytes as a clean render', async () => {
    const started = await exportDoc(true);

    // The pid is known once Chromium is up; the 4K sample is still rendering for seconds after.
    const pid = await waitFor('Chromium pid', async () => (await health()).browser.pid ?? undefined, 60_000, 25);
    const midway = await job(started.id);
    expect(midway.state, 'the job must still be rendering when Chromium is killed').toBe('rendering');
    expect((await health()).browser.launches).toBe(1);
    killTree(pid);

    const final = await waitFor('job to finish', async () => {
      const current = await job(started.id);
      return current.state === 'done' || current.state === 'failed' ? current : undefined;
    }, FINISH_MS, 100);
    expect(final.state, final.error ?? undefined).toBe('done');
    expect(final.attempt, 'the killed attempt counts').toBeGreaterThanOrEqual(2);

    const after = await health();
    expect(after.browser.launches, 'Chromium was relaunched').toBeGreaterThanOrEqual(2);
    expect(after.browser.state).toBe('up');
    expect(after.browser.pid).not.toBe(pid);
    expect(pidAlive(pid)).toBe(false);

    const pdf = await env.app.inject(`/api/exports/${started.id}/pdf`);
    expect(pdf.statusCode).toBe(200);
    expect(sha(pdf.rawPayload)).toBe(final.pdfSha);
    // Recovery changes nothing about the output: a clean forced render is byte-identical.
    const clean = await exportDoc(true);
    const cleanDone = await waitFor('clean render', async () => {
      const current = await job(clean.id);
      return current.state === 'done' || current.state === 'failed' ? current : undefined;
    }, FINISH_MS, 100);
    expect(cleanDone.state).toBe('done');
    expect(cleanDone.pdfSha).toBe(final.pdfSha);
  });
});

describe('chaos: server killed mid-job (real server process)', () => {
  let dataDir: string;
  const servers: ServerProcess[] = [];
  beforeEach(() => { dataDir = mkdtempSync(path.join(tmpdir(), 'snapdoc-chaos-')); });
  afterEach(async () => {
    for (const server of servers.splice(0)) await server.kill();
    rmSync(dataDir, { recursive: true, force: true });
  });

  it('requeues the interrupted job on restart and completes it', async () => {
    const first = await startServer(dataDir);
    servers.push(first);
    const started = await first.api.startExport(DOC2, true);

    await waitFor('job to start rendering', async () => {
      const current = await first.api.job(started.id);
      if (current.state === 'done') throw new Error('Job finished before the server could be killed');
      return current.state === 'rendering' ? true : undefined;
    }, 60_000, 25);
    // Give Chromium a moment to be mid-render, then no handlers, no cleanup: taskkill /T /F.
    await sleep(500);
    expect((await first.api.job(started.id)).state).toBe('rendering');
    await first.kill();
    expect(pidAlive(first.pid)).toBe(false);

    const second = await startServer(dataDir);
    servers.push(second);
    const final = await second.api.finish(started.id, FINISH_MS);
    expect(final.id, 'the same job, not a new one').toBe(started.id);
    expect(final.state, final.error ?? undefined).toBe('done');
    expect(final.attempt).toBeGreaterThanOrEqual(2);
    const pdf = await second.api.pdf(started.id);
    expect(pdf.subarray(0, 5).toString('latin1')).toBe('%PDF-');
    expect(sha(pdf)).toBe(final.pdfSha);
    expect((await second.api.job(started.id)).versionId).toBe(started.versionId);

    expect(await second.stop()).toBe(0);
  });
});

describe('chaos: a render that never finishes', () => {
  let dataDir: string;
  beforeEach(() => { dataDir = mkdtempSync(path.join(tmpdir(), 'snapdoc-timeout-')); });

  it('fails after 3 attempts with a readable error', async () => {
    let calls = 0;
    const hung: Renderer = {
      version: 'hung-renderer',
      renderPdf: () => { calls++; return new Promise(() => undefined); },
      close: async () => undefined,
    };
    const app = buildApp({
      dataDir, seedDir: SEED_DIR, renderer: hung, logger: false,
      queue: { timeoutMs: 1500, backoffMs: () => 50 },
    });
    try {
      await app.ready();
      const accepted = await app.inject({ method: 'POST', url: '/api/exports', payload: { docId: DOC2, force: true } });
      expect(accepted.statusCode, accepted.body).toBe(202);
      const { jobId } = ExportAcceptedSchema.parse(accepted.json());
      const final = await waitFor('job to fail', async () => {
        const current = ExportJobSchema.parse((await app.inject(`/api/exports/${jobId}`)).json());
        return current.state === 'failed' || current.state === 'done' ? current : undefined;
      }, 30_000, 100);
      expect(final.state).toBe('failed');
      expect(final.attempt).toBe(3);
      expect(final.maxAttempts).toBe(3);
      expect(final.error).toMatch(/did not finish within/);
      expect(final.pdfSha).toBeNull();
      expect(calls).toBe(3);
      const pdf = await app.inject(`/api/exports/${jobId}/pdf`);
      expect(pdf.statusCode, 'no PDF for a failed job').toBe(409);
    } finally {
      await app.close();
      rmSync(dataDir, { recursive: true, force: true });
    }
  });
});
