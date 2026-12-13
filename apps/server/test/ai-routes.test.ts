import { EventEmitter } from 'node:events';
import { mkdtempSync, rmSync } from 'node:fs';
import type { ServerResponse } from 'node:http';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import type { FastifyInstance, LightMyRequestResponse } from 'fastify';
import {
  AI_NO_CHANGE, AiEventSchema, AiStatusSchema, ApiErrorSchema, type AiEvent, type AiTransformFeature, type AiStatus,
} from '@snapdoc/contracts';
import { buildApp, type AiTuning } from '../src/app.js';
import { DEMO_ANSWERS, DEMO_EXAMPLE, FakeAiAdapter, type FakeAiOptions } from '../src/adapters/ai-fake.js';
import { NoneAiAdapter } from '../src/adapters/ai-none.js';
import type { AiPort } from '../src/ports.js';
import { pipeEvents } from '../src/routes/ai.js';
import { aiGuardFailure, isLoopback } from '../src/routes/ai-guard.js';
import { FakeRenderer } from './fakes/index.js';
import { SEED_DIR } from './helpers.js';

const OK_HEADERS = { host: 'localhost:5173', 'x-snapdoc-ai': '1' };

let app: FastifyInstance | undefined;
let dataDir: string | undefined;

async function cleanup(): Promise<void> {
  await app?.close();
  app = undefined;
  if (dataDir) rmSync(dataDir, { recursive: true, force: true });
  dataDir = undefined;
}

/** Boot an app (closing any earlier one of this test) with the given AI port; `undefined` means the default. */
async function start(ai?: AiPort | null, tuning?: AiTuning): Promise<FastifyInstance> {
  await cleanup();
  dataDir = mkdtempSync(path.join(tmpdir(), 'snapdoc-ai-test-'));
  app = buildApp({ dataDir, seedDir: SEED_DIR, renderer: new FakeRenderer(0), ...(ai !== undefined ? { ai } : {}), aiTuning: tuning });
  await app.ready();
  return app;
}

afterEach(cleanup);

function run(server: FastifyInstance, payload: unknown, headers: Record<string, string> = OK_HEADERS): Promise<LightMyRequestResponse> {
  return server.inject({ method: 'POST', url: '/api/ai/run', headers, payload: payload as object });
}

function frames(reply: LightMyRequestResponse): AiEvent[] {
  return reply.body
    .split('\n\n')
    .filter((frame) => frame !== '')
    .map((frame) => {
      expect(frame.startsWith('data: ')).toBe(true);
      return AiEventSchema.parse(JSON.parse(frame.slice('data: '.length)));
    });
}

const fast: FakeAiOptions = { chunkDelayMs: 1 };
const reply = (text: string): FakeAiOptions => ({ ...fast, respond: () => ({ text }) });

describe('GET /api/ai/status and POST /api/ai/status/refresh', () => {
  it('reports the fake adapter as an available demo with its example', async () => {
    const server = await start(new FakeAiAdapter(fast));
    const res = await server.inject({ url: '/api/ai/status', headers: OK_HEADERS });
    expect(res.statusCode).toBe(200);
    expect(res.headers['cache-control']).toBe('no-store');
    expect(AiStatusSchema.parse(res.json())).toEqual({
      available: true, reason: 'demo', provider: 'fake', label: 'AI demo (recorded examples)', example: DEMO_EXAMPLE,
    });
  });

  it('reports the none adapter, an explicit null and the test default as disabled', async () => {
    for (const ai of [new NoneAiAdapter(), null, undefined]) {
      const server = await start(ai);
      const res = await server.inject({ url: '/api/ai/status', headers: OK_HEADERS });
      expect(AiStatusSchema.parse(res.json())).toEqual({ available: false, reason: 'disabled', provider: 'none' });
    }
  });

  it('does not touch any real agent by default under vitest and refuses runs with 503', async () => {
    const server = await start();
    const res = await run(server, { feature: 'steps', selection: DEMO_EXAMPLE });
    expect(res.statusCode).toBe(503);
    expect(ApiErrorSchema.parse(res.json()).error).toBe('ai_unavailable');
  });

  it('forces a re-probe at most once per interval and serves the cached status otherwise', async () => {
    const forces: (boolean | undefined)[] = [];
    class Spy extends FakeAiAdapter {
      override status(opts?: { force?: boolean }): Promise<AiStatus> {
        forces.push(opts?.force);
        return super.status();
      }
    }
    const server = await start(new Spy(fast), { refreshMinIntervalMs: 60_000 });
    for (let i = 0; i < 3; i++) {
      const res = await server.inject({ method: 'POST', url: '/api/ai/status/refresh', headers: OK_HEADERS });
      expect(res.statusCode).toBe(200);
      AiStatusSchema.parse(res.json());
    }
    expect(forces).toEqual([true, undefined, undefined]);
  });

  it('forces every time when the interval is zero', async () => {
    const forces: (boolean | undefined)[] = [];
    class Spy extends FakeAiAdapter {
      override status(opts?: { force?: boolean }): Promise<AiStatus> {
        forces.push(opts?.force);
        return super.status();
      }
    }
    const server = await start(new Spy(fast), { refreshMinIntervalMs: 0 });
    for (let i = 0; i < 2; i++) await server.inject({ method: 'POST', url: '/api/ai/status/refresh', headers: OK_HEADERS });
    expect(forces).toEqual([true, true]);
  });
});

