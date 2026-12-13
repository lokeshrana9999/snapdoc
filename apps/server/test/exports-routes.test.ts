import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { AddressInfo } from 'node:net';
import {
  ApiErrorSchema, ExportAcceptedSchema, ExportEventSchema, ExportJobSchema, HealthSchema, ImageInfoSchema,
  type ExportJob,
} from '@snapdoc/contracts';
import type { ExportQueueOptions } from '../src/services/export-queue.js';
import { FakeRenderer } from './fakes/index.js';
import { DOC1, DOC2, DOC3, ifMatch, makeEnv, sha, type TestEnv } from './helpers.js';

let env: TestEnv;
let renderer: FakeRenderer;

async function start(queue?: ExportQueueOptions, delayMs = 5): Promise<void> {
  renderer = new FakeRenderer(delayMs);
  env = await makeEnv({ renderer, queue });
}

async function post(docId: string, force?: boolean): Promise<{ status: number; body: unknown }> {
  const reply = await env.app.inject({
    method: 'POST', url: '/api/exports', payload: force === undefined ? { docId } : { docId, force },
  });
  return { status: reply.statusCode, body: reply.json() };
}

async function accept(docId: string, force?: boolean): Promise<ExportJob> {
  const { status, body } = await post(docId, force);
  expect(status, JSON.stringify(body)).toBe(202);
  return ExportAcceptedSchema.parse(body).job;
}

async function getJob(id: string): Promise<ExportJob> {
  const reply = await env.app.inject(`/api/exports/${id}`);
  expect(reply.statusCode, reply.body).toBe(200);
  return ExportJobSchema.parse(reply.json());
}

async function waitFor(id: string, states: ExportJob['state'][] = ['done', 'failed']): Promise<ExportJob> {
  const deadline = Date.now() + 4000;
  for (;;) {
    const job = await getJob(id);
    if (states.includes(job.state)) return job;
    if (Date.now() > deadline) throw new Error(`Job ${id} stuck in ${job.state}`);
    await new Promise((resolve) => setTimeout(resolve, 5));
  }
}

