/**
 * Client for the inline AI API (plans/ai-inline-plan.md, sections 1 and 2).
 *
 *   getAiStatus() / refreshAiStatus()  zod-validated status probes (throw ApiError on failure)
 *   runAi()                            POST /api/ai/run and read the SSE frames; never throws
 *
 * `runAi` always resolves with an outcome. Failures before the stream starts map the HTTP status to a
 * code; failures after it arrive as a terminal `error` event, a broken stream (`interrupted`), an
 * unparseable frame (`bad_output`) or the caller's abort (`canceled`).
 */
import {
  AI_HEADER, AI_MAX_OUTPUT_CHARS, AI_WRITING_OUTPUT_CAP, isWritingRequest, writingMode, isWellFormedUnicode,
  AiEventSchema,
  AiStatusSchema,
  ApiErrorSchema,
  api,
  type AiErrorCode,
  type AiEvent,
  type AiRunRequest,
  type AiStatus,
} from '@snapdoc/contracts';
import { ApiError } from '../api';

export type AiRunOutcome =
  | { type: 'result'; text: string; durationMs: number; model?: string }
  | { type: 'error'; code: AiErrorCode | 'unavailable' | 'forbidden' | 'invalid' | 'too_large' | 'http_error' | 'offline'; message?: string };

// --- Status -------------------------------------------------------------------------------

/** Server probes cap at about 10 s; past this a hung request counts as a failed probe. */
const STATUS_TIMEOUT_MS = 20_000;

async function statusFrom(res: Response): Promise<AiStatus> {
  if (!res.ok) {
    let code = 'http_error';
    let message = `${res.status} ${res.statusText}`;
    try {
      const body = ApiErrorSchema.safeParse(await res.json());
      if (body.success) ({ error: code, message } = body.data);
    } catch {
      /* non-JSON error body */
    }
    throw new ApiError(res.status, code, message);
  }
  return AiStatusSchema.parse(await res.json());
}

/** Current availability. The server answers from its cache; it never waits on a long probe. */
export function getAiStatus(): Promise<AiStatus> {
  return fetch(api.ai.status(), { cache: 'no-store', signal: AbortSignal.timeout(STATUS_TIMEOUT_MS) }).then(statusFrom);
}

/** Forces a fresh probe (the server allows at most one real probe per few seconds). */
export function refreshAiStatus(): Promise<AiStatus> {
  return fetch(api.ai.refresh(), {
    method: 'POST',
    headers: { [AI_HEADER]: '1' },
    signal: AbortSignal.timeout(STATUS_TIMEOUT_MS),
  }).then(statusFrom);
}

// --- Run ----------------------------------------------------------------------------------

const PRE_STREAM_CODE: Record<number, Extract<AiRunOutcome, { type: 'error' }>['code']> = {
  400: 'invalid',
  403: 'forbidden',
  413: 'too_large',
  429: 'busy',
  503: 'unavailable',
};

const canceled = (): AiRunOutcome => ({ type: 'error', code: 'canceled' });
const interrupted = (): AiRunOutcome => ({ type: 'error', code: 'interrupted' });
const badOutput = (): AiRunOutcome => ({ type: 'error', code: 'bad_output' });

async function preStreamError(res: Response): Promise<AiRunOutcome> {
  const code = PRE_STREAM_CODE[res.status] ?? 'http_error';
  let message: string | undefined;
  try {
    const body = ApiErrorSchema.safeParse(await res.json());
    if (body.success) message = body.data.message;
  } catch {
    /* non-JSON error body */
  }
  return message === undefined ? { type: 'error', code } : { type: 'error', code, message };
}

/** The `data:` payload of one SSE frame, or null for a frame with none (a comment or heartbeat). */
function frameData(frame: string): string | null {
  const parts: string[] = [];
  for (const line of frame.split(/\r?\n/)) {
    if (!line.startsWith('data:')) continue;
    const value = line.slice(5);
    parts.push(value.startsWith(' ') ? value.slice(1) : value);
  }
  return parts.length === 0 ? null : parts.join('\n');
}

const FRAME_END = /\r?\n\r?\n/;