describe('local request guard', () => {
  const selection = DEMO_EXAMPLE;

  it('refuses a POST without the X-Snapdoc-AI header', async () => {
    const server = await start(new FakeAiAdapter(fast));
    const res = await run(server, { feature: 'steps', selection }, { host: 'localhost:5173' });
    expect(res.statusCode).toBe(403);
    expect(ApiErrorSchema.parse(res.json()).error).toBe('forbidden');
    const wrong = await run(server, { feature: 'steps', selection }, { host: 'localhost:5173', 'x-snapdoc-ai': 'yes' });
    expect(wrong.statusCode).toBe(403);
    const refresh = await server.inject({ method: 'POST', url: '/api/ai/status/refresh', headers: { host: 'localhost:5173' } });
    expect(refresh.statusCode).toBe(403);
  });

  it('refuses a foreign Host (DNS rebinding) and a wrong port, on GET too', async () => {
    const server = await start(new FakeAiAdapter(fast));
    for (const host of ['evil.example:5173', 'localhost:9999', '127.0.0.1.evil.com:5173', 'localhost.evil.com:5173', '10.0.0.5:5173']) {
      const res = await server.inject({ url: '/api/ai/status', headers: { host } });
      expect(res.statusCode, host).toBe(403);
      const post = await run(server, { feature: 'steps', selection }, { ...OK_HEADERS, host });
      expect(post.statusCode, host).toBe(403);
    }
    for (const host of ['localhost:5173', '127.0.0.1:5173', '[::1]:5173', 'LOCALHOST:5173']) {
      const res = await server.inject({ url: '/api/ai/status', headers: { host } });
      expect(res.statusCode, host).toBe(200);
    }
  });

  it('refuses a foreign, https, wrong-port or opaque Origin on POST and accepts the same origin', async () => {
    const server = await start(new FakeAiAdapter(fast));
    for (const origin of ['https://evil.example', 'http://localhost:3000', 'https://localhost:5173', 'null', 'http://evil.example:5173']) {
      const res = await run(server, { feature: 'steps', selection }, { ...OK_HEADERS, origin });
      expect(res.statusCode, origin).toBe(403);
    }
    const same = await run(server, { feature: 'steps', selection }, { ...OK_HEADERS, origin: 'http://localhost:5173' });
    expect(same.statusCode).toBe(200);
    const none = await run(server, { feature: 'steps', selection }, OK_HEADERS);
    expect(none.statusCode).toBe(200);
  });

  it('refuses a non-loopback peer', async () => {
    const server = await start(new FakeAiAdapter(fast));
    const res = await server.inject({ url: '/api/ai/status', headers: OK_HEADERS, remoteAddress: '192.168.1.20' });
    expect(res.statusCode).toBe(403);
  });

  it('sends no CORS headers anywhere and does not answer preflights', async () => {
    const server = await start(new FakeAiAdapter(fast));
    const forbidden = await run(server, { feature: 'steps', selection }, { host: 'localhost:5173' });
    const ok = await server.inject({ url: '/api/ai/status', headers: { ...OK_HEADERS, origin: 'https://evil.example' } });
    const preflight = await server.inject({
      method: 'OPTIONS', url: '/api/ai/run',
      headers: { ...OK_HEADERS, origin: 'https://evil.example', 'access-control-request-method': 'POST' },
    });
    for (const res of [forbidden, ok, preflight]) {
      expect(Object.keys(res.headers).filter((h) => h.startsWith('access-control-'))).toEqual([]);
    }
    expect(preflight.statusCode).not.toBe(200);
  });

  it('accepts the actual server port and the Vite port in the pure check, and nothing else', () => {
    const base = { method: 'POST', remoteAddress: '127.0.0.1', localPort: 3000 };
    const headers = (host: string, extra: Record<string, string> = {}) => ({ host, 'x-snapdoc-ai': '1', ...extra });
    expect(aiGuardFailure({ ...base, headers: headers('localhost:3000') })).toBeUndefined();
    expect(aiGuardFailure({ ...base, headers: headers('127.0.0.1:3000', { origin: 'http://127.0.0.1:3000' }) })).toBeUndefined();
    expect(aiGuardFailure({ ...base, headers: headers('[::1]:3000', { origin: 'http://[::1]:3000' }) })).toBeUndefined();
    expect(aiGuardFailure({ ...base, headers: headers('localhost:5173', { origin: 'http://localhost:5173' }) })).toBeUndefined();
    expect(aiGuardFailure({ ...base, headers: headers('localhost:3001') })).toBeDefined();
    expect(aiGuardFailure({ ...base, headers: headers('localhost') })).toBeDefined(); // port 80, server is on 3000
    expect(aiGuardFailure({ ...base, localPort: 80, headers: headers('localhost') })).toBeUndefined();
    expect(aiGuardFailure({ ...base, headers: { 'x-snapdoc-ai': '1' } })).toBeDefined(); // no Host
    expect(aiGuardFailure({ ...base, headers: headers('localhost:3000', { origin: 'null' }) })).toBeDefined();
    expect(aiGuardFailure({ ...base, headers: headers('localhost:3000', { origin: 'http://localhost:5173' }) })).toBeDefined();
    expect(aiGuardFailure({ ...base, method: 'GET', headers: { host: 'localhost:3000' } })).toBeUndefined();
    expect(aiGuardFailure({ ...base, method: 'GET', headers: { host: 'localhost:3000', origin: 'https://evil.example' } })).toBeUndefined();
    expect(aiGuardFailure({ ...base, remoteAddress: undefined, headers: headers('localhost:3000') })).toBeDefined();
  });

  it('recognises loopback peers only', () => {
    for (const ok of ['127.0.0.1', '127.8.9.10', '::1', '::ffff:127.0.0.1']) expect(isLoopback(ok), ok).toBe(true);
    for (const bad of ['10.0.0.1', '192.168.0.1', '::ffff:10.0.0.1', '::2', '0.0.0.0', '128.0.0.1', '127.0.0.1.evil', '', undefined]) {
      expect(isLoopback(bad), String(bad)).toBe(false);
    }
  });
});