describe('export routes', () => {
  beforeEach(async () => { await start(); });
  afterEach(async () => { await env.close(); });

  it('accepts an export with 202 and a job that reaches done', async () => {
    const { status, body } = await post(DOC1);
    expect(status).toBe(202);
    const accepted = ExportAcceptedSchema.parse(body);
    expect(accepted.jobId).toBe(accepted.job.id);
    expect(accepted.job.docId).toBe(DOC1);
    expect(['queued', 'rendering']).toContain(accepted.job.state);
    expect(accepted.job.cached).toBe(false);

    const done = await waitFor(accepted.jobId);
    expect(done.state).toBe('done');
    expect(done.pages).toBe(1);
    expect(done.bytes).toBeGreaterThan(0);
    expect(done.pdfSha).toMatch(/^[0-9a-f]{64}$/);
    expect(done.cached).toBe(false);
    expect(done.renderMs).not.toBeNull();
    expect(renderer.calls).toHaveLength(1);
  });

  it('serves the finished PDF with content-addressed caching headers', async () => {
    const job = await waitFor((await accept(DOC1)).id);
    const reply = await env.app.inject(`/api/exports/${job.id}/pdf`);
    expect(reply.statusCode).toBe(200);
    expect(reply.headers['content-type']).toBe('application/pdf');
    expect(reply.headers['content-disposition']).toBe(`attachment; filename="Setting Up SAML 2.0 SSO & Role Permissions.pdf"`);
    expect(reply.headers['content-length']).toBe(String(reply.rawPayload.length));
    expect(reply.headers['cache-control']).toBe('private, max-age=31536000, immutable');
    expect(reply.headers.etag).toBe(`"${job.pdfSha}"`);
    expect(sha(reply.rawPayload)).toBe(job.pdfSha);
    expect(reply.rawPayload.toString().startsWith('%PDF-fake')).toBe(true);
  });

  it('answers 404 for unknown documents and jobs, 400 for malformed input', async () => {
    const unknownDoc = await post('no-such-doc');
    expect(unknownDoc.status).toBe(404);
    expect(ApiErrorSchema.parse(unknownDoc.body).error).toBe('not_found');

    expect((await post('Not A Doc Id')).status).toBe(400);
    const badBody = await env.app.inject({ method: 'POST', url: '/api/exports', payload: { docId: DOC1, force: 'yes' } });
    expect(badBody.statusCode).toBe(400);
    expect(ApiErrorSchema.parse(badBody.json()).error).toBe('invalid_body');
    const noBody = await env.app.inject({ method: 'POST', url: '/api/exports', payload: {} });
    expect(noBody.statusCode).toBe(400);

    const missing = await env.app.inject('/api/exports/00000000-0000-4000-8000-000000000000');
    expect(missing.statusCode).toBe(404);
    expect(ApiErrorSchema.parse(missing.json()).error).toBe('not_found');
    expect((await env.app.inject('/api/exports/00000000-0000-4000-8000-000000000000/pdf')).statusCode).toBe(404);

    const badId = await env.app.inject('/api/exports/bad_id!');
    expect(badId.statusCode).toBe(400);
    expect(ApiErrorSchema.parse(badId.json()).error).toBe('invalid_job_id');
    expect((await env.app.inject(`/api/exports/${'a'.repeat(65)}`)).statusCode).toBe(400);
    expect((await env.app.inject('/api/exports?docId=Not%20A%20Doc')).statusCode).toBe(400);
    expect(renderer.calls).toHaveLength(0);
  });

  it('dedupes the same document while its export is queued or rendering', async () => {
    renderer.delayMs = 100;
    const first = await accept(DOC1);
    const second = await accept(DOC1);
    expect(second.id).toBe(first.id);
    await waitFor(first.id);
    expect(renderer.calls).toHaveLength(1);
  });

  it('re-export after done is a cache hit with a new job; force renders again', async () => {
    const first = await waitFor((await accept(DOC1)).id);
    const again = await accept(DOC1);
    expect(again.id).not.toBe(first.id);
    expect(again.state).toBe('done');
    expect(again.cached).toBe(true);
    expect(again.pdfSha).toBe(first.pdfSha);
    expect(again.renderMs).toBeNull();
    expect(renderer.calls).toHaveLength(1);

    const forced = await accept(DOC1, true);
    expect(forced.id).not.toBe(first.id);
    expect(forced.cached).toBe(false);
    const forcedDone = await waitFor(forced.id);
    expect(forcedDone.state).toBe('done');
    expect(forcedDone.cached).toBe(false);
    expect(forcedDone.pdfSha).toBe(first.pdfSha);
    expect(renderer.calls).toHaveLength(2);
  });

  it('lists jobs newest first, optionally for one document', async () => {
    const a = await accept(DOC1);
    await waitFor(a.id);
    const b = await accept(DOC2);
    await waitFor(b.id);
    const c = await accept(DOC1, true);
    await waitFor(c.id);

    const all = ExportJobSchema.array().parse((await env.app.inject('/api/exports')).json());
    expect(all.map((j) => j.id)).toEqual([c.id, b.id, a.id]);
    const only1 = ExportJobSchema.array().parse((await env.app.inject(`/api/exports?docId=${DOC1}`)).json());
    expect(only1.map((j) => j.id)).toEqual([c.id, a.id]);
    const none = ExportJobSchema.array().parse((await env.app.inject(`/api/exports?docId=${DOC3}`)).json());
    expect(none).toEqual([]);
  });

  it('renders the version committed at request time, not the document as edited afterwards', async () => {
    // One slot, busy with DOC2: the DOC1 job is still queued when DOC1 is edited.
    await env.close();
    await start({ concurrency: 1 }, 80);
    const blocker = await accept(DOC2);
    const job = await accept(DOC1);
    expect(job.state).toBe('queued');

    const before = (await env.app.inject(`/api/docs/${DOC1}`)).json() as { markdown: string; rev: number };
    const edited = `${before.markdown}\n\nEdited after the export was requested.\n`;
    const saved = await env.app.inject({
      method: 'PUT', url: `/api/docs/${DOC1}`, headers: ifMatch(before.rev), payload: { markdown: edited },
    });
    expect(saved.statusCode, saved.body).toBe(200);

    await waitFor(blocker.id);
    await waitFor(job.id);
    const call = renderer.calls.find((c) => c.docId === DOC1);
    expect(call?.markdown).toBe(before.markdown);
    expect(call?.markdown).not.toContain('Edited after the export');

    // Exporting again now commits the edited text: a different version, not a cache hit.
    const next = await accept(DOC1);
    expect(next.versionId).not.toBe(job.versionId);
    expect(next.cached).toBe(false);
    await waitFor(next.id);
    expect(renderer.calls.filter((c) => c.docId === DOC1).at(-1)?.markdown).toBe(edited);
  });

  it('refuses an export with an edit it cannot draw: 422 unexportable_edit, nothing rendered', async () => {
    const name = 'billing-redaction-screen.png';
    const info = ImageInfoSchema.array().parse((await env.app.inject(`/api/docs/${DOC3}/images`)).json())
      .find((image) => image.name === name)!;
    const source = { sha256: info.sha256, width: info.width, height: info.height };
    const saved = await env.app.inject({
      method: 'PUT',
      url: `/api/docs/${DOC3}/edits/${name}`,
      payload: { schema: 1, source, crop: null, items: [{ id: 'no-box', type: 'blur', mode: 'mosaic', block: 20 }] },
    });
    expect(saved.statusCode, saved.body).toBe(200);

    const { status, body } = await post(DOC3);
    expect(status).toBe(422);
    expect(ApiErrorSchema.parse(body).error).toBe('unexportable_edit');
    expect(renderer.calls).toHaveLength(0);
    expect(await env.app.inject('/api/exports').then((r) => r.json())).toEqual([]);
  });

  it('reports queue stats in /api/health', async () => {
    const health = HealthSchema.parse((await env.app.inject('/api/health')).json());
    expect(health.queue).toMatchObject({ queued: 0, running: 0, maxQueued: 200 });
    expect(health.queue.concurrency).toBeGreaterThanOrEqual(1);
  });
});