/**
 * Start a run. Resolves on the first terminal event, so `result.text` is the authoritative answer
 * and the partial `delta` text passed to `onEvent` is only ever a preview.
 */
export async function runAi(
  req: AiRunRequest,
  opts: { signal: AbortSignal; onEvent?(event: AiEvent): void },
): Promise<AiRunOutcome> {
  const { signal, onEvent } = opts;
  if (signal.aborted) return canceled();

  let terminal = false;
  let reader: ReadableStreamDefaultReader<Uint8Array> | undefined;
  const stop = () => {
    // Settles a pending read(); the loop then sees signal.aborted and reports `canceled`.
    reader?.cancel().catch(() => undefined);
  };
  signal.addEventListener('abort', stop, { once: true });

  try {
    let res: Response;
    try {
      res = await fetch(api.ai.run(), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', [AI_HEADER]: '1' },
        body: JSON.stringify(req),
        signal,
      });
    } catch {
      return signal.aborted ? canceled() : { type: 'error', code: 'offline' };
    }
    if (signal.aborted) {
      void res.body?.cancel().catch(() => undefined);
      return canceled();
    }
    if (!res.ok) {
      const failure = await preStreamError(res);
      // An abort while the error body was being read must not surface as the HTTP code.
      return signal.aborted ? canceled() : failure;
    }
    if (!res.body) return interrupted();

    reader = res.body.getReader();
    const decoder = new TextDecoder('utf-8');
    let buffer = '';
    let streamed = 0;
    const limit = isWritingRequest(req) ? AI_WRITING_OUTPUT_CAP[writingMode(req)] : AI_MAX_OUTPUT_CHARS;
    // Allow JSON escaping and metadata, including during a fragmented frame.
    const frameLimit = 6 * AI_MAX_OUTPUT_CHARS + 4096;

    for (;;) {
      let chunk: ReadableStreamReadResult<Uint8Array>;
      try {
        chunk = await reader.read();
      } catch {
        return signal.aborted ? canceled() : interrupted();
      }
      if (signal.aborted) return canceled();
      if (chunk.done) return interrupted(); // EOF before a terminal event
      buffer += decoder.decode(chunk.value, { stream: true });

      for (let m = FRAME_END.exec(buffer); m; m = FRAME_END.exec(buffer)) {
        if (m.index > frameLimit) return badOutput();
        const frame = buffer.slice(0, m.index);
        buffer = buffer.slice(m.index + m[0].length);
        const data = frameData(frame);
        if (data === null) continue;

        let event: AiEvent;
        try {
          event = AiEventSchema.parse(JSON.parse(data));
        } catch {
          return badOutput();
        }
        if (event.type === 'delta' || event.type === 'result') {
          if (event.type === 'delta') streamed += event.text.length;
          if (streamed > limit || event.text.length > limit || !isWellFormedUnicode(event.text)) return badOutput();
        }
        try {
          onEvent?.(event);
        } catch {
          /* a faulty listener must not lose the outcome */
        }
        terminal = event.type === 'result' || event.type === 'error';
        if (event.type === 'result') {
          return event.model === undefined
            ? { type: 'result', text: event.text, durationMs: event.durationMs }
            : { type: 'result', text: event.text, durationMs: event.durationMs, model: event.model };
        }
        if (event.type === 'error') return { type: 'error', code: event.code };
        // A listener may have aborted while handling the event.
        if (signal.aborted) return canceled();
      }
      if (buffer.length > frameLimit) return badOutput();
    }
  } catch {
    // Something unforeseen: the contract is that runAi never throws.
    return signal.aborted ? canceled() : interrupted();
  } finally {
    signal.removeEventListener('abort', stop);
    // A terminal frame and HTTP EOF can arrive in separate packets. Give the server
    // time to finish normally, but release a broken or still-producing stream.
    if (reader && terminal && !signal.aborted) {
      const timer = setTimeout(stop, 250);
      try { await reader.read(); } catch { /* terminal result already validated */ }
      finally { clearTimeout(timer); }
    }
    void reader?.cancel().catch(() => undefined);
  }
}
