/**
 * Deterministic AI adapter for tests and the README demo (AI_ADAPTER=fake). It never calls a model:
 * the default responder only knows the recorded answers for DEMO_EXAMPLE and says so for anything
 * else, so nobody can mistake it for live inference.
 *
 * Process maps (phase 7.5b): the default flow responder picks a recorded behaviour by keyword in the
 * instruction, case-insensitive (checked in this order, see FLOW_FIXTURES.keywords):
 *   `bad graph` valid JSON that breaks the contract (a dangling edge): fails as bad_output
 *   `slow`      the valid `retry` answer in 8 chunks, 400 ms apart (cancellable mid-stream)
 *   `busy`      error busy                    `timeout`  hangs until the service's timeout fires
 *   `retry`     change: the current graph with a "Pilot passed?" decision and a "Review claims" branch
 *               back to an earlier step; generate: the SSO example
 *   `support`   adds a "Contact support" step branch
 *   anything else: generate answers the SSO example; change answers demo_unmatched (the fake does
 *               not pretend to understand a free-form edit).
 * Every graph it builds comes from the request's own graph with stable, unique new ids.
 */
import {
  DEMO_INLINE_PROMPT, DEMO_PREREQUISITES_PROMPT, DEMO_SUMMARY_PROSE, DEMO_WRITING_PROMPT,
  type AiErrorCode, type AiTransformFeature, type AiFlowFeature, type AiStatus, type AiWritingRequest,
} from '@snapdoc/contracts';
import type { LogicalGraph, LogicalNode } from '@snapdoc/flow';
import { AiError, type AiChunk, type AiPort, type AiRequest } from '../ports.js';
import { parseFlowMessage, parseUserMessage, parseWritingMessage } from '../services/ai-prompts.js';

/** The paragraph the recorded examples cover (the status chip offers to copy it). */
export const DEMO_EXAMPLE =
  'Open Settings and select Security. Enable single sign-on, enter the identity provider URL, and save your changes. '
  + 'Test the connection before inviting your team.';

