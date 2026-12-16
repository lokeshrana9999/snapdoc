import { describe, expect, it } from 'vitest';
import {
  AI_MAX_OUTPUT_CHARS, type AiEvent, type AiRunRequest, type AiSelectionRequest, type AiStatus,
} from '@snapdoc/contracts';
import { cryptoIds, systemClock } from '../src/adapters/system.js';
import { AiError, type AiChunk, type AiPort, type AiRequest } from '../src/ports.js';
import { AiStatusService, runAi, type AiRun, type AiRunDeps, type AiRunLog } from '../src/services/ai.js';
import { AiLimiter } from '../src/services/ai-limiter.js';
import { PROMPT_VERSION } from '../src/services/ai-prompts.js';

const READY: AiStatus = { available: true, reason: 'ready', provider: 'claude-cli' };

type Script = (req: AiRequest, signal: AbortSignal) => AsyncGenerator<AiChunk, void, undefined>;

class ScriptedPort implements AiPort {
  readonly provider = 'claude-cli';
  readonly requests: AiRequest[] = [];
  /** Set when the script's generator finished (its finally ran). */
  closed = 0;
  constructor(private readonly script: Script, private readonly available = true) {}
  status(_opts?: { force?: boolean }): Promise<AiStatus> {
    return Promise.resolve(this.available ? READY : { available: false, reason: 'not_installed', provider: 'claude-cli' });
  }
  stream(req: AiRequest, signal: AbortSignal): AsyncIterable<AiChunk> {
    this.requests.push(req);
    const gen = this.script(req, signal);
    const port = this;
    return {
      [Symbol.asyncIterator]: async function* () {
        try {
          yield* gen;
        } finally {
          port.closed += 1;
        }
      },
    };
  }
  dispose(): Promise<void> {
    return Promise.resolve();
  }
}

const ok = (text: string): Script => async function* () {
  yield { type: 'text', delta: text.slice(0, 3) };
  yield { type: 'text', delta: text.slice(3) };
  yield { type: 'result', text, durationMs: 7, model: 'm-from-port' };
};

const waitAbort = (signal: AbortSignal): Promise<never> => new Promise<never>((_, reject) => {
  if (signal.aborted) reject(new AiError('canceled'));
  else signal.addEventListener('abort', () => reject(new AiError('canceled')), { once: true });
});

const sleep = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));

async function until(check: () => boolean, ms = 2_000): Promise<void> {
  const end = Date.now() + ms;
  while (!check()) {
    if (Date.now() > end) throw new Error('condition not reached');
    await sleep(5);
  }
}

function rig(script: Script, extra: Partial<AiRunDeps> & { limiter?: AiLimiter; available?: boolean } = {}) {
  const logs: AiRunLog[] = [];
  const port = new ScriptedPort(script, extra.available ?? true);
  const limiter = extra.limiter ?? new AiLimiter({ running: 1, queued: 1, maxWaitMs: 5_000 });
  const deps: AiRunDeps = {
    port, limiter, ids: cryptoIds, clock: systemClock, log: (record) => logs.push(record), ...extra,
  };
  return { port, limiter, logs, deps };
}

async function collect(run: AiRun): Promise<AiEvent[]> {
  const events: AiEvent[] = [];
  try {
    for await (const event of run.events) events.push(event);
  } finally {
    run.close();
  }
  return events;
}

const live = (): AbortSignal => new AbortController().signal;
const input = (over: Partial<AiSelectionRequest> = {}): AiRunRequest => ({ feature: 'rewrite', selection: 'Some selected text.', ...over });
const codes = (events: AiEvent[]): string[] => events.map((e) => (e.type === 'error' ? `error:${e.code}` : e.type));

