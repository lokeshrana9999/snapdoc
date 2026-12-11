/**
 * The AI stream over a real socket: what app.inject cannot show (the connection staying open after
 * the request body is done, a client leaving, a server closing with streams open).
 */
import { mkdtempSync, rmSync } from 'node:fs';
import { request, type ClientRequest, type IncomingMessage } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import type { FastifyInstance } from 'fastify';
import { AiEventSchema, ApiErrorSchema, type AiEvent, type AiStatus } from '@snapdoc/contracts';
import { buildApp, type AiTuning } from '../src/app.js';
import { DEMO_ANSWERS, DEMO_EXAMPLE, FakeAiAdapter, type FakeAiOptions } from '../src/adapters/ai-fake.js';
import { parseUserMessage } from '../src/services/ai-prompts.js';
import { FakeRenderer } from './fakes/index.js';
import { SEED_DIR } from './helpers.js';

let app: FastifyInstance | undefined;
let dataDir: string | undefined;
let port = 0;

class CountingFake extends FakeAiAdapter {
  statusCalls = 0;
  override status(): Promise<AiStatus> {
    this.statusCalls += 1;
    return super.status();
  }
  /** Selections of the requests the adapter actually started, in order. */
  get started(): string[] {
    return this.requests.map((r) => parseUserMessage(r.user)?.selection ?? '?');
  }
}

async function start(options: FakeAiOptions = {}, tuning?: AiTuning): Promise<CountingFake> {
  const adapter = new CountingFake({ chunkDelayMs: 1, ...options });
  dataDir = mkdtempSync(path.join(tmpdir(), 'snapdoc-ai-http-'));
  app = buildApp({ dataDir, seedDir: SEED_DIR, renderer: new FakeRenderer(0), ai: adapter, aiTuning: tuning });
  await app.listen({ port: 0, host: '127.0.0.1' });
  port = (app.server.address() as AddressInfo).port;
  return adapter;
}

afterEach(async () => {
  await app?.close();
  app = undefined;
  if (dataDir) rmSync(dataDir, { recursive: true, force: true });
  dataDir = undefined;
});

interface Res {
  status: number;
  headers: IncomingMessage['headers'];
  raw: IncomingMessage;
  json(): Promise<unknown>;
}

/** POST /api/ai/run on its own socket (no keep-alive pool), so an abort really closes that connection. */
function post(selection: string, feature = 'rewrite'): { response: Promise<Res>; abort: () => void } {
  const body = JSON.stringify({ feature, selection });
  let req: ClientRequest | undefined;
  const response = new Promise<Res>((resolve, reject) => {
    req = request({
      host: '127.0.0.1', port, method: 'POST', path: '/api/ai/run', agent: false,
      headers: { 'content-type': 'application/json', 'content-length': Buffer.byteLength(body), 'x-snapdoc-ai': '1' },
    }, (raw) => resolve({
      status: raw.statusCode ?? 0,
      headers: raw.headers,
      raw,
      json: async () => {
        let text = '';
        for await (const chunk of raw) text += String(chunk);
        return JSON.parse(text);
      },
    }));
    req.on('error', reject);
    req.end(body);
  });
  response.catch(() => undefined);
  return { response, abort: () => req?.destroy() };
}

/** Frames as they arrive; ends with the stream. */
async function* frames(response: Res): AsyncGenerator<AiEvent> {
  response.raw.setEncoding('utf8');
  let buffer = '';
  try {
    for await (const chunk of response.raw) {
      buffer += String(chunk);
      for (let end = buffer.indexOf('\n\n'); end >= 0; end = buffer.indexOf('\n\n')) {
        const frame = buffer.slice(0, end);
        buffer = buffer.slice(end + 2);
        expect(frame.startsWith('data: ')).toBe(true);
        yield AiEventSchema.parse(JSON.parse(frame.slice(6)));
      }
    }
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code !== 'ECONNRESET' && (err as Error).message !== 'aborted') throw err;
  }
}

async function until(check: () => boolean, ms = 3_000): Promise<void> {
  const end = Date.now() + ms;
  while (!check()) {
    if (Date.now() > end) throw new Error('condition not reached');
    await new Promise((resolve) => setTimeout(resolve, 5));
  }
}

const sleep = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));

