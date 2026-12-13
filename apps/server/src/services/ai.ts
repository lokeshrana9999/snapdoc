/**
 * The inline AI use case, in two phases so the route can still answer with a plain JSON error:
 *
 *   1. `await runAi(deps, input, signal)`: checks the selection length (a flow request: validates
 *      the current graph and caps the envelope), that the provider is available and takes a limiter
 *      slot. Throws DomainError (invalid_body, payload_too_large, ai_unavailable, busy) or
 *      AiError('canceled') when the signal aborted while queued. Nothing has been written yet.
 *      Selection actions and process-map requests (`flowGenerate`, `flowChange`) share everything
 *      after that: availability, limiter, abort, timeouts, SSE events and `AiPort.stream`.
 *   2. `run.events`: the stream. One `meta`, a `delta` per text chunk, then exactly one `result`
 *      or `error`. An abort (client gone, shutdown) ends the stream silently. The slot is released
 *      only after the adapter's iterator is closed, which may take a while after the terminal event
 *      (an adapter may wait for its child to exit): the consumer should finish its response first.
 *
 * The caller must always call `run.close()` in a finally (it frees the slot if `events` was never
 * iterated; otherwise it does nothing).
 *
 * `run.expired` aborts when the total deadline passes, even while the consumer is not pulling
 * (a stalled client): the consumer should then stop and close the iterator so the slot is freed.
 *
 * One metadata record is logged per run, never the text. A flow run's `inChars` is the envelope
 * length (instruction plus graph JSON); neither is logged.
 */
import {
  AI_NO_CHANGE, AI_FLOW_ENVELOPE_CAP, AI_INPUT_CAP, AI_MAX_OUTPUT_CHARS, isFlowRequest, type AiEvent, type AiFlowRequest,
  AI_WRITING_OUTPUT_CAP, isWellFormedUnicode, isWritingRequest, writingBudget, writingMode,
  type AiRunRequest, type AiSelectionRequest, type AiStatus, type AiWritingRequest,
} from '@snapdoc/contracts';
import { toLogical, validate } from '@snapdoc/flow';
import { validateWriting } from '@snapdoc/markdown';
import { AiError, type AiChunk, type AiPort, type AiTimeouts, type Clock, type Ids } from '../ports.js';
import type { AiLimiter } from './ai-limiter.js';
import {
  buildUserMessage, flowEnvelope, flowUserMessage, promptFor, PROMPT_VERSION, validateFlowOutput, validateOutput,
  type OutputCheck,
} from './ai-prompts.js';
import { DomainError } from './errors.js';

export const DEFAULT_AI_TIMEOUTS: AiTimeouts = { firstByteMs: 45_000, idleMs: 25_000, totalMs: 60_000 };

/** How long to wait for an adapter to close its iterator after the run before giving up on it. */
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
  /** Cap on a flow request's envelope, in UTF-16 units. Default AI_FLOW_ENVELOPE_CAP (a lower value is for tests). */
  flowEnvelopeCap?: number;
}

/** What differs between a selection action and a flow request; everything else is shared. */
interface Prepared {
  user: string;
  rawLimit?: number;
  check(raw: string): OutputCheck;
}

function prepareWriting(input: AiWritingRequest, measured: (inChars: number) => void): Prepared {
  const budget = writingBudget(input);
  measured(budget.units);
  if (!budget.fits) throw new DomainError('payload_too_large', 'Writing request exceeds the input budget');
  const mode = writingMode(input);
  return { user: budget.envelope, rawLimit: AI_WRITING_OUTPUT_CAP[mode], check: (raw) => validateWriting(mode, raw) };
}

function prepareSelection(input: AiSelectionRequest): Prepared {
  const cap = AI_INPUT_CAP[input.feature];
  if (input.selection.length > cap) {
    throw new DomainError('payload_too_large', `Selection is longer than ${cap} characters`);
  }
  return { user: buildUserMessage(input.feature, input.selection), check: (raw) => {
    const result = validateOutput(input.feature, raw);
    if (result.ok && input.feature === 'shorten' && result.text.length >= input.selection.trim().length) {
      return { ok: true, text: AI_NO_CHANGE };
    }
    return result;
  } };
}

function prepareFlow(input: AiFlowRequest, cap: number, measured: (inChars: number) => void): Prepared {
  let logical;
  if (input.feature === 'flowChange') {
    const current = validate(input.graph);
    if (!current.ok) throw new DomainError('invalid_body', `The current map is not valid: ${current.errors[0] ?? 'unknown error'}`);
    logical = toLogical(current.graph); // coordinates stay on the client
  }
  const envelope = flowEnvelope(input, logical);
  measured(envelope.length);
  if (envelope.length > cap) throw new DomainError('payload_too_large', `The request is longer than ${cap} characters`);
  return { user: flowUserMessage(envelope), check: validateFlowOutput };
}

export interface AiRun {
  runId: string;
  events: AsyncIterable<AiEvent>;
  /** Aborts when the total deadline passes, whether or not the consumer is pulling. */
  expired: AbortSignal;
  close(): void;
}

