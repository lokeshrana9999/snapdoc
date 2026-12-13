// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { AiEvent, AiRunRequest } from '@snapdoc/contracts';
import { getAiStatus, refreshAiStatus, runAi, type AiRunOutcome } from './aiClient';

const REQ: AiRunRequest = { feature: 'steps', selection: 'Open Settings and select Security.' };

const enc = new TextEncoder();
const frame = (ev: AiEvent | Record<string, unknown>) => `data: ${JSON.stringify(ev)}\n\n`;
const META: AiEvent = { type: 'meta', runId: 'r1', provider: 'fake' };

/** A response body the test feeds by hand. */
function controlled() {
  let controller!: ReadableStreamDefaultController<Uint8Array>;
  const cancel = vi.fn();
  const stream = new ReadableStream<Uint8Array>({
    start(c) {
      controller = c;
    },
    cancel,
  });
  return {
    stream,
    cancel,
    push: (chunk: string | Uint8Array) => controller.enqueue(typeof chunk === 'string' ? enc.encode(chunk) : chunk),
    close: () => controller.close(),
  };
}

function sseResponse(body: ReadableStream<Uint8Array>): Response {
  return new Response(body, { status: 200, headers: { 'Content-Type': 'text/event-stream; charset=utf-8' } });
}

function stubFetch(impl: (url: string, init?: RequestInit) => Promise<Response>) {
  const fn = vi.fn(impl);
  vi.stubGlobal('fetch', fn);
  return fn;
}

/** Feed `chunks` then close, run, return the outcome and every event the callback saw. */
async function runWith(chunks: (string | Uint8Array)[], opts: { close?: boolean } = {}) {
  const c = controlled();
  stubFetch(async () => sseResponse(c.stream));
  const events: AiEvent[] = [];
  for (const chunk of chunks) c.push(chunk);
  if (opts.close ?? true) c.close();
  const outcome = await runAi(REQ, { signal: new AbortController().signal, onEvent: (e) => events.push(e) });
  return { outcome, events, cancel: c.cancel };
}

beforeEach(() => vi.unstubAllGlobals());
afterEach(() => vi.unstubAllGlobals());

describe('runAi request', () => {
  it.each([
    { feature: 'write', mode: 'inline', instruction: 'Name the button',
      context: { title: '', heading: '', prefix: 'Choose ', suffix: '', before: '', after: '' } },
    { feature: 'summarize', instruction: '', context: { title: '', outline: [], prose: 'Open Settings.' } },
  ] satisfies AiRunRequest[])('posts the writing request as supplied ($feature)', async (request) => {
    const fetchFn = stubFetch(async () => new Response(frame(META) + frame({ type: 'result', text: 'Sign in', durationMs: 1 })));
    await expect(runAi(request, { signal: new AbortController().signal })).resolves.toMatchObject({ type: 'result', text: 'Sign in' });
    expect(JSON.parse(fetchFn.mock.calls[0]![1]?.body as string)).toEqual(request);
  });
  it('POSTs the exact URL, headers and body, with the caller signal', async () => {
    const c = controlled();
    const fetchFn = stubFetch(async () => sseResponse(c.stream));
    c.push(frame(META) + frame({ type: 'result', text: 'x', durationMs: 1 }));
    const ac = new AbortController();
    await runAi(REQ, { signal: ac.signal });
    expect(fetchFn).toHaveBeenCalledTimes(1);
    const [url, init] = fetchFn.mock.calls[0]!;
    expect(url).toBe('/api/ai/run');
    expect(init).toEqual({
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-snapdoc-ai': '1' },
      body: JSON.stringify(REQ),
      signal: ac.signal,
    });
    expect(init?.signal).toBe(ac.signal);
  });
});

