/**
 * The inline AI use case, in two phases so the route can still answer with a plain JSON error:
 *
 *   1. `await runAi(deps, input, signal)`: checks the selection length, that the provider is
 *      available and takes a limiter slot. Throws DomainError (payload_too_large, ai_unavailable,
 *      busy) or AiError('canceled') when the signal aborted while queued. Nothing has been written yet.
 *   2. `run.events`: the stream. One `meta`, a `delta` per text chunk, then exactly one `result`
 *      or `error`. An abort (client gone, shutdown) ends the stream silently. The slot is released
 *      only after the adapter's iterator is closed.
 *
 * The caller must always call `run.close()` in a finally (it frees the slot if `events` was never
 * iterated; otherwise it does nothing).
 *
 * One metadata record is logged per run, never the text.
 */
import { AI_INPUT_CAP, AI_MAX_OUTPUT_CHARS, type AiEvent, type AiRunRequest } from '@snapdoc/contracts';
import { AiError, type AiChunk, type AiPort, type AiTimeouts, type Clock, type Ids } from '../ports.js';
import type { AiLimiter } from './ai-limiter.js';
import { buildUserMessage, FEATURE_PROMPTS, PROMPT_VERSION, validateOutput } from './ai-prompts.js';
import { DomainError } from './errors.js';

export const DEFAULT_AI_TIMEOUTS: AiTimeouts = { firstByteMs: 20_000, idleMs: 25_000, totalMs: 60_000 };

/** How long to wait for an adapter to close its iterator after an abort before giving up on it. */
const DEFAULT_CLOSE_WAIT_MS = 5_000;

export interface AiRunLog {
  runId: string;
  feature: string;
  provider: string;
  model: string;
  promptVersion: string;
  /** 'ok', an AiErrorCode, or a rejection code (payload_too_large, ai_unavailable, busy, canceled). */
  status: string;
  ms: number;
  inChars: number;
  outChars: number;
}

export interface AiRunDeps {
  port: AiPort;
  limiter: AiLimiter;
  ids: Ids;
  clock: Clock;
  /** Overrides the model of every feature (env AI_MODEL, read once by the composition root). */
  model?: string;
  log(record: AiRunLog): void;
  /** Overrides for tests. */
  timeouts?: Partial<AiTimeouts>;
  /** Longest wait for an adapter to close its iterator once the run is over. Default 5 s. */
  closeWaitMs?: number;
}

export interface AiRun {
  runId: string;
  events: AsyncIterable<AiEvent>;
  close(): void;
}