describe('runAi phase 1 (before any stream)', () => {
  it('checks the serialized writing budget before availability or admission', async () => {
    const { port, limiter, logs, deps } = rig(ok('Draft'), { available: false });
    const request = { feature: 'summarize', instruction: '', context: { title: '', outline: [], prose: '密'.repeat(4000) } } as const;
    await expect(runAi(deps, { ...request, context: { ...request.context, outline: [] } }, live()))
      .rejects.toMatchObject({ code: 'payload_too_large' });
    expect(port.requests).toHaveLength(0);
    expect(limiter.stats.running).toBe(0);
    expect(logs[0]).toMatchObject({ feature: 'summarize', status: 'payload_too_large', promptVersion: PROMPT_VERSION });
    expect(JSON.stringify(logs)).not.toContain('密');
  });
  it('rejects an over-long selection with payload_too_large, never touching the port or the limiter', async () => {
    const { port, limiter, logs, deps } = rig(ok('x y'));
    await expect(runAi(deps, input({ feature: 'steps', selection: 'a'.repeat(4_001) }), live())).rejects.toMatchObject({ code: 'payload_too_large' });
    expect(port.requests).toHaveLength(0);
    expect(limiter.stats).toEqual({ running: 0, queued: 0 });
    expect(logs).toHaveLength(1);
    expect(logs[0]).toMatchObject({ status: 'payload_too_large', feature: 'steps', inChars: 4_001, outChars: 0 });
  });

  it('rejects an unavailable provider with ai_unavailable', async () => {
    const { limiter, logs, deps } = rig(ok('x y'), { available: false });
    await expect(runAi(deps, input(), live())).rejects.toMatchObject({ code: 'ai_unavailable' });
    expect(limiter.stats.running).toBe(0);
    expect(logs.map((l) => l.status)).toEqual(['ai_unavailable']);
  });

  it('rejects with busy when the limiter is full and holds the slot until the run is closed', async () => {
    const { limiter, logs, deps } = rig(ok('abc def'), { limiter: new AiLimiter({ running: 1, queued: 0 }) });
    const first = await runAi(deps, input(), live());
    expect(limiter.stats.running).toBe(1);
    await expect(runAi(deps, input(), live())).rejects.toMatchObject({ code: 'busy' });
    first.close();
    expect(limiter.stats.running).toBe(0);
    expect(logs.map((l) => l.status)).toEqual(['busy', 'canceled']);
  });

  it('frees the queue place when the caller aborts while waiting', async () => {
    const { limiter, deps } = rig(ok('abc def'));
    const first = await runAi(deps, input(), live());
    const abort = new AbortController();
    const waiting = runAi(deps, input(), abort.signal);
    await sleep(5);
    expect(limiter.stats.queued).toBe(1);
    abort.abort();
    await expect(waiting).rejects.toMatchObject({ code: 'canceled' });
    expect(limiter.stats).toEqual({ running: 1, queued: 0 });
    first.close();
  });
});

