/**
 * Deterministic AI adapter for tests and the README demo (AI_ADAPTER=fake). It never calls a model:
 * the default responder only knows the recorded answers for DEMO_EXAMPLE and says so for anything
 * else, so nobody can mistake it for live inference.
 */
import type { AiErrorCode, AiFeature, AiStatus } from '@snapdoc/contracts';
import { AiError, type AiChunk, type AiPort, type AiRequest } from '../ports.js';
import { parseUserMessage } from '../services/ai-prompts.js';

/** The paragraph the recorded examples cover (the status chip offers to copy it). */
export const DEMO_EXAMPLE =
  'Open Settings and select Security. Enable single sign-on, enter the identity provider URL, and save your changes. '
  + 'Test the connection before inviting your team.';

/** Recorded answers for DEMO_EXAMPLE, one per feature. */
export const DEMO_ANSWERS: Record<AiFeature, string> = {
  rewrite:
    'To set up single sign-on, open Settings, choose Security, turn on single sign-on, enter your identity provider URL '
    + 'and save. Test the connection before you invite your team.',
  shorten:
    'In Settings > Security, enable single sign-on, enter the identity provider URL, save, and test the connection '
    + 'before inviting your team.',
  fix_grammar:
    'Open Settings and select Security. Enable single sign-on, enter the identity provider URL, and save your changes. '
    + 'Test the connection before you invite your team.',
  steps: [
    'Open Settings and select Security.',
    'Enable single sign-on.',
    'Enter the identity provider URL.',
    'Save your changes.',
    'Test the connection before inviting your team.',
  ].join('\n'),
};

export type FakeReply = { text: string } | { error: AiErrorCode } | { hang: true };

export interface FakeAiOptions {
  /** Decide the reply for a selection. Default: the recorded demo answers. */
  respond?: (feature: AiFeature, selection: string) => FakeReply | Promise<FakeReply>;
  /** Pause between streamed chunks. Default 15 ms. */
  chunkDelayMs?: number;
  /** Merged over the demo status (eg `{ available: false, reason: 'not_installed' }`). */
  status?: Partial<AiStatus>;
}

const normalise = (text: string): string => text.replace(/\s+/g, ' ').trim();

function recorded(feature: AiFeature, selection: string): FakeReply {
  return normalise(selection) === normalise(DEMO_EXAMPLE)
    ? { text: DEMO_ANSWERS[feature] }
    : { error: 'demo_unmatched' };
}

/** Cut text into about `parts` pieces (never splitting a surrogate pair). */
function chunks(text: string, parts = 4): string[] {
  const size = Math.max(1, Math.ceil(text.length / parts));
  const out: string[] = [];
  for (let at = 0; at < text.length;) {
    let end = Math.min(text.length, at + size);
    const last = text.charCodeAt(end - 1);
    if (end < text.length && last >= 0xd800 && last <= 0xdbff) end += 1;
    out.push(text.slice(at, end));
    at = end;
  }
  return out;
}

export class FakeAiAdapter implements AiPort {
  readonly provider = 'fake';
  /** Every request this adapter received, for assertions. */
  readonly requests: AiRequest[] = [];
  /** Runs started and not yet finished. */
  active = 0;
  private readonly respond: NonNullable<FakeAiOptions['respond']>;
  private readonly chunkDelayMs: number;
  private readonly statusOverride: Partial<AiStatus>;
  private readonly hangers = new Set<AbortController>();
  private disposed = false;

  constructor(options: FakeAiOptions = {}) {
    this.respond = options.respond ?? recorded;
    this.chunkDelayMs = options.chunkDelayMs ?? 15;
    this.statusOverride = options.status ?? {};
  }

  status(): Promise<AiStatus> {
    return Promise.resolve({
      available: true,
      reason: 'demo',
      provider: 'fake',
      label: 'AI demo (recorded examples)',
      example: DEMO_EXAMPLE,
      ...this.statusOverride,
    });
  }

  async *stream(req: AiRequest, signal: AbortSignal): AsyncGenerator<AiChunk, void, undefined> {
    this.requests.push(req);
    this.active += 1;
    const started = performance.now();
    try {
      if (this.disposed) throw new AiError('canceled');
      throwIfAborted(signal);
      const parsed = parseUserMessage(req.user);
      if (!parsed) throw new AiError('agent_failed', 'unreadable request');
      const reply = await this.respond(parsed.feature, parsed.selection);
      throwIfAborted(signal);
      if ('error' in reply) throw new AiError(reply.error);
      if ('hang' in reply) {
        await this.hang(signal);
        return;
      }
      for (const [i, piece] of chunks(reply.text).entries()) {
        if (i > 0) await sleep(this.chunkDelayMs, signal);
        throwIfAborted(signal);
        yield { type: 'text', delta: piece };
      }
      yield { type: 'result', text: reply.text, durationMs: Math.round(performance.now() - started), model: 'fake' };
    } finally {
      this.active -= 1;
    }
  }

  /** Wait until the signal aborts or the adapter is disposed, then fail as canceled. */
  private hang(signal: AbortSignal): Promise<never> {
    const own = new AbortController();
    this.hangers.add(own);
    return new Promise<never>((_, reject) => {
      const done = (): void => {
        this.hangers.delete(own);
        signal.removeEventListener('abort', done);
        reject(new AiError('canceled'));
      };
      signal.addEventListener('abort', done, { once: true });
      own.signal.addEventListener('abort', done, { once: true });
    });
  }

  dispose(): Promise<void> {
    this.disposed = true;
    for (const own of [...this.hangers]) own.abort();
    return Promise.resolve();
  }
}

function throwIfAborted(signal: AbortSignal): void {
  if (signal.aborted) throw new AiError('canceled');
}

function sleep(ms: number, signal: AbortSignal): Promise<void> {
  return new Promise<void>((resolve, reject) => {
    if (signal.aborted) return reject(new AiError('canceled'));
    const onAbort = (): void => {
      clearTimeout(timer);
      reject(new AiError('canceled'));
    };
    const timer = setTimeout(() => {
      signal.removeEventListener('abort', onAbort);
      resolve();
    }, ms);
    signal.addEventListener('abort', onAbort, { once: true });
  });
}