describe('export routes with a stuck renderer', () => {
  afterEach(async () => { await env.close(); });

  it('answers 409 not_ready for the PDF of a job that is not done', async () => {
    await start({ timeoutMs: 400, maxAttempts: 1 });
    renderer.plan.push('hang');
    const job = await accept(DOC1);
    const early = await env.app.inject(`/api/exports/${job.id}/pdf`);
    expect(early.statusCode).toBe(409);
    expect(ApiErrorSchema.parse(early.json()).error).toBe('not_ready');

    const failed = await waitFor(job.id);
    expect(failed.state).toBe('failed');
    expect(failed.error).toContain('did not finish');
    expect((await env.app.inject(`/api/exports/${job.id}/pdf`)).statusCode).toBe(409);
  });

  it('answers 429 queue_full once maxQueued jobs are waiting, and shows it in /api/health', async () => {
    await start({ maxQueued: 2, concurrency: 1, timeoutMs: 1500, maxAttempts: 1 });
    renderer.plan.push('hang', 'hang', 'hang');
    await accept(DOC1); // takes the only slot
    await accept(DOC1, true); // queued 1
    await accept(DOC1, true); // queued 2
    const full = await post(DOC1, true);
    expect(full.status).toBe(429);
    expect(ApiErrorSchema.parse(full.body).error).toBe('queue_full');

    const health = HealthSchema.parse((await env.app.inject('/api/health')).json());
    expect(health.queue).toMatchObject({ queued: 2, running: 1, concurrency: 1, maxQueued: 2 });
  });
});