describe('writing streams', () => {
  const request = {
    feature: 'write', mode: 'blocks', instruction: 'Private instruction',
    context: { title: '', heading: '', prefix: '', suffix: '', before: 'Private context', after: '' },
  } as const;

  it('carries a split surrogate, bounds each SSE delta and uses the authoritative final', async () => {
    const { deps, logs, port } = rig(async function* () {
      yield { type: 'text', delta: `${'a'.repeat(511)}\ud83d` };
      yield { type: 'text', delta: '\ude00b' };
      yield { type: 'result', text: 'A different result.', durationMs: 7 };
    });
    const events = await collect(await runAi(deps, request, live()));
    expect(events.slice(1, -1)).toEqual([{ type: 'delta', text: 'a'.repeat(511) }, { type: 'delta', text: '😀b' }]);
    expect(events.at(-1)).toMatchObject({ type: 'result', text: 'A different result.' });
    expect(logs[0]).toMatchObject({ inChars: port.requests[0]?.user.length, outChars: 19, status: 'ok' });
    expect(JSON.stringify(logs)).not.toMatch(/Private|different/);
    expect(port.closed).toBe(1);
  });

  it('rejects streamed overflow, malformed final Unicode, and unsafe final Markdown', async () => {
    for (const [delta, final] of [['a'.repeat(3001), 'A safe draft.'], ['a', 'Malformed \ud800'], ['a', '![new](image.png)']]) {
      const { deps, port, limiter } = rig(async function* () {
        yield { type: 'text', delta: delta! };
        yield { type: 'result', text: final!, durationMs: 1 };
      });
      const events = await collect(await runAi(deps, request, live()));
      expect(events.at(-1)).toEqual({ type: 'error', code: 'bad_output' });
      expect(events.some((event) => event.type === 'result')).toBe(false);
      expect(port.closed).toBe(1);
      expect(limiter.stats.running).toBe(0);
    }
  });

  it('shares the transform queue and honors an abort before admission', async () => {
    const { deps, port, limiter } = rig(ok('Draft.'));
    const transform = await runAi(deps, input(), live());
    const abort = new AbortController();
    const queued = runAi(deps, request, abort.signal);
    const rejected = expect(queued).rejects.toMatchObject({ code: 'canceled' });
    await until(() => limiter.stats.queued === 1);
    await expect(runAi(deps, request, live())).rejects.toMatchObject({ code: 'busy' });
    abort.abort();
    await rejected;
    expect(port.requests).toHaveLength(0);
    transform.close();
    expect(limiter.stats).toMatchObject({ running: 0, queued: 0 });
  });
});