export async function runAi(deps: AiRunDeps, input: AiRunRequest, signal: AbortSignal): Promise<AiRun> {
  const { port, limiter } = deps;
  const runId = deps.ids.uuid();
  const t0 = deps.clock.now().getTime();
  const prompt = FEATURE_PROMPTS[input.feature];
  const model = deps.model ?? prompt.model;
  const timeouts: AiTimeouts = { ...DEFAULT_AI_TIMEOUTS, ...deps.timeouts };

  let logged = false;
  const finish = (status: string, outChars = 0): void => {
    if (logged) return;
    logged = true;
    deps.log({
      runId,
      feature: input.feature,
      provider: port.provider,
      model,
      promptVersion: PROMPT_VERSION,
      status,
      ms: deps.clock.now().getTime() - t0,
      inChars: input.selection.length,
      outChars,
    });
  };

  let release: () => void;
  try {
    const cap = AI_INPUT_CAP[input.feature];
    if (input.selection.length > cap) {
      throw new DomainError('payload_too_large', `Selection is longer than ${cap} characters`);
    }
    if (!(await port.status()).available) {
      throw new DomainError('ai_unavailable', 'AI is not available');
    }
    release = await limiter.acquire(signal);
  } catch (err) {
    finish(err instanceof DomainError ? err.code : err instanceof AiError ? err.code : 'agent_failed');
    throw err;
  }

  let iterated = false;
  const events = async function* (): AsyncGenerator<AiEvent, void, undefined> {
    iterated = true;
    // One controller for everything below: the caller's signal, the three timeouts, early exit.
    const stop = new AbortController();
    const onAbort = (): void => stop.abort();
    if (signal.aborted) stop.abort();
    else signal.addEventListener('abort', onAbort, { once: true });
    let timedOut = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const arm = (ms: number): void => {
      clearTimeout(timer);
      timer = setTimeout(() => {
        timedOut = true;
        stop.abort();
      }, ms);
    };
    const aborted = new Promise<never>((_, reject) => {
      const fail = (): void => reject(new AiError('canceled'));
      if (stop.signal.aborted) fail();
      else stop.signal.addEventListener('abort', fail, { once: true });
    });
    aborted.catch(() => undefined);

    let iterator: AsyncIterator<AiChunk> | undefined;
    // Stays 'canceled' when the consumer stops early; every other exit sets its own status.
    let status = 'canceled';
    let outChars = 0;
    try {
      yield { type: 'meta', runId, provider: port.provider, model };

      const deadline = Date.now() + timeouts.totalMs;
      iterator = port.stream({
        runId,
        feature: input.feature,
        model,
        system: prompt.system,
        user: buildUserMessage(input.feature, input.selection),
        timeouts,
      }, stop.signal)[Symbol.asyncIterator]();

      let first = true;
      let streamed = 0;
      for (;;) {
        arm(Math.max(1, Math.min(first ? timeouts.firstByteMs : timeouts.idleMs, deadline - Date.now())));
        const step = iterator.next();
        step.catch(() => undefined);
        const chunk = await Promise.race([step, aborted]);
        clearTimeout(timer); // a slow consumer (backpressure) must not count as an idle adapter
        if (chunk.done) {
          status = 'agent_failed';
          yield { type: 'error', code: 'agent_failed' };
          return;
        }
        first = false;
        const value = chunk.value;
        if (value.type === 'text') {
          streamed += value.delta.length;
          if (streamed > AI_MAX_OUTPUT_CHARS) {
            status = 'bad_output';
            yield { type: 'error', code: 'bad_output' };
            return;
          }
          if (value.delta !== '') yield { type: 'delta', text: value.delta };
          continue;
        }
        const checked = validateOutput(input.feature, value.text);
        if (!checked.ok) {
          status = 'bad_output';
          yield { type: 'error', code: 'bad_output' };
          return;
        }
        status = 'ok';
        outChars = checked.text.length;
        yield { type: 'result', text: checked.text, durationMs: value.durationMs, model: value.model ?? model };
        return;
      }
    } catch (err) {
      if (timedOut) {
        status = 'timeout';
        yield { type: 'error', code: 'timeout' };
      } else if (stop.signal.aborted) {
        status = 'canceled'; // client gone or shutting down: nothing more is written
      } else if (err instanceof AiError) {
        status = err.code;
        yield { type: 'error', code: err.code };
      } else {
        status = 'agent_failed'; // never log or forward the message: it may carry text
        yield { type: 'error', code: 'agent_failed' };
      }
    } finally {
      clearTimeout(timer);
      signal.removeEventListener('abort', onAbort);
      // Stop the adapter (kills its child) and wait for it to let go before the slot is reused.
      stop.abort();
      if (iterator?.return) {
        const closing = Promise.resolve(iterator.return()).catch(() => undefined);
        let giveUp: ReturnType<typeof setTimeout> | undefined;
        await Promise.race([closing, new Promise((resolve) => { giveUp = setTimeout(resolve, deps.closeWaitMs ?? DEFAULT_CLOSE_WAIT_MS); })]);
        clearTimeout(giveUp);
      }
      release();
      finish(status, outChars);
    }
  };

  return {
    runId,
    events: { [Symbol.asyncIterator]: events },
    close() {
      if (iterated) return;
      release();
      finish('canceled');
    },
  };
}