/** Recorded answers for DEMO_EXAMPLE, one per feature. */
export const DEMO_ANSWERS: Record<AiTransformFeature, string> = {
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

// --- Process-map fixtures ---------------------------------------------------------------------

const SSO: LogicalGraph = {
  nodes: [
    { id: 'join', kind: 'start', label: 'Configure IdP' },
    { id: 'mail', kind: 'step', label: 'Map claims' },
    { id: 'ok', kind: 'decision', label: 'Pilot passed?' },
    { id: 'home', kind: 'end', label: 'Enforce SSO' },
    { id: 'retry', kind: 'step', label: 'Review claims' },
  ],
  edges: [
    { from: 'join', to: 'mail' },
    { from: 'mail', to: 'ok' },
    { from: 'ok', to: 'home', label: 'Yes' },
    { from: 'ok', to: 'retry', label: 'No' },
    { from: 'retry', to: 'mail' },
  ],
};

const copy = (graph: LogicalGraph): LogicalGraph => ({
  nodes: graph.nodes.map((n) => ({ ...n })),
  edges: graph.edges.map((e) => ({ ...e })),
});

/** `base`, else `base_2`, `base_3`, ... : an id no node has, so repeated changes never collide. */
function uniqueId(base: string, taken: ReadonlySet<string>): string {
  if (!taken.has(base)) return base;
  for (let n = 2; ; n++) {
    const id = `${base}_${n}`;
    if (!taken.has(id)) return id;
  }
}

function link(graph: LogicalGraph, from: string, to: string, label?: string): void {
  if (from === to || graph.edges.some((e) => e.from === from && e.to === to)) return;
  graph.edges.push(label === undefined ? { from, to } : { from, to, label });
}

/** The node a new branch hangs off: the last `end`, else the last node. */
const finish = (graph: LogicalGraph): LogicalNode | undefined =>
  [...graph.nodes].reverse().find((n) => n.kind === 'end') ?? graph.nodes.at(-1);

/**
 * The SSO retry shape: a "Pilot passed?" decision before the finish (an existing decision is
 * reused) whose failed branch is a "Review claims" step that links back to the earliest step.
 * A graph that already has a "Review claims" node comes back unchanged.
 */
function retryGraph(base: LogicalGraph): LogicalGraph {
  const graph = copy(base);
  if (graph.nodes.some((n) => n.label === 'Review claims')) return graph;
  const taken = new Set(graph.nodes.map((n) => n.id));
  const end = finish(graph);
  const back = graph.nodes.find((n) => n.kind === 'step') ?? graph.nodes[0];
  let decision = graph.nodes.find((n) => n.kind === 'decision');
  if (!decision) {
    decision = { id: uniqueId('pilot_check', taken), kind: 'decision', label: 'Pilot passed?' };
    taken.add(decision.id);
    const incoming = end && graph.edges.find((e) => e.to === end.id);
    graph.nodes.push(decision);
    if (incoming && end) {
      incoming.to = decision.id; // the edge that led to the finish now leads to the check
      link(graph, decision.id, end.id, 'Yes');
    } else if (end) {
      const before = graph.nodes.filter((n) => n.id !== end.id && n.id !== decision?.id).at(-1);
      if (before) link(graph, before.id, decision.id);
      link(graph, decision.id, end.id, 'Yes');
    }
  }
  const review: LogicalNode = { id: uniqueId('review_claims', taken), kind: 'step', label: 'Review claims' };
  graph.nodes.push(review);
  link(graph, decision.id, review.id, 'No');
  if (back) link(graph, review.id, back.id);
  return graph;
}

/** A "Contact support" step branching off the first decision (else the step before the finish). */
function supportGraph(base: LogicalGraph): LogicalGraph {
  const graph = copy(base);
  const taken = new Set(graph.nodes.map((n) => n.id));
  const end = finish(graph);
  const source = graph.nodes.find((n) => n.kind === 'decision')
    ?? graph.nodes.filter((n) => n.id !== end?.id).at(-1)
    ?? graph.nodes[0];
  const support: LogicalNode = { id: uniqueId('contact_support', taken), kind: 'step', label: 'Contact support' };
  graph.nodes.push(support);
  if (source) link(graph, source.id, support.id, 'Needs help');
  return graph;
}

/** Valid JSON that breaks the contract: an edge to a node that does not exist (fails as bad_output). */
function badGraph(base: LogicalGraph): LogicalGraph {
  const graph = copy(base);
  const from = graph.nodes[0]?.id ?? 'start';
  graph.edges.push({ from, to: 'ghost' });
  return graph;
}

/** Keywords of the default flow responder, in the order they are checked. */
const FLOW_KEYWORDS = ['bad graph', 'slow', 'busy', 'timeout', 'retry', 'support'] as const;

/** What the fake adapter knows about process maps; exported for unit and e2e tests. */
export const FLOW_FIXTURES = {
  /** The SSO example (the plan's saved block) as a logical graph. A copy each call. */
  sso: (): LogicalGraph => copy(SSO),
  /** `graph` (default: a copy of the SSO example without its failed branch) plus the retry branch. */
  retry: (graph?: LogicalGraph): LogicalGraph => retryGraph(graph ?? withoutRetry()),
  /** `graph` (default: the SSO example) plus a "Contact support" branch. */
  support: (graph?: LogicalGraph): LogicalGraph => supportGraph(graph ?? SSO),
  /** `graph` (default: the SSO example) plus a dangling edge. */
  badGraph: (graph?: LogicalGraph): LogicalGraph => badGraph(graph ?? SSO),
  keywords: FLOW_KEYWORDS,
};

/** The SSO example minus its failed branch: what "From steps" would give before the retry request. */
function withoutRetry(): LogicalGraph {
  return {
    nodes: SSO.nodes.filter((n) => n.id !== 'retry' && n.id !== 'ok').map((n) => ({ ...n })),
    edges: [{ from: 'join', to: 'mail' }, { from: 'mail', to: 'home' }],
  };
}

export interface FakeFlowRequest {
  feature: AiFlowFeature;
  instruction: string;
  /** The current graph (flowChange only), logical part. */
  graph?: LogicalGraph;
}

/** The default flow responder (see the header for the keywords). */
export function flowReply(request: FakeFlowRequest): FakeReply {
  const said = request.instruction.toLowerCase().replace(/\s+/g, ' ');
  const keyword = FLOW_KEYWORDS.find((k) => said.includes(k));
  const change = request.feature === 'flowChange';
  const json = (graph: unknown): FakeReply => ({ text: JSON.stringify(graph) });
  switch (keyword) {
    case 'bad graph':
      return json(badGraph(request.graph ?? SSO));
    case 'slow':
      return { text: JSON.stringify(change ? retryGraph(request.graph ?? SSO) : SSO), parts: 8, delayMs: 400 };
    case 'busy':
      return { error: 'busy' };
    case 'timeout':
      return { hang: true };
    case 'retry':
      return json(change ? retryGraph(request.graph ?? SSO) : SSO);
    case 'support':
      return json(supportGraph(request.graph ?? SSO));
    default:
      return change ? { error: 'demo_unmatched' } : json(SSO);
  }
}

/** `parts` and `delayMs` override the adapter's default chunking (the `slow` flow fixture). */
export type FakeReply = { text: string; parts?: number; delayMs?: number } | { error: AiErrorCode } | { hang: true };

export const DEMO_WRITING_ANSWERS = {
  draft: '## Verify access\n\n1. Open Settings.\n2. Select Sign in.',
  inline: 'Sign in',
  prerequisites: '## Before you begin\n\n- Test account\n- Tenant name',
  summary: 'Open Settings and select Sign in.',
};

export function recordedWriting(request: AiWritingRequest): FakeReply {
  const { instruction, context } = request;
  if (request.feature === 'summarize') {
    if (!instruction && !context.title && !request.context.outline.length && request.context.prose === DEMO_SUMMARY_PROSE) {
      return { text: DEMO_WRITING_ANSWERS.summary };
    }
  } else if (request.mode === 'inline') {
    if (instruction === 'insert securely') return { text: 'securely' };
    if (instruction === DEMO_INLINE_PROMPT) return { text: DEMO_WRITING_ANSWERS.inline };
  } else {
    if (instruction === DEMO_WRITING_PROMPT) return { text: DEMO_WRITING_ANSWERS.draft };
    if (instruction === DEMO_PREREQUISITES_PROMPT) return { text: DEMO_WRITING_ANSWERS.prerequisites };
  }
  return { error: 'demo_unmatched' };
}

export interface FakeAiOptions {
  /** Decide the reply for a selection. Default: the recorded demo answers. */
  respond?: (feature: AiTransformFeature, selection: string) => FakeReply | Promise<FakeReply>;
  /** Decide the reply for a process-map request. Default: `flowReply` (the keyword fixtures). */
  respondFlow?: (request: FakeFlowRequest) => FakeReply | Promise<FakeReply>;
  /** Test scripts may supply an abort-aware chunk iterator. */
  respondWriting?: (request: AiWritingRequest, signal: AbortSignal) => FakeReply | Promise<FakeReply> | AsyncIterable<AiChunk>;
  /** Pause between streamed chunks. Default 15 ms. */
  chunkDelayMs?: number;
  /** Merged over the demo status (eg `{ available: false, reason: 'not_installed' }`). */
  status?: Partial<AiStatus>;
}

const normalise = (text: string): string => text.replace(/\s+/g, ' ').trim();

function recorded(feature: AiTransformFeature, selection: string): FakeReply {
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
  private readonly respondFlow: NonNullable<FakeAiOptions['respondFlow']>;
  private readonly respondWriting: NonNullable<FakeAiOptions['respondWriting']>;
  private readonly chunkDelayMs: number;
  private readonly statusOverride: Partial<AiStatus>;
  private readonly hangers = new Set<AbortController>();
  private disposed = false;

  constructor(options: FakeAiOptions = {}) {
    this.respond = options.respond ?? recorded;
    this.respondFlow = options.respondFlow ?? flowReply;
    this.respondWriting = options.respondWriting ?? recordedWriting;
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
      const flow = parsed ? undefined : parseFlowMessage(req.user);
      const writing = parsed || flow ? undefined : parseWritingMessage(req.user);
      if (!parsed && !flow && !writing) throw new AiError('agent_failed', 'unreadable request');
      const reply = await (parsed ? this.respond(parsed.feature, parsed.selection)
        : flow ? this.respondFlow(flow) : this.respondWriting(writing!, signal));
      if (Symbol.asyncIterator in reply) {
        yield* reply;
        return;
      }
      throwIfAborted(signal);
      if ('error' in reply) throw new AiError(reply.error);
      if ('hang' in reply) {
        await this.hang(signal);
        return;
      }
      for (const [i, piece] of chunks(reply.text, reply.parts).entries()) {
        if (i > 0) await sleep(reply.delayMs ?? this.chunkDelayMs, signal);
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