describe('runAi events', () => {
  it('emits meta, deltas and one validated result, and passes a complete request to the port', async () => {
    const { port, limiter, deps } = rig(ok('  Clean text.  '), { model: 'sonnet', timeouts: { totalMs: 1234 } });
    const run = await runAi(deps, input({ feature: 'shorten', selection: 'Original "text"\nwith lines' }), live());
    const events = await collect(run);
    expect(codes(events)).toEqual(['meta', 'delta', 'delta', 'result']);
    expect(events[0]).toEqual({ type: 'meta', runId: run.runId, provider: 'claude-cli', model: 'sonnet' });
    expect(events.at(-1)).toEqual({ type: 'result', text: 'Clean text.', durationMs: 7, model: 'm-from-port' });
    expect(limiter.stats.running).toBe(0);

    const req = port.requests[0];
    expect(req).toMatchObject({ runId: run.runId, feature: 'shorten', model: 'sonnet' });
    expect(req?.timeouts).toEqual({ firstByteMs: 45_000, idleMs: 25_000, totalMs: 1234 });
    expect(req?.system).not.toContain('Original');
    expect(JSON.parse(req?.user.split('\n')[1] ?? '')).toEqual({ task: 'shorten', source_text: 'Original "text"\nwith lines' });
  });

  it('uses the feature default model (haiku) when none is configured', async () => {
    const { port, deps } = rig(ok('abc def'));
    await collect(await runAi(deps, input(), live()));
    expect(port.requests[0]?.model).toBe('haiku');
  });

  it('maps adapter AiError codes to a terminal error event', async () => {
    const { logs, limiter, port, deps } = rig(async function* () { throw new AiError('not_logged_in', 'internal detail'); });
    const events = await collect(await runAi(deps, input(), live()));
    expect(events).toEqual([expect.objectContaining({ type: 'meta' }), { type: 'error', code: 'not_logged_in' }]);
    expect(logs[0]?.status).toBe('not_logged_in');
    expect(limiter.stats.running).toBe(0);
    expect(port.closed).toBe(1);
  });

  it('maps any other exception to agent_failed and keeps its message out of events and logs', async () => {
    const { logs, limiter, deps } = rig(async function* () { throw new Error('leaks SECRET-SELECTION'); });
    const events = await collect(await runAi(deps, input({ selection: 'SECRET-SELECTION' }), live()));
    expect(events.at(-1)).toEqual({ type: 'error', code: 'agent_failed' });
    expect(JSON.stringify([events, logs])).not.toContain('SECRET');
    expect(limiter.stats.running).toBe(0);
  });

  it('does not emit meta or call the adapter when the signal aborted before the stream was read', async () => {
    const abort = new AbortController();
    const { port, limiter, logs, deps } = rig(ok('abc def'));
    const run = await runAi(deps, input(), abort.signal);
    abort.abort();
    expect(await collect(run)).toEqual([]);
    expect(port.requests).toHaveLength(0);
    expect(limiter.stats.running).toBe(0);
    expect(logs.map((l) => l.status)).toEqual(['canceled']);
  });

  it('still releases the slot and logs when the adapter\'s return() throws synchronously', async () => {
    const throwing: AiPort = {
      provider: 'claude-cli',
      status: () => Promise.resolve(READY),
      stream: () => ({
        [Symbol.asyncIterator]: () => ({
          next: () => Promise.resolve({ done: false, value: { type: 'result', text: 'Fine.', durationMs: 1 } as AiChunk }),
          return: () => { throw new Error('return exploded'); },
        }),
      }),
      dispose: () => Promise.resolve(),
    };
    const logs: AiRunLog[] = [];
    const limiter = new AiLimiter({ running: 1, queued: 0 });
    const deps: AiRunDeps = { port: throwing, limiter, ids: cryptoIds, clock: systemClock, log: (r) => logs.push(r) };
    const events = await collect(await runAi(deps, input(), live()));
    expect(codes(events)).toEqual(['meta', 'result']);
    expect(limiter.stats.running).toBe(0);
    expect(logs.map((l) => l.status)).toEqual(['ok']);
  });

  it('logs canceled, not ok, when the consumer leaves at the result event', async () => {
    const { logs, limiter, deps } = rig(ok('abc def'));
    const run = await runAi(deps, input(), live());
    for await (const event of run.events) {
      if (event.type === 'result') break;
    }
    expect(limiter.stats.running).toBe(0);
    expect(logs.map((l) => l.status)).toEqual(['canceled']);
  });

  it('trips the total deadline while the consumer is stalled: the adapter is aborted, run.expired fires, the slot frees on return()', async () => {
    let adapterSignal: AbortSignal | undefined;
    const { limiter, logs, deps } = rig(async function* (_req, signal) {
      adapterSignal = signal;
      yield { type: 'text', delta: 'chunk' };
      await waitAbort(signal);
    }, { timeouts: { firstByteMs: 5_000, idleMs: 5_000, totalMs: 60 } });
    const run = await runAi(deps, input(), live());
    const iterator = run.events[Symbol.asyncIterator]();
    expect((await iterator.next()).value).toMatchObject({ type: 'meta' });
    expect((await iterator.next()).value).toMatchObject({ type: 'delta' });
    // The consumer now stops pulling (a client that does not read). Nothing else happens until the deadline.
    expect(limiter.stats.running).toBe(1);
    await until(() => run.expired.aborted);
    expect(adapterSignal?.aborted).toBe(true);
    await iterator.return?.();
    expect(limiter.stats.running).toBe(0);
    expect(logs.map((l) => l.status)).toEqual(['timeout']);
  });

  it('reports interrupted when the adapter ends without a result', async () => {
    const { deps } = rig(async function* () { yield { type: 'text', delta: 'partial' }; });
    expect(codes(await collect(await runAi(deps, input(), live())))).toEqual(['meta', 'delta', 'error:interrupted']);
  });

  it('reports bad_output for an invalid final answer and for streamed output past the cap', async () => {
    const bad = rig(ok('one\ntwo'));
    expect(codes(await collect(await runAi(bad.deps, input(), live())))).toEqual(['meta', 'delta', 'delta', 'error:bad_output']);
    const flood = rig(async function* () {
      for (;;) yield { type: 'text', delta: 'x'.repeat(AI_MAX_OUTPUT_CHARS / 2 + 1) };
    });
    const events = await collect(await runAi(flood.deps, input(), live()));
    expect(events.at(-1)).toEqual({ type: 'error', code: 'bad_output' });
    expect(flood.port.closed).toBe(1);
    expect(flood.limiter.stats.running).toBe(0);
  });

  it('stops reading after the result and closes the adapter before releasing the slot', async () => {
    let afterResult = false;
    let slotFreeWhenClosing: number | undefined;
    const holder: { limiter?: AiLimiter } = {};
    const { port, limiter, deps } = rig(async function* () {
      try {
        yield { type: 'result', text: 'Done.', durationMs: 1 };
        afterResult = true; // must never be reached by reading on
        yield { type: 'text', delta: 'late' };
      } finally {
        await sleep(20);
        slotFreeWhenClosing = holder.limiter?.stats.running;
      }
    });
    holder.limiter = limiter;
    const events = await collect(await runAi(deps, input(), live()));
    expect(codes(events)).toEqual(['meta', 'result']);
    expect(afterResult).toBe(false);
    expect(slotFreeWhenClosing).toBe(1); // still held while the adapter was shutting down
    expect(port.closed).toBe(1);
    expect(limiter.stats.running).toBe(0);
  });

  it('ends silently when the caller aborts mid-stream, after the adapter has been stopped', async () => {
    const abort = new AbortController();
    const { port, limiter, logs, deps } = rig(async function* (_req, signal) {
      yield { type: 'text', delta: 'start' };
      await waitAbort(signal);
    });
    const run = await runAi(deps, input(), abort.signal);
    const events: AiEvent[] = [];
    for await (const event of run.events) {
      events.push(event);
      if (event.type === 'delta') abort.abort();
    }
    expect(codes(events)).toEqual(['meta', 'delta']);
    expect(port.closed).toBe(1);
    expect(limiter.stats.running).toBe(0);
    expect(logs.map((l) => l.status)).toEqual(['canceled']);
  });

  it('closes the adapter and frees the slot when the consumer stops early', async () => {
    const { port, limiter, logs, deps } = rig(ok('abc def'));
    const run = await runAi(deps, input(), live());
    for await (const event of run.events) {
      if (event.type === 'delta') break;
    }
    expect(port.closed).toBe(1);
    expect(limiter.stats.running).toBe(0);
    expect(logs.map((l) => l.status)).toEqual(['canceled']);
  });

  it('frees the slot and logs once when the stream was never iterated', async () => {
    const { port, limiter, logs, deps } = rig(ok('abc def'));
    const run = await runAi(deps, input(), live());
    run.close();
    run.close();
    expect(limiter.stats.running).toBe(0);
    expect(port.requests).toHaveLength(0);
    expect(logs.map((l) => l.status)).toEqual(['canceled']);
  });

  it('does not wait for an adapter that ignores the abort: the slot frees after closeWaitMs', async () => {
    const abort = new AbortController();
    const { limiter, deps } = rig(async function* () {
      yield { type: 'text', delta: 'x' };
      await new Promise(() => undefined); // never settles, ignores the signal
    }, { closeWaitMs: 30 });
    const run = await runAi(deps, input(), abort.signal);
    const events: AiEvent[] = [];
    for await (const event of run.events) {
      events.push(event);
      if (event.type === 'delta') setTimeout(() => abort.abort(), 5);
    }
    expect(codes(events)).toEqual(['meta', 'delta']);
    expect(limiter.stats.running).toBe(0);
  });
});