describe('runAi stream', () => {
  it('lets HTTP finish after a terminal frame without canceling the response', async () => {
    const c = controlled();
    stubFetch(async () => sseResponse(c.stream));
    c.push(frame(META) + frame({ type: 'result', text: 'Done', durationMs: 1 }));
    const result = runAi(REQ, { signal: new AbortController().signal, onEvent(event) {
      if (event.type === 'result') queueMicrotask(c.close);
    } });
    expect(await result).toMatchObject({ type: 'result' });
    expect(c.cancel).not.toHaveBeenCalled();
  });

  it.each([
    frame({ type: 'delta', text: 'x'.repeat(101) }),
    frame({ type: 'result', text: 'ok'.padEnd(401), durationMs: 2 }),
    frame({ type: 'delta', text: '\ud800' }),
    'data: ' + 'x'.repeat(150_000),
  ])('rejects malformed or oversized inline input before publication (%#)', async (tail) => {
    const c = controlled();
    stubFetch(async () => sseResponse(c.stream));
    const delta = { type: 'delta', text: 'x'.repeat(300) };
    c.push(frame(META) + frame(delta) + tail);
    c.close();
    const events: AiEvent[] = [];
    const result = await runAi({
      feature: 'write', mode: 'inline', instruction: 'Fill',
      context: { title: '', heading: '', prefix: 'Choose ', suffix: '', before: '', after: '' },
    }, { signal: new AbortController().signal, onEvent: e => events.push(e) });
    expect(result).toEqual({ type: 'error', code: 'bad_output' });
    expect(events).toEqual([META, delta]);
  });

  it('delivers meta, delta, result in order and resolves with the result', async () => {
    const deltas: AiEvent[] = [
      { type: 'delta', text: '1. Open Settings' },
      { type: 'delta', text: ' and select Security.' },
    ];
    const result: AiEvent = { type: 'result', text: '1. Open Settings and select Security.', durationMs: 842, model: 'sonnet' };
    const { outcome, events, cancel } = await runWith([frame(META), frame(deltas[0]!), frame(deltas[1]!), frame(result)], {
      close: false, // the server keeps the connection open: the client must let go itself
    });
    expect(events).toEqual([META, ...deltas, result]);
    expect(outcome).toEqual({ type: 'result', text: result.text, durationMs: 842, model: 'sonnet' });
    expect(cancel).toHaveBeenCalled(); // the reader is released after the terminal event
  });

  it('omits model from the outcome when the result has none', async () => {
    const { outcome } = await runWith([frame(META), frame({ type: 'result', text: 'ok', durationMs: 5 })]);
    expect(outcome).toEqual({ type: 'result', text: 'ok', durationMs: 5 });
    expect('model' in outcome).toBe(false);
  });

  it('handles several frames in one chunk and stops at the first terminal event', async () => {
    const all =
      frame(META) +
      frame({ type: 'delta', text: 'a' }) +
      frame({ type: 'result', text: 'final', durationMs: 3 }) +
      frame({ type: 'delta', text: 'ignored' });
    const { outcome, events } = await runWith([all]);
    expect(outcome).toMatchObject({ type: 'result', text: 'final' });
    expect(events.map((e) => e.type)).toEqual(['meta', 'delta', 'result']);
  });

  it('reassembles frames split at every byte boundary, including inside multibyte characters', async () => {
    const text = 'café 日本語 \u{1f642} done';
    const bytes = enc.encode(frame(META) + frame({ type: 'delta', text }) + frame({ type: 'result', text, durationMs: 9 }));
    const { outcome, events } = await runWith(Array.from(bytes, (b) => Uint8Array.of(b)));
    expect(outcome).toEqual({ type: 'result', text, durationMs: 9 });
    expect(events).toHaveLength(3);
    expect(events[1]).toEqual({ type: 'delta', text });
  });

  it('reassembles frames split at an arbitrary chunk size', async () => {
    const text = 'zé\u{1f642}日';
    const bytes = enc.encode(frame(META) + frame({ type: 'result', text, durationMs: 1 }));
    for (const size of [2, 3, 5, 7, 11]) {
      const chunks: Uint8Array[] = [];
      for (let i = 0; i < bytes.length; i += size) chunks.push(bytes.slice(i, i + size));
      const { outcome } = await runWith(chunks);
      expect(outcome).toEqual({ type: 'result', text, durationMs: 1 });
    }
  });

  it('accepts CRLF framing and ignores comment and heartbeat frames', async () => {
    const crlf = `: keep-alive\n\ndata: ${JSON.stringify(META)}\r\n\r\ndata: ${JSON.stringify({ type: 'result', text: 'r', durationMs: 1 })}\r\n\r\n`;
    const { outcome, events } = await runWith([crlf]);
    expect(outcome).toMatchObject({ type: 'result', text: 'r' });
    expect(events).toHaveLength(2);
  });

  it('EOF before a terminal event is interrupted', async () => {
    const { outcome, events } = await runWith([frame(META), frame({ type: 'delta', text: 'half' })]);
    expect(outcome).toEqual({ type: 'error', code: 'interrupted' });
    expect(events.map((e) => e.type)).toEqual(['meta', 'delta']);
  });

  it('a trailing incomplete frame is not treated as a result', async () => {
    const partial = frame({ type: 'result', text: 'cut', durationMs: 1 }).slice(0, -2);
    const { outcome } = await runWith([frame(META), partial]);
    expect(outcome).toEqual({ type: 'error', code: 'interrupted' });
  });

  it('an empty 200 body is interrupted', async () => {
    const { outcome } = await runWith([]);
    expect(outcome).toEqual({ type: 'error', code: 'interrupted' });
  });

  it('a terminal error event becomes an error outcome', async () => {
    const { outcome, events } = await runWith([frame(META), frame({ type: 'error', code: 'timeout' })]);
    expect(outcome).toEqual({ type: 'error', code: 'timeout' });
    expect(events.at(-1)).toEqual({ type: 'error', code: 'timeout' });
  });

  it.each([
    ['invalid JSON', 'data: {not json\n\n'],
    ['an unknown event type', frame({ type: 'nope' })],
    ['an unknown error code', frame({ type: 'error', code: 'exploded' })],
    ['a delta without text', frame({ type: 'delta' })],
  ])('%s is bad_output and releases the reader', async (_name, bad) => {
    const { outcome, events, cancel } = await runWith([frame(META), bad, frame({ type: 'result', text: 'late', durationMs: 1 })]);
    expect(outcome).toEqual({ type: 'error', code: 'bad_output' });
    expect(events.map((e) => e.type)).toEqual(['meta']);
    expect(cancel).toHaveBeenCalled();
  });

  it('a throwing onEvent does not lose the outcome', async () => {
    const c = controlled();
    stubFetch(async () => sseResponse(c.stream));
    c.push(frame(META) + frame({ type: 'result', text: 'kept', durationMs: 1 }));
    const outcome = await runAi(REQ, {
      signal: new AbortController().signal,
      onEvent: () => {
        throw new Error('listener bug');
      },
    });
    expect(outcome).toMatchObject({ type: 'result', text: 'kept' });
  });

  it('a body that errors mid-stream is interrupted', async () => {
    const stream = new ReadableStream<Uint8Array>({
      start(c) {
        c.enqueue(enc.encode(frame(META)));
        c.error(new TypeError('network error'));
      },
    });
    stubFetch(async () => sseResponse(stream));
    const outcome = await runAi(REQ, { signal: new AbortController().signal });
    expect(outcome).toEqual({ type: 'error', code: 'interrupted' });
  });
});