export async function runAi(deps: AiRunDeps, input: AiRunRequest, signal: AbortSignal): Promise<AiRun> {
  const { port, limiter } = deps;
  const runId = deps.ids.uuid();
  const t0 = deps.clock.now().getTime();
  const prompt = promptFor(isWritingRequest(input) ? input : input.feature);
  const model = deps.model ?? prompt.model;
  const timeouts: AiTimeouts = { ...DEFAULT_AI_TIMEOUTS, ...deps.timeouts };

  let inChars = 'selection' in input ? input.selection.length : 0;
  let prepared: Prepared;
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
      inChars,
      outChars,
    });
  };

  let release: () => void;
  try {
    const measured = (units: number): void => { inChars = units; };
    prepared = isFlowRequest(input)
      ? prepareFlow(input, deps.flowEnvelopeCap ?? AI_FLOW_ENVELOPE_CAP, measured)
      : isWritingRequest(input) ? prepareWriting(input, measured) : prepareSelection(input);
    if (!(await port.status()).available) {
      throw new DomainError('ai_unavailable', 'AI is not available');
    }
    release = await limiter.acquire(signal);
  } catch (err) {
    finish(err instanceof DomainError ? err.code : err instanceof AiError ? err.code : 'agent_failed');
    throw err;
  }

  const expired = new AbortController();
  let iterated = false;
  const events = async function* (): AsyncGenerator<AiEvent, void, undefined> {
    iterated = true;
    // One controller for everything below: the caller's signal, the timeouts, early exit.
    const stop = new AbortController();
    const onAbort = (): void => stop.abort();
    if (signal.aborted) stop.abort();
    else signal.addEventListener('abort', onAbort, { once: true });
    let timedOut = false;
    const trip = (): void => {
      timedOut = true;
      stop.abort();
    };
    // The whole run, armed once: not paused while the consumer is busy writing to a slow client.
    const totalTimer = setTimeout(() => {
      trip();
      expired.abort();
    }, timeouts.totalMs);
    let timer: ReturnType<typeof setTimeout> | undefined;
    const arm = (ms: number): void => {
      clearTimeout(timer);
      timer = setTimeout(trip, ms);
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
    let gotResult = false;
    try {
      if (stop.signal.aborted) return; // the client left while we were queued: do not even start
      yield { type: 'meta', runId, provider: port.provider, model };

      iterator = port.stream({
        runId,
        feature: input.feature,
        model,
        system: prompt.system,
        user: prepared.user,
        timeouts,
      }, stop.signal)[Symbol.asyncIterator]();

      let first = true;
      let streamed = 0;
      let carry = '';
      const limit = prepared.rawLimit ?? AI_MAX_OUTPUT_CHARS;
      for (;;) {
        arm(first ? timeouts.firstByteMs : timeouts.idleMs);
        const step = iterator.next();
        step.catch(() => undefined);
        const chunk = await Promise.race([step, aborted]);
        clearTimeout(timer); // a slow consumer (backpressure) must not count as an idle adapter
        if (chunk.done) {
          status = 'interrupted';
          yield { type: 'error', code: 'interrupted' };
          return;
        }
        first = false;
        const value = chunk.value;
        if (value.type === 'text') {
          streamed += value.delta.length;
          const text = carry + value.delta;
          carry = /[\uD800-\uDBFF]$/.test(text) ? text.slice(-1) : '';
          const complete = carry ? text.slice(0, -1) : text;
          if (streamed > limit || !isWellFormedUnicode(complete)) {
            status = 'bad_output';
            yield { type: 'error', code: 'bad_output' };
            return;
          }
          for (let start = 0; start < complete.length;) {
            let end = Math.min(start + 512, complete.length);
            if (/[\uD800-\uDBFF]/.test(complete[end - 1] ?? '')) end -= 1;
            yield { type: 'delta', text: complete.slice(start, end) };
            start = end;
          }
          continue;
        }
        gotResult = true;
        const checked = value.text.length <= limit && isWellFormedUnicode(value.text)
          ? prepared.check(value.text)
          : { ok: false } as const;
        if (!checked.ok) {
          status = 'bad_output';
          yield { type: 'error', code: 'bad_output' };
          return;
        }
        outChars = checked.text.length;
        yield { type: 'result', text: checked.text, durationMs: value.durationMs, model: value.model ?? model };
        status = 'ok'; // only reached when the consumer took the result and came back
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
      try {
        // After a result the adapter gets to wind down by itself (the total timer still bounds it);
        // in every other case it is told to stop now. Either way the slot waits for its iterator.
        if (!gotResult) stop.abort();
        const wind = iterator?.return;
        if (iterator && wind) {
          const closing = new Promise<unknown>((resolve) => { resolve(wind.call(iterator)); }).catch(() => undefined);
          let giveUp: ReturnType<typeof setTimeout> | undefined;
          await Promise.race([closing, new Promise((resolve) => { giveUp = setTimeout(resolve, deps.closeWaitMs ?? DEFAULT_CLOSE_WAIT_MS); })]);
          clearTimeout(giveUp);
        }
      } catch {
        // an adapter that throws while closing must still give the slot back
      } finally {
        clearTimeout(totalTimer);
        stop.abort();
        if (timedOut && status === 'canceled') status = 'timeout'; // a stalled consumer never saw the error
        release();
        finish(status, outChars);
      }
    }
  };

  return {
    runId,
    events: { [Symbol.asyncIterator]: events },
    expired: expired.signal,
    close() {
      if (iterated) return;
      release();
      finish('canceled');
    },
  };
}

/**
 * Availability for the status routes. A forced re-probe (the chip's "Check again") reaches the
 * provider at most once per `minIntervalMs`; calls inside that window get the cached answer.
 */
export class AiStatusService {
  private lastForced = Number.NEGATIVE_INFINITY;

  constructor(
    private readonly port: AiPort,
    private readonly clock: Clock,
    private readonly minIntervalMs = 5_000,
  ) {}

  current(): Promise<AiStatus> {
    return this.port.status();
  }

  refresh(): Promise<AiStatus> {
    const now = this.clock.now().getTime();
    if (now - this.lastForced < this.minIntervalMs) return this.port.status();
    this.lastForced = now;
    return this.port.status({ force: true });
  }
}