describe('runAi timeouts', () => {
  const tight = { firstByteMs: 40, idleMs: 40, totalMs: 5_000 };

  it('times out when nothing arrives within firstByteMs', async () => {
    const { port, limiter, logs, deps } = rig(async function* (_req, signal) { await waitAbort(signal); }, { timeouts: tight });
    const events = await collect(await runAi(deps, input(), live()));
    expect(codes(events)).toEqual(['meta', 'error:timeout']);
    expect(port.closed).toBe(1);
    expect(limiter.stats.running).toBe(0);
    expect(logs[0]?.status).toBe('timeout');
  });

  it('times out on a gap longer than idleMs after the first chunk, even if the adapter ignores the abort', async () => {
    const { limiter, deps } = rig(async function* () {
      yield { type: 'text', delta: 'one' };
      await new Promise(() => undefined);
    }, { timeouts: tight, closeWaitMs: 20 });
    const events = await collect(await runAi(deps, input(), live()));
    expect(codes(events)).toEqual(['meta', 'delta', 'error:timeout']);
    expect(limiter.stats.running).toBe(0);
  });

  it('does not time out while chunks keep arriving inside idleMs', async () => {
    const { deps } = rig(async function* () {
      for (let i = 0; i < 4; i++) {
        await sleep(25);
        yield { type: 'text', delta: `part${i} ` };
      }
      yield { type: 'result', text: 'part0 part1 part2 part3', durationMs: 100 };
    }, { timeouts: tight });
    expect(codes(await collect(await runAi(deps, input(), live())))).toEqual(['meta', 'delta', 'delta', 'delta', 'delta', 'result']);
  });

  it('enforces totalMs even when chunks keep arriving', async () => {
    const { deps } = rig(async function* (_req, signal) {
      for (;;) {
        await Promise.race([sleep(15), waitAbort(signal)]);
        yield { type: 'text', delta: 'tick ' };
      }
    }, { timeouts: { firstByteMs: 1_000, idleMs: 1_000, totalMs: 120 } });
    const started = Date.now();
    const events = await collect(await runAi(deps, input(), live()));
    expect(events.at(-1)).toEqual({ type: 'error', code: 'timeout' });
    expect(Date.now() - started).toBeLessThan(1_000);
  });

  it('does not count a slow consumer against the adapter', async () => {
    const { deps } = rig(ok('abc def'), { timeouts: tight });
    const run = await runAi(deps, input(), live());
    const events: AiEvent[] = [];
    for await (const event of run.events) {
      events.push(event);
      await sleep(70); // longer than idleMs, but the adapter is waiting for us, not the other way round
    }
    expect(codes(events)).toEqual(['meta', 'delta', 'delta', 'result']);
  });
});