describe('runAi failures before the stream', () => {
  it.each([
    [429, 'busy', 'busy', 'AI is busy.'],
    [503, 'ai_unavailable', 'unavailable', 'No AI provider.'],
    [403, 'forbidden', 'forbidden', 'Not from this origin.'],
    [400, 'invalid_body', 'invalid', 'Bad selection.'],
    [413, 'payload_too_large', 'too_large', 'Too long.'],
    [500, 'internal', 'http_error', 'Boom.'],
    [404, 'not_found', 'http_error', 'Nope.'],
  ] as const)('%i maps to %s with the server message', async (status, error, code, message) => {
    stubFetch(async () => Response.json({ error, message }, { status }));
    const outcome = await runAi(REQ, { signal: new AbortController().signal });
    expect(outcome).toEqual({ type: 'error', code, message });
  });

  it('keeps the mapping when the error body is not the API error shape', async () => {
    stubFetch(async () => new Response('<html>bad gateway</html>', { status: 503 }));
    const outcome: AiRunOutcome = await runAi(REQ, { signal: new AbortController().signal });
    expect(outcome).toEqual({ type: 'error', code: 'unavailable' });
  });

  it('a network failure before an SSE response is offline and never throws', async () => {
    stubFetch(async () => {
      throw new TypeError('Failed to fetch');
    });
    await expect(runAi(REQ, { signal: new AbortController().signal })).resolves.toEqual({ type: 'error', code: 'offline' });
  });
});