describe('AI stream over a real socket', () => {
  it('keeps streaming long after the request body completed and delivers deltas incrementally', async () => {
    const adapter = await start({ chunkDelayMs: 60 });
    const { response } = post(DEMO_EXAMPLE, 'steps');
    const res = await response;
    expect(res.status).toBe(200);
    expect(res.headers['content-type']).toBe('text/event-stream; charset=utf-8');
    expect(res.headers['cache-control']).toBe('no-store, no-transform');
    expect(res.headers['access-control-allow-origin']).toBeUndefined();

    const seen: { event: AiEvent; at: number }[] = [];
    const started = Date.now();
    for await (const event of frames(res)) seen.push({ event, at: Date.now() - started });
    expect(seen.map((s) => s.event.type)).toEqual(['meta', 'delta', 'delta', 'delta', 'delta', 'result']);
    expect(seen.at(-1)?.event).toMatchObject({ type: 'result', text: DEMO_ANSWERS.steps });
    // 3 pauses of 60 ms: the first delta came well before the last, on the same open connection.
    expect(seen[1]!.at).toBeLessThan(seen[5]!.at - 100);
    expect(adapter.active).toBe(0);
  });

  it('aborts the adapter and frees the slot when the client disconnects mid-stream', async () => {
    const adapter = await start({ respond: () => ({ hang: true }) }, { running: 1, queued: 0 });
    const first = post('first');
    const res = await first.response;
    const reader = frames(res);
    expect((await reader.next()).value).toMatchObject({ type: 'meta', provider: 'fake' });
    await until(() => adapter.active === 1);

    first.abort();
    await until(() => adapter.active === 0);

    // The only slot is free again: a new run is admitted instead of getting 429.
    const second = post('second');
    const res2 = await second.response;
    expect(res2.status).toBe(200);
    await until(() => adapter.active === 1);
    expect(adapter.started).toEqual(['first', 'second']);
    second.abort();
    await until(() => adapter.active === 0);
  });

  it('answers 429 to a request beyond running + queued while others hold the slots', async () => {
    const adapter = await start({ respond: () => ({ hang: true }) }, { running: 1, queued: 1, maxWaitMs: 5_000 });
    const a = post('a');
    await until(() => adapter.active === 1);
    const b = post('b'); // queued
    await until(() => adapter.statusCalls === 2);
    await sleep(30);
    const c = await post('c').response;
    expect(c.status).toBe(429);
    expect(ApiErrorSchema.parse(await c.json()).error).toBe('busy');
    expect(adapter.started).toEqual(['a']);
    a.abort();
    b.abort();
  });

  it('drops a run that is aborted while queued, before it can start, and keeps its place free', async () => {
    const adapter = await start({ respond: () => ({ hang: true }) }, { running: 1, queued: 1, maxWaitMs: 5_000 });
    const a = post('a');
    await until(() => adapter.active === 1);
    const b = post('b');
    await until(() => adapter.statusCalls === 2);
    await sleep(30); // b is now waiting for a slot

    b.abort();
    await sleep(30);
    const c = post('c'); // takes b's place in the queue
    await until(() => adapter.statusCalls === 3);
    await sleep(30);

    a.abort(); // the slot goes to c, never to the aborted b
    await until(() => adapter.active === 1 && adapter.started.length === 2);
    expect(adapter.started).toEqual(['a', 'c']);
    const res = await c.response;
    expect(res.status).toBe(200);
    c.abort();
    await until(() => adapter.active === 0);
    expect(adapter.started).toEqual(['a', 'c']);
  });

  it('finishes app.close() promptly with an active stream and a queued request, ending both', async () => {
    const adapter = await start({ respond: () => ({ hang: true }) }, { running: 1, queued: 1, maxWaitMs: 30_000 });
    const active = post('active');
    const activeRes = await active.response;
    const reader = frames(activeRes);
    expect((await reader.next()).value).toMatchObject({ type: 'meta' });
    const queued = post('queued');
    await until(() => adapter.statusCalls === 2);
    await sleep(30);

    const started = Date.now();
    await app!.close();
    app = undefined;
    expect(Date.now() - started).toBeLessThan(2_000);

    // The active stream just ends (no terminal event: the client reads that as an interrupted run).
    const rest: AiEvent[] = [];
    for await (const event of reader) rest.push(event);
    expect(rest).toEqual([]);
    expect(adapter.active).toBe(0);
    // The queued request is answered with a plain 503 or the connection is closed; it never hangs.
    const queuedResult = await Promise.race([
      queued.response.then((r) => r.status, () => 'closed' as const),
      sleep(2_000).then(() => 'hung' as const),
    ]);
    expect([503, 'closed']).toContain(queuedResult);
    expect(adapter.started).toEqual(['active']);
  });

  it('applies the guard to a real connection: foreign Host, foreign Origin and a missing header all get 403', async () => {
    const adapter = await start();
    const port = (app!.server.address() as AddressInfo).port;
    const call = (method: string, url: string, headers: Record<string, string>, body?: string): Promise<number> =>
      new Promise((resolve, reject) => {
        const req = request({ host: '127.0.0.1', port, method, path: url, headers }, (res) => {
          res.resume();
          res.on('end', () => resolve(res.statusCode ?? 0));
        });
        req.on('error', reject);
        req.end(body);
      });
    const body = JSON.stringify({ feature: 'rewrite', selection: 'x' });
    const json = { 'content-type': 'application/json', 'content-length': String(Buffer.byteLength(body)) };
    const own = `127.0.0.1:${port}`;

    expect(await call('GET', '/api/ai/status', { host: own })).toBe(200);
    expect(await call('GET', '/api/ai/status', { host: `evil.example:${port}` })).toBe(403);
    expect(await call('GET', '/api/ai/status', { host: `127.0.0.1:${port + 1}` })).toBe(403);
    expect(await call('POST', '/api/ai/run', { ...json, host: own }, body)).toBe(403); // no X-Snapdoc-AI
    expect(await call('POST', '/api/ai/run', { ...json, host: own, 'x-snapdoc-ai': '1', origin: 'https://evil.example' }, body)).toBe(403);
    expect(await call('POST', '/api/ai/run', { ...json, host: own, 'x-snapdoc-ai': '1', origin: 'null' }, body)).toBe(403);
    expect(adapter.requests).toHaveLength(0);
    // The real server port is accepted (the guard compares with the socket's local port, not a constant).
    expect(await call('POST', '/api/ai/run', { ...json, host: own, 'x-snapdoc-ai': '1', origin: `http://${own}` }, body)).toBe(200);
  });
});