describe('POST /api/ai/run before the stream starts', () => {
  it('answers 400 invalid_body for a malformed body', async () => {
    const server = await start(new FakeAiAdapter(fast));
    const bad: unknown[] = [
      {}, { feature: 'steps' }, { feature: 'steps', selection: '' }, { feature: 'explain', selection: 'x' },
      { feature: 'steps', selection: 5 }, { feature: 'steps', selection: 'x', model: 'opus' },
    ];
    for (const payload of bad) {
      const res = await run(server, payload);
      expect(res.statusCode, JSON.stringify(payload)).toBe(400);
      expect(ApiErrorSchema.parse(res.json()).error).toBe('invalid_body');
    }
  });

  it('answers 415 for an unsupported media type and 400 for text that is not the JSON body', async () => {
    const server = await start(new FakeAiAdapter(fast));
    const xml = await server.inject({
      method: 'POST', url: '/api/ai/run', headers: { ...OK_HEADERS, 'content-type': 'application/xml' }, payload: '<a/>',
    });
    expect(xml.statusCode).toBe(415);
    const text = await server.inject({
      method: 'POST', url: '/api/ai/run', headers: { ...OK_HEADERS, 'content-type': 'text/plain' }, payload: 'hello',
    });
    expect(text.statusCode).toBe(400);
  });

  it('answers 413 payload_too_large over the per-feature cap, and for a body over 96 KiB', async () => {
    const adapter = new FakeAiAdapter(fast);
    const server = await start(adapter);
    const caps: [AiTransformFeature, number][] = [['steps', 4_000], ['rewrite', 12_000], ['shorten', 12_000], ['fix_grammar', 12_000]];
    for (const [feature, cap] of caps) {
      const over = await run(server, { feature, selection: 'a'.repeat(cap + 1) });
      expect(over.statusCode, feature).toBe(413);
      expect(ApiErrorSchema.parse(over.json()).error).toBe('payload_too_large');
    }
    const atCap = await run(server, { feature: 'steps', selection: 'a'.repeat(4_000) });
    expect(atCap.statusCode).toBe(200); // the cap itself is allowed (the fake then says it does not know the text)
    const huge = await run(server, { feature: 'rewrite', selection: 'a'.repeat(97 * 1024) });
    expect(huge.statusCode).toBe(413);
    expect(ApiErrorSchema.parse(huge.json()).error).toBe('payload_too_large');
  });

  it('answers 503 ai_unavailable when the provider is not available', async () => {
    const server = await start(new FakeAiAdapter({ ...fast, status: { available: false, reason: 'not_installed' } }));
    const res = await run(server, { feature: 'steps', selection: DEMO_EXAMPLE });
    expect(res.statusCode).toBe(503);
    expect(ApiErrorSchema.parse(res.json()).error).toBe('ai_unavailable');
  });

  it('answers 429 busy when the running slots and the queue are full, and never starts that run', async () => {
    const adapter = new FakeAiAdapter({ ...fast, respond: () => ({ hang: true }) });
    const server = await start(adapter, { running: 1, queued: 0 });
    const first = run(server, { feature: 'steps', selection: DEMO_EXAMPLE });
    await until(() => adapter.active === 1);
    const second = await run(server, { feature: 'rewrite', selection: 'Anything.' });
    expect(second.statusCode).toBe(429);
    expect(ApiErrorSchema.parse(second.json()).error).toBe('busy');
    expect(adapter.requests).toHaveLength(1);
    await server.close(); // preClose aborts the hanging run
    app = undefined;
    const res = await first;
    expect(res.statusCode).toBe(200);
    expect(frames(res).map((e) => e.type)).toEqual(['meta']);
  });
});