describe('runAi cancellation', () => {
  it('abort mid-stream resolves canceled and stops the reader', async () => {
    const c = controlled();
    stubFetch(async () => sseResponse(c.stream));
    const ac = new AbortController();
    const events: AiEvent[] = [];
    let outcome: AiRunOutcome | undefined;
    const gotMeta = new Promise<void>((resolve) => {
      void runAi(REQ, {
        signal: ac.signal,
        onEvent: (e) => {
          events.push(e);
          resolve();
        },
      }).then((o) => (outcome = o));
    });
    c.push(frame(META));
    await gotMeta;
    ac.abort();
    await vi.waitFor(() => expect(outcome).toBeDefined());
    expect(outcome).toEqual({ type: 'error', code: 'canceled' });
    expect(c.cancel).toHaveBeenCalled();
    // Frames arriving after the abort are not delivered.
    expect(events.map((e) => e.type)).toEqual(['meta']);
  });

  it('abort before the call resolves canceled without fetching', async () => {
    const fetchFn = stubFetch(async () => new Response(''));
    const ac = new AbortController();
    ac.abort();
    await expect(runAi(REQ, { signal: ac.signal })).resolves.toEqual({ type: 'error', code: 'canceled' });
    expect(fetchFn).not.toHaveBeenCalled();
  });

  it('abort while the request is pending aborts fetch and resolves canceled', async () => {
    let seen: AbortSignal | undefined;
    stubFetch(
      (_url, init) =>
        new Promise<Response>((_resolve, reject) => {
          seen = init?.signal ?? undefined;
          seen?.addEventListener('abort', () => reject(new DOMException('aborted', 'AbortError')));
        }),
    );
    const ac = new AbortController();
    const p = runAi(REQ, { signal: ac.signal });
    ac.abort();
    await expect(p).resolves.toEqual({ type: 'error', code: 'canceled' });
    expect(seen?.aborted).toBe(true);
  });

  it('abort after the response arrives but before reading resolves canceled', async () => {
    const c = controlled();
    const ac = new AbortController();
    stubFetch(async () => {
      ac.abort();
      return sseResponse(c.stream);
    });
    await expect(runAi(REQ, { signal: ac.signal })).resolves.toEqual({ type: 'error', code: 'canceled' });
    expect(c.cancel).toHaveBeenCalled();
  });

  it('abort while the pre-stream error body is being read resolves canceled, not the HTTP code', async () => {
    const fetchFn = stubFetch(async (_url, init) => {
      const body = new ReadableStream<Uint8Array>({
        start(c) {
          init?.signal?.addEventListener('abort', () => c.error(new DOMException('aborted', 'AbortError')));
        },
      });
      return new Response(body, { status: 429, headers: { 'Content-Type': 'application/json' } });
    });
    const ac = new AbortController();
    const p = runAi(REQ, { signal: ac.signal });
    await vi.waitFor(() => expect(fetchFn).toHaveBeenCalled());
    await new Promise((r) => setTimeout(r, 0)); // runAi is now awaiting res.json()
    ac.abort();
    await expect(p).resolves.toEqual({ type: 'error', code: 'canceled' });
  });

  it('abort after the run finished does nothing', async () => {
    const c = controlled();
    stubFetch(async () => sseResponse(c.stream));
    c.push(frame(META) + frame({ type: 'result', text: 'done', durationMs: 1 }));
    const ac = new AbortController();
    const outcome = await runAi(REQ, { signal: ac.signal });
    ac.abort();
    expect(outcome).toMatchObject({ type: 'result', text: 'done' });
  });
});

describe('status calls', () => {
  const STATUS = { available: true, reason: 'ready', provider: 'claude-cli', version: '2.1.336' };

  it('getAiStatus GETs the status and validates it', async () => {
    const fetchFn = stubFetch(async () => Response.json(STATUS));
    await expect(getAiStatus()).resolves.toEqual(STATUS);
    expect(fetchFn.mock.calls[0]![0]).toBe('/api/ai/status');
  });

  it('refreshAiStatus POSTs with the AI header', async () => {
    const fetchFn = stubFetch(async () => Response.json({ ...STATUS, reason: 'demo', provider: 'fake' }));
    await expect(refreshAiStatus()).resolves.toMatchObject({ reason: 'demo' });
    const [url, init] = fetchFn.mock.calls[0]!;
    expect(url).toBe('/api/ai/status/refresh');
    expect(init).toMatchObject({ method: 'POST', headers: { 'x-snapdoc-ai': '1' } });
  });

  it.each([
    ['getAiStatus', () => getAiStatus()],
    ['refreshAiStatus', () => refreshAiStatus()],
  ] as const)('%s gives up on a hung request after 20 s', async (_name, call) => {
    const timeout = new AbortController();
    const spy = vi.spyOn(AbortSignal, 'timeout').mockReturnValue(timeout.signal);
    let seen: AbortSignal | undefined;
    stubFetch(
      (_url, init) =>
        new Promise<Response>((_resolve, reject) => {
          seen = init?.signal ?? undefined;
          seen?.addEventListener('abort', () => reject(new DOMException('timed out', 'TimeoutError')));
        }),
    );
    const p = call();
    const settled = expect(p).rejects.toThrow();
    timeout.abort(); // what AbortSignal.timeout does when the 20 s elapse
    await settled;
    expect(spy).toHaveBeenCalledWith(20_000);
    expect(seen).toBe(timeout.signal);
    spy.mockRestore();
  });

  it('rejects on a non-2xx response and on a body that is not a status', async () => {
    stubFetch(async () => Response.json({ error: 'forbidden', message: 'no' }, { status: 403 }));
    await expect(refreshAiStatus()).rejects.toMatchObject({ status: 403, code: 'forbidden' });
    stubFetch(async () => Response.json({ hello: 'world' }));
    await expect(getAiStatus()).rejects.toThrow();
  });
});