describe('GET /api/events', () => {
  async function listen(): Promise<string> {
    await env.app.listen({ port: 0, host: '127.0.0.1' });
    return `http://127.0.0.1:${(env.app.server.address() as AddressInfo).port}`;
  }

  /** Read the stream until `done(text)` is true; returns everything read so far. */
  async function readUntil(
    reader: ReadableStreamDefaultReader<Uint8Array>, buffer: { text: string }, done: (text: string) => boolean,
  ): Promise<string> {
    const decoder = new TextDecoder();
    const deadline = Date.now() + 3000;
    while (!done(buffer.text)) {
      if (Date.now() > deadline) throw new Error(`Timed out; got: ${buffer.text}`);
      const chunk = await Promise.race([
        reader.read(),
        new Promise<never>((_r, reject) => setTimeout(() => reject(new Error(`Timed out; got: ${buffer.text}`)), 3000)),
      ]);
      if (chunk.done) break;
      buffer.text += decoder.decode(chunk.value, { stream: true });
    }
    return buffer.text;
  }

  function jobEvents(text: string): ExportJob[] {
    // The last block may be cut mid-message by a chunk boundary; only blank-line-terminated blocks are complete.
    return text.split('\n\n').slice(0, -1)
      .filter((block) => block.startsWith('event: job\ndata: '))
      .map((block) => ExportEventSchema.parse(JSON.parse(block.slice('event: job\ndata: '.length))).job);
  }

  beforeEach(async () => { await start(undefined, 40); });
  afterEach(async () => { await env.close(); });

  it('sends a snapshot on connect, then every state change of a new export', async () => {
    const old = await waitFor((await accept(DOC2)).id);
    const base = await listen();
    const controller = new AbortController();
    const res = await fetch(`${base}/api/events`, { signal: controller.signal });
    expect(res.status).toBe(200);
    expect(res.headers.get('content-type')).toBe('text/event-stream; charset=utf-8');
    expect(res.headers.get('cache-control')).toBe('no-cache, no-transform');
    expect(res.headers.get('x-accel-buffering')).toBe('no');
    const reader = res.body!.getReader();
    const buffer = { text: '' };

    await readUntil(reader, buffer, (t) => jobEvents(t).some((j) => j.id === old.id));
    expect(buffer.text.startsWith('retry: 2000\n\n')).toBe(true);
    expect(jobEvents(buffer.text).find((j) => j.id === old.id)?.state).toBe('done');

    const fresh = await accept(DOC1);
    await readUntil(reader, buffer, (t) => jobEvents(t).some((j) => j.id === fresh.id && j.state === 'done'));
    const states = jobEvents(buffer.text).filter((j) => j.id === fresh.id).map((j) => j.state);
    expect(states).toEqual(['queued', 'rendering', 'done']);

    controller.abort();
  });

  it('lets the server close within 2 s while a client is still connected', async () => {
    const base = await listen();
    const res = await fetch(`${base}/api/events`);
    const reader = res.body!.getReader();
    const buffer = { text: '' };
    await readUntil(reader, buffer, (t) => t.includes('retry: 2000'));

    const started = Date.now();
    await env.app.close();
    expect(Date.now() - started).toBeLessThan(2000);
    // The server ended the stream, so the client sees a clean end.
    const end = await Promise.race([
      reader.read(),
      new Promise<never>((_r, reject) => setTimeout(() => reject(new Error('stream not ended')), 2000)),
    ]);
    expect(end.done).toBe(true);
  });

  it('lets the server close within 2 s after the client hung up', async () => {
    const base = await listen();
    const res = await fetch(`${base}/api/events`);
    const reader = res.body!.getReader();
    await readUntil(reader, { text: '' }, (t) => t.includes('retry: 2000'));
    await reader.cancel();

    const started = Date.now();
    await env.app.close();
    expect(Date.now() - started).toBeLessThan(2000);
  });
});