describe('POST /api/ai/run stream', () => {
  it('streams both writing request shapes and separates structural and serialized size errors', async () => {
    const server = await start(new FakeAiAdapter(fast));
    const write = {
      feature: 'write', mode: 'blocks', instruction: 'Draft a sign-in check',
      context: { title: '', heading: '', prefix: '', suffix: '', before: '', after: '' },
    };
    const summary = { feature: 'summarize', instruction: '', context: { title: '', outline: [], prose: 'Open Settings. Select Sign in.' } };
    for (const [body, text] of [[write, '## Verify access\n\n1. Open Settings.\n2. Select Sign in.'],
      [summary, 'Open Settings and select Sign in.']] as const) {
      const badHeader = await run(server, body, { host: 'localhost:5173' });
      expect(badHeader.statusCode).toBe(403);
      const result = await run(server, body);
      expect(result.statusCode).toBe(200);
      const events = frames(result);
      expect(events[0]?.type).toBe('meta');
      expect(events.slice(1, -1).every((event) => event.type === 'delta')).toBe(true);
      expect(events.at(-1)).toMatchObject({ type: 'result', text });
    }
    expect((await run(server, { ...write, context: { ...write.context, image: 'secret.png' } })).statusCode).toBe(400);
    expect((await run(server, { ...summary, context: { ...summary.context, prose: '密'.repeat(4000) } })).statusCode).toBe(413);
  });
  it('streams meta, deltas and one result in SSE framing', async () => {
    const adapter = new FakeAiAdapter(fast);
    const server = await start(adapter, { model: 'test-model' });
    const res = await run(server, { feature: 'steps', selection: DEMO_EXAMPLE });
    expect(res.statusCode).toBe(200);
    expect(res.headers['content-type']).toBe('text/event-stream; charset=utf-8');
    expect(res.headers['cache-control']).toBe('no-store, no-transform');
    expect(res.body.endsWith('\n\n')).toBe(true);
    expect(res.body.split('\n\n').filter(Boolean).every((f) => f.startsWith('data: ') && !f.includes('\ndata: '))).toBe(true);

    const events = frames(res);
    const [meta, ...rest] = events;
    expect(meta).toMatchObject({ type: 'meta', provider: 'fake', model: 'test-model' });
    expect(meta?.type === 'meta' && meta.runId).toMatch(/^[0-9a-f-]{36}$/);
    const result = rest.at(-1);
    const deltas = rest.slice(0, -1);
    expect(deltas.length).toBeGreaterThanOrEqual(2);
    expect(deltas.every((e) => e.type === 'delta')).toBe(true);
    expect(result).toMatchObject({ type: 'result', text: DEMO_ANSWERS.steps, model: 'fake' });
    expect(deltas.map((e) => (e.type === 'delta' ? e.text : '')).join('')).toBe(DEMO_ANSWERS.steps);
    expect(events.filter((e) => e.type === 'meta' || e.type === 'result' || e.type === 'error')).toHaveLength(2);

    expect(adapter.requests).toHaveLength(1);
    const sent = adapter.requests[0];
    expect(sent?.model).toBe('test-model');
    expect(sent?.system).not.toContain('single sign-on'); // the selection is never in the system instruction
    expect(sent?.user).toContain('single sign-on');
    expect(sent?.runId).toBe(meta?.type === 'meta' ? meta.runId : '');
  });

  it('serves every feature from the recorded demo answers', async () => {
    const server = await start(new FakeAiAdapter(fast));
    for (const feature of ['rewrite', 'shorten', 'fix_grammar', 'steps'] as const) {
      const events = frames(await run(server, { feature, selection: DEMO_EXAMPLE }));
      expect(events.at(-1), feature).toMatchObject({ type: 'result', text: DEMO_ANSWERS[feature] });
    }
  });

  it('streams an error frame (not an HTTP error) for an unmatched demo selection', async () => {
    const server = await start(new FakeAiAdapter(fast));
    const res = await run(server, { feature: 'rewrite', selection: 'Some other paragraph entirely.' });
    expect(res.statusCode).toBe(200);
    expect(frames(res).map((e) => e.type === 'error' ? e.code : e.type)).toEqual(['meta', 'demo_unmatched']);
  });

  it('turns an adapter AiError into a terminal error frame with its code', async () => {
    for (const code of ['rate_limited', 'timeout', 'not_logged_in', 'isolation_failed'] as const) {
      const server = await start(new FakeAiAdapter({ ...fast, respond: () => ({ error: code }) }));
      const events = frames(await run(server, { feature: 'rewrite', selection: 'Text.' }));
      expect(events).toHaveLength(2);
      expect(events[1]).toEqual({ type: 'error', code });
    }
  });

  it('turns any other adapter exception into agent_failed without leaking its message', async () => {
    const server = await start(new FakeAiAdapter({
      ...fast,
      respond: () => { throw new Error('boom: the secret selection text'); },
    }), { running: 1, queued: 0 });
    const res = await run(server, { feature: 'rewrite', selection: 'the secret selection text' });
    expect(frames(res).at(-1)).toEqual({ type: 'error', code: 'agent_failed' });
    expect(res.body).not.toContain('boom');
    // The only slot was given back: the next run is admitted rather than answered 429.
    const again = await run(server, { feature: 'rewrite', selection: 'the secret selection text' });
    expect(again.statusCode).toBe(200);
  });

  it('replaces unusable output with a bad_output error and never forwards it as a result', async () => {
    const cases: [AiTransformFeature, string][] = [
      ['steps', '1. Open Settings.\n2. Save.'],
      ['steps', 'Only one line.'],
      ['rewrite', 'Line one.\nLine two.'],
      ['rewrite', '```\ncode\n```'],
      ['shorten', '   '],
      ['fix_grammar', 'bad \u0007 bell'],
    ];
    for (const [feature, text] of cases) {
      const server = await start(new FakeAiAdapter(reply(text)));
      const events = frames(await run(server, { feature, selection: 'Some text to change.' }));
      // The deltas were streamed before the final check ran; the result never is.
      expect(events.at(-1), `${feature}: ${text}`).toEqual({ type: 'error', code: 'bad_output' });
      expect(events.some((e) => e.type === 'result')).toBe(false);
    }
  });

  it('passes the no-change token through as a result', async () => {
    for (const feature of ['rewrite', 'steps'] as const) {
      const server = await start(new FakeAiAdapter(reply(`\n${AI_NO_CHANGE}\n`)));
      const events = frames(await run(server, { feature, selection: 'Already fine.' }));
      expect(events.at(-1)).toMatchObject({ type: 'result', text: AI_NO_CHANGE });
    }
  });

  it('trims the final text and keeps it authoritative over the streamed deltas', async () => {
    const server = await start(new FakeAiAdapter(reply('  Clean answer.  \n')));
    const events = frames(await run(server, { feature: 'rewrite', selection: 'x' }));
    expect(events.at(-1)).toMatchObject({ type: 'result', text: 'Clean answer.' });
  });

  it('times out a silent adapter with a terminal timeout error and frees the slot', async () => {
    const adapter = new FakeAiAdapter({ ...fast, respond: () => ({ hang: true }) });
    const server = await start(adapter, { running: 1, queued: 0, timeouts: { firstByteMs: 40, idleMs: 40, totalMs: 200 } });
    const res = await run(server, { feature: 'rewrite', selection: 'Text.' });
    expect(frames(res).map((e) => e.type === 'error' ? e.code : e.type)).toEqual(['meta', 'timeout']);
    const again = await run(server, { feature: 'rewrite', selection: 'Text.' });
    expect(again.statusCode).toBe(200); // not 429: the slot was released
  });
});