describe('AiStatusService', () => {
  const tick = (start: number) => {
    const clock = { t: start, now: () => new Date(clock.t) };
    return clock;
  };

  it('forces a probe at most once per interval, by the injected clock', async () => {
    const forces: (boolean | undefined)[] = [];
    const port = new ScriptedPort(ok('abc def'));
    port.status = (opts) => { forces.push(opts?.force); return Promise.resolve(READY); };
    const clock = tick(1_000_000);
    const service = new AiStatusService(port, clock, 5_000);
    await service.refresh();
    await service.refresh();
    clock.t += 4_999;
    await service.refresh();
    clock.t += 1;
    await service.refresh();
    await service.current();
    expect(forces).toEqual([true, undefined, undefined, true, undefined]);
  });
});

describe('runAi logging', () => {
  it('logs exactly one metadata record per run, without any text', async () => {
    const { logs, deps } = rig(ok('SECRET-ANSWER here'));
    await collect(await runAi(deps, input({ selection: 'SECRET-SELECTION' }), live()));
    expect(logs).toHaveLength(1);
    expect(Object.keys(logs[0] ?? {}).sort()).toEqual(
      ['feature', 'inChars', 'model', 'ms', 'outChars', 'promptVersion', 'provider', 'runId', 'status'],
    );
    expect(logs[0]).toMatchObject({
      feature: 'rewrite', provider: 'claude-cli', model: 'haiku', promptVersion: PROMPT_VERSION, status: 'ok',
      inChars: 'SECRET-SELECTION'.length, outChars: 'SECRET-ANSWER here'.length,
    });
    expect(logs[0]?.ms).toBeGreaterThanOrEqual(0);
    expect(JSON.stringify(logs)).not.toContain('SECRET');
  });
});