class FakeRes extends EventEmitter {
  destroyed = false;
  writableEnded = false;
  readonly chunks: string[] = [];
  constructor(private readonly full = false) { super(); }
  write(chunk: string): boolean {
    this.chunks.push(chunk);
    return !this.full;
  }
  end(): void {
    this.writableEnded = true;
    this.emit('finish');
  }
}

const asRes = (res: FakeRes): ServerResponse => res as unknown as ServerResponse;
const pause = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));

describe('pipeEvents', () => {
  const meta: AiEvent = { type: 'meta', runId: 'r', provider: 'fake' };
  const delta = (text: string): AiEvent => ({ type: 'delta', text });
  const result: AiEvent = { type: 'result', text: 'Done.', durationMs: 1 };
  const live = (): AbortSignal => new AbortController().signal;

  it('writes data frames and ends the response', async () => {
    const res = new FakeRes();
    await pipeEvents(asRes(res), (async function* () { yield meta; yield delta('a'); yield result; })(), live(), live());
    expect(res.chunks).toEqual([
      `data: ${JSON.stringify(meta)}\n\n`, `data: ${JSON.stringify(delta('a'))}\n\n`, `data: ${JSON.stringify(result)}\n\n`,
    ]);
    expect(res.writableEnded).toBe(true);
  });

  it('ends the response at the terminal event, before the producer finishes its own teardown', async () => {
    const res = new FakeRes();
    let endedWhenCleanupStarted: boolean | undefined;
    let cleanedUp = false;
    const events = (async function* () {
      try {
        yield meta;
        yield result;
      } finally {
        endedWhenCleanupStarted = res.writableEnded;
        await pause(80);
        cleanedUp = true;
      }
    })();
    await pipeEvents(asRes(res), events, live(), live());
    expect(endedWhenCleanupStarted).toBe(true);
    expect(cleanedUp).toBe(true); // pipeEvents still waited for the teardown, after ending the response
  });

  it('does not pull the next event until the socket drains', async () => {
    const res = new FakeRes(true);
    let pulled = 0;
    const events = (async function* () {
      for (const e of [meta, delta('a'), delta('b'), result]) { pulled += 1; yield e; }
    })();
    const piping = pipeEvents(asRes(res), events, live(), live());
    await pause(30);
    expect(pulled).toBe(1);
    expect(res.chunks).toHaveLength(1);
    res.emit('drain');
    await pause(30);
    expect(pulled).toBe(2);
    for (let i = 0; i < 4; i++) { await pause(10); res.emit('drain'); }
    await piping;
    expect(res.chunks).toHaveLength(4);
    expect(res.writableEnded).toBe(true);
  });

  it('stops a stalled write when the run expires, closing the producer so its slot can be freed', async () => {
    const res = new FakeRes(true);
    const expired = new AbortController();
    let closed = false;
    const events = (async function* () {
      try { yield meta; yield delta('never written'); } finally { closed = true; }
    })();
    const piping = pipeEvents(asRes(res), events, live(), expired.signal);
    await pause(20);
    expect(closed).toBe(false);
    expired.abort();
    await piping;
    expect(closed).toBe(true);
    expect(res.chunks).toHaveLength(1);
    expect(res.writableEnded).toBe(true);
  });

  it('stops when the client closes during a stalled write', async () => {
    const res = new FakeRes(true);
    let closed = false;
    const events = (async function* () {
      try { yield meta; yield delta('x'); } finally { closed = true; }
    })();
    const piping = pipeEvents(asRes(res), events, live(), live());
    await pause(20);
    res.destroyed = true;
    res.emit('close');
    await piping;
    expect(closed).toBe(true);
    expect(res.writableEnded).toBe(false); // already gone: nothing to end
  });
});

async function until(check: () => boolean, ms = 3_000): Promise<void> {
  const end = Date.now() + ms;
  while (!check()) {
    if (Date.now() > end) throw new Error('condition not reached');
    await new Promise((resolve) => setTimeout(resolve, 5));
  }
}
