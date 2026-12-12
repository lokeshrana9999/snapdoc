// @vitest-environment node
/**
 * The flow review lifecycle without React or a DOM: a `run` the test resolves by hand, like the
 * text review's controller tests.
 */
import type { AiEvent, AiRunRequest } from '@snapdoc/contracts';
import { describeDiff, diffGraphs, parse, serialize, type FlowGraph } from '@snapdoc/flow';
import { describe, expect, it } from 'vitest';
import type { AiRunOutcome } from '../../ai';
import {
  buildRequest, createFlowReviewController, graphFromLive,
  MSG_LIVE_UNREADABLE, MSG_NO_CHANGES, MSG_NOT_A_MAP, MSG_STALE_MAP,
  type FlowReviewRequest, type FlowReviewState,
} from './flowReviewController';

interface Call {
  req: AiRunRequest;
  signal: AbortSignal;
  onEvent?(e: AiEvent): void;
  resolve(outcome: AiRunOutcome): void;
}

function setup() {
  const calls: Call[] = [];
  let clock = 1000;
  const run = (req: AiRunRequest, opts: { signal: AbortSignal; onEvent?(e: AiEvent): void }) =>
    new Promise<AiRunOutcome>((resolve) => {
      calls.push({ req, signal: opts.signal, onEvent: opts.onEvent, resolve });
      // Like the real client: an abort settles the call as `canceled`.
      opts.signal.addEventListener('abort', () => resolve({ type: 'error', code: 'canceled' }), { once: true });
    });
  const controller = createFlowReviewController({ run, now: () => clock });
  const seen: FlowReviewState[] = [];
  controller.subscribe((s) => seen.push(s));
  return { calls, controller, seen, tick: (ms: number) => { clock += ms; } };
}

const flush = () => new Promise<void>((resolve) => setTimeout(resolve, 0));
const ok = (text: string | object): AiRunOutcome => ({
  type: 'result',
  text: typeof text === 'string' ? text : JSON.stringify(text),
  durationMs: 900,
  model: 'haiku',
});
const failure = (code: string): AiRunOutcome => ({ type: 'error', code } as AiRunOutcome);

const CURRENT: FlowGraph = {
  v: 1,
  nodes: [
    { id: 'start', kind: 'start', label: 'Request', x: 100, y: 80 },
    { id: 'review', kind: 'step', label: 'Review', x: 500, y: 240 },
    { id: 'done', kind: 'end', label: 'Done', x: 700, y: 400 },
  ],
  edges: [{ from: 'start', to: 'review' }, { from: 'review', to: 'done' }],
};

/** `CURRENT` plus a new decision between review and done (a logical answer: no coordinates). */
const CHANGED_ANSWER = {
  nodes: [
    { id: 'start', kind: 'start', label: 'Request' },
    { id: 'review', kind: 'step', label: 'Review' },
    { id: 'check', kind: 'decision', label: 'Approved?' },
    { id: 'done', kind: 'end', label: 'Done' },
  ],
  edges: [
    { from: 'start', to: 'review' },
    { from: 'review', to: 'check' },
    { from: 'check', to: 'done', label: 'yes' },
  ],
};

const GENERATE_ANSWER = {
  nodes: [
    { id: 'a', kind: 'start', label: 'Order placed' },
    { id: 'b', kind: 'step', label: 'Pack' },
    { id: 'c', kind: 'end', label: 'Shipped' },
  ],
  edges: [{ from: 'a', to: 'b' }, { from: 'b', to: 'c' }],
};

const change = (instruction = 'add an approval check'): FlowReviewRequest => ({ mode: 'change', current: CURRENT, instruction });
const generate = (instruction = 'order flow'): FlowReviewRequest => ({ mode: 'generate', current: null, instruction });

describe('flow review controller: requests', () => {
  it('generate sends only the feature and the instruction', () => {
    const { controller, calls } = setup();
    controller.start(generate('  an order flow '));
    expect(calls).toHaveLength(1);
    expect(calls[0]?.req).toEqual({ feature: 'flowGenerate', instruction: 'an order flow' });
    expect(controller.getState()).toMatchObject({ phase: 'running', preview: 0 });
  });

  it('change sends the instruction with the current graph', () => {
    const { controller, calls } = setup();
    controller.start(change());
    expect(calls[0]?.req).toEqual({ feature: 'flowChange', instruction: 'add an approval check', graph: CURRENT });
  });

  it('change without a current map fails without a request', () => {
    expect(buildRequest({ mode: 'change', current: null, instruction: 'x' })).toBeNull();
    const { controller, calls } = setup();
    controller.start({ mode: 'change', current: null, instruction: 'x' });
    expect(calls).toHaveLength(0);
    expect(controller.getState()).toMatchObject({ phase: 'failed', canRetry: false });
  });
});

describe('flow review controller: results', () => {
  it('generate: a valid answer is ready with every node added', async () => {
    const { controller, calls, tick } = setup();
    controller.start(generate());
    tick(2500);
    calls[0]?.resolve(ok(GENERATE_ANSWER));
    await flush();
    const state = controller.getState();
    expect(state.phase).toBe('ready');
    if (state.phase !== 'ready') return;
    expect(state.proposed.nodes.map((n) => n.id)).toEqual(['a', 'b', 'c']);
    // New nodes take the first vacant cells in reading order, in array order.
    expect(state.proposed.nodes.map((n) => [n.x, n.y])).toEqual([[100, 80], [300, 80], [500, 80]]);
    expect(state.diff.addedNodes).toEqual(['a', 'b', 'c']);
    expect(state.diff.removedNodes).toEqual([]);
    expect(state.summary).toBe(describeDiff(diffGraphs(null, state.proposed)));
    expect(state.summary).toContain('3 steps added');
    expect(state.model).toBe('haiku');
    expect(state.elapsedMs).toBe(2500);
    expect(state.accepted).toBe(false);
    // The proposal serialises to a document the editor would accept.
    expect(parse(serialize(state.proposed)).ok).toBe(true);
  });

  it('change: surviving ids keep their cells and new nodes take vacant cells', async () => {
    const { controller, calls } = setup();
    controller.start(change());
    calls[0]?.resolve(ok(CHANGED_ANSWER));
    await flush();
    const state = controller.getState();
    expect(state.phase).toBe('ready');
    if (state.phase !== 'ready') return;
    const at = (id: string) => state.proposed.nodes.find((n) => n.id === id);
    for (const old of CURRENT.nodes) expect([at(old.id)?.x, at(old.id)?.y]).toEqual([old.x, old.y]);
    const added = at('check');
    expect(added).toBeDefined();
    const occupied = new Set(CURRENT.nodes.map((n) => `${n.x},${n.y}`));
    expect(occupied.has(`${added?.x},${added?.y}`)).toBe(false);
    // First vacant cell in reading order (row by row), skipping the occupied ones.
    expect([added?.x, added?.y]).toEqual([300, 80]);
    expect(state.diff).toMatchObject({ addedNodes: ['check'], removedNodes: [], changedNodes: [], removedEdges: ['review>done'] });
    expect(state.diff.addedEdges).toEqual(['review>check', 'check>done']);
    expect(state.summary).toBe(describeDiff(state.diff));
  });

  it('change: several new nodes are placed in array order', async () => {
    const { controller, calls } = setup();
    controller.start(change());
    calls[0]?.resolve(ok({
      nodes: [
        ...CHANGED_ANSWER.nodes,
        { id: 'retry', kind: 'step', label: 'Retry' },
        { id: 'escalate', kind: 'step', label: 'Escalate' },
      ],
      edges: CHANGED_ANSWER.edges,
    }));
    await flush();
    const state = controller.getState();
    if (state.phase !== 'ready') throw new Error(`not ready: ${state.phase}`);
    const cells = ['check', 'retry', 'escalate'].map((id) => state.proposed.nodes.find((n) => n.id === id)).map((n) => [n?.x, n?.y]);
    expect(cells).toEqual([[300, 80], [500, 80], [700, 80]]);
  });

  it('bad JSON is a retryable failure', async () => {
    const { controller, calls } = setup();
    controller.start(change());
    calls[0]?.resolve(ok('Sure! Here is the map you asked for.'));
    await flush();
    expect(controller.getState()).toEqual({ phase: 'failed', message: MSG_NOT_A_MAP, canRetry: true });
  });

  it('JSON that is not a graph is a retryable failure', async () => {
    const { controller, calls } = setup();
    controller.start(generate());
    calls[0]?.resolve(ok({ nodes: [{ id: 'a', kind: 'wizard', label: 'x' }], edges: [] }));
    await flush();
    expect(controller.getState()).toEqual({ phase: 'failed', message: MSG_NOT_A_MAP, canRetry: true });
  });

  it('a graph with coordinates, an unknown edge end or no nodes is refused', async () => {
    for (const answer of [
      { nodes: [{ id: 'a', kind: 'start', label: 'x', x: 100, y: 80 }], edges: [] },
      { nodes: [{ id: 'a', kind: 'start', label: 'x' }], edges: [{ from: 'a', to: 'ghost' }] },
      { nodes: [], edges: [] },
    ]) {
      const { controller, calls } = setup();
      controller.start(generate());
      calls[0]?.resolve(ok(answer));
      await flush();
      expect(controller.getState()).toMatchObject({ phase: 'failed', message: MSG_NOT_A_MAP, canRetry: true });
    }
  });

  it('a change with zero differences says so and offers no retry', async () => {
    const { controller, calls } = setup();
    controller.start(change());
    calls[0]?.resolve(ok({
      nodes: CURRENT.nodes.map(({ id, kind, label }) => ({ id, kind, label })),
      edges: CURRENT.edges,
    }));
    await flush();
    expect(controller.getState()).toEqual({ phase: 'failed', message: MSG_NO_CHANGES, canRetry: false });
  });

  it('a generate that matches nothing is still a proposal (there is no original)', async () => {
    const { controller, calls } = setup();
    controller.start(generate());
    calls[0]?.resolve(ok(GENERATE_ANSWER));
    await flush();
    expect(controller.getState().phase).toBe('ready');
  });
});

describe('flow review controller: errors', () => {
  it.each([
    ['busy', 'AI is busy. Try again in a moment.', true],
    ['rate_limited', 'AI is busy. Try again in a moment.', true],
    ['timeout', 'Claude took too long. Try again.', true],
    ['interrupted', 'The response was interrupted. Try again.', true],
    ['not_logged_in', 'Sign in to Claude to continue.', false],
    ['unavailable', 'Claude CLI is not available.', false],
    ['http_error', 'AI could not finish. Try again.', true],
  ])('%s maps to its message', async (code, message, canRetry) => {
    const { controller, calls } = setup();
    controller.start(change());
    calls[0]?.resolve(failure(code));
    await flush();
    expect(controller.getState()).toEqual({ phase: 'failed', message, canRetry });
  });

  it('a canceled outcome the user did not ask for closes quietly', async () => {
    const { controller, calls } = setup();
    controller.start(change());
    calls[0]?.resolve(failure('canceled'));
    await flush();
    expect(controller.getState()).toEqual({ phase: 'closed' });
  });

  it('a run that rejects is a retryable failure, not an unhandled rejection', async () => {
    const controller = createFlowReviewController({ run: () => Promise.reject(new Error('boom')) });
    controller.start(change());
    await flush();
    expect(controller.getState()).toMatchObject({ phase: 'failed', canRetry: true });
  });
});

describe('flow review controller: streaming', () => {
  it('deltas only move the character count and are never parsed', async () => {
    const { controller, calls, seen } = setup();
    controller.start(generate());
    const before = seen.length;
    // A delta that is a complete valid graph must still not become a proposal.
    calls[0]?.onEvent?.({ type: 'delta', text: JSON.stringify(GENERATE_ANSWER) });
    calls[0]?.onEvent?.({ type: 'delta', text: '12345' });
    const state = controller.getState();
    expect(state.phase).toBe('running');
    expect(state).toMatchObject({ preview: JSON.stringify(GENERATE_ANSWER).length + 5 });
    expect(Object.keys(state).sort()).toEqual(['phase', 'preview', 'runId']);
    for (const s of seen.slice(before)) expect(s.phase).toBe('running');
    // Only the final result decides.
    calls[0]?.resolve(ok('not json'));
    await flush();
    expect(controller.getState()).toMatchObject({ phase: 'failed', message: MSG_NOT_A_MAP });
  });

  it('non-delta events and deltas after the run ended change nothing', async () => {
    const { controller, calls } = setup();
    controller.start(generate());
    calls[0]?.onEvent?.({ type: 'meta', runId: 'r1', provider: 'fake' });
    expect(controller.getState()).toMatchObject({ phase: 'running', preview: 0 });
    calls[0]?.resolve(ok(GENERATE_ANSWER));
    await flush();
    const ready = controller.getState();
    calls[0]?.onEvent?.({ type: 'delta', text: 'late' });
    expect(controller.getState()).toBe(ready);
  });
});

describe('flow review controller: retry, cancel, stale, accept', () => {
  it('retry reruns the same request and aborts the previous run', async () => {
    const { controller, calls } = setup();
    controller.start(change('add a check'));
    calls[0]?.resolve(failure('busy'));
    await flush();
    controller.retry();
    expect(calls).toHaveLength(2);
    expect(calls[1]?.req).toEqual(calls[0]?.req);
    expect(controller.getState()).toMatchObject({ phase: 'running', preview: 0 });
    calls[1]?.resolve(ok(CHANGED_ANSWER));
    await flush();
    expect(controller.getState().phase).toBe('ready');
  });

  it('retry from ready replaces the proposal with a fresh run', async () => {
    const { controller, calls } = setup();
    controller.start(change());
    calls[0]?.resolve(ok(CHANGED_ANSWER));
    await flush();
    controller.retry();
    expect(controller.getState().phase).toBe('running');
    expect(controller.accept()).toBeNull();
  });

  it('retry before any start does nothing', () => {
    const { controller, calls } = setup();
    controller.retry();
    expect(calls).toHaveLength(0);
    expect(controller.getState()).toEqual({ phase: 'idle' });
  });

  it('cancel aborts the run, ends idle and drops the late result', async () => {
    const { controller, calls } = setup();
    controller.start(change());
    controller.cancel();
    expect(calls[0]?.signal.aborted).toBe(true);
    expect(controller.getState()).toEqual({ phase: 'idle' });
    calls[0]?.resolve(ok(CHANGED_ANSWER));
    await flush();
    expect(controller.getState()).toEqual({ phase: 'idle' });
    expect(controller.accept()).toBeNull();
  });

  it('dispose aborts and leaves the controller reusable', async () => {
    const { controller, calls } = setup();
    controller.start(change());
    controller.dispose();
    expect(calls[0]?.signal.aborted).toBe(true);
    expect(controller.getState()).toEqual({ phase: 'idle' });
    controller.start(change());
    calls[1]?.resolve(ok(CHANGED_ANSWER));
    await flush();
    expect(controller.getState().phase).toBe('ready');
  });

  it('markStale moves a ready proposal to stale and accept is then impossible', async () => {
    const { controller, calls } = setup();
    controller.start(change());
    calls[0]?.resolve(ok(CHANGED_ANSWER));
    await flush();
    controller.markStale();
    expect(controller.getState()).toEqual({ phase: 'stale', message: MSG_STALE_MAP });
    expect(controller.accept()).toBeNull();
  });

  it('markStale during a run aborts it and drops the result', async () => {
    const { controller, calls } = setup();
    controller.start(change());
    controller.markStale();
    expect(calls[0]?.signal.aborted).toBe(true);
    calls[0]?.resolve(ok(CHANGED_ANSWER));
    await flush();
    expect(controller.getState()).toMatchObject({ phase: 'stale' });
  });

  it('markStale leaves failed, idle and closed states alone', async () => {
    const { controller, calls } = setup();
    controller.markStale();
    expect(controller.getState()).toEqual({ phase: 'idle' });
    controller.start(change());
    calls[0]?.resolve(failure('busy'));
    await flush();
    controller.markStale();
    expect(controller.getState().phase).toBe('failed');
  });

  it('accept hands the proposal out exactly once', async () => {
    const { controller, calls } = setup();
    controller.start(change());
    expect(controller.accept()).toBeNull();
    calls[0]?.resolve(ok(CHANGED_ANSWER));
    await flush();
    const state = controller.getState();
    if (state.phase !== 'ready') throw new Error('not ready');
    const first = controller.accept();
    expect(first).toBe(state.proposed);
    expect(controller.accept()).toBeNull();
    expect(controller.getState()).toMatchObject({ phase: 'ready', accepted: true });
  });

  it('a result after a newer start is ignored', async () => {
    const { controller, calls } = setup();
    controller.start(change('first'));
    controller.start(change('second'));
    expect(calls[0]?.signal.aborted).toBe(true);
    // The first run resolves late with a valid answer: it must not become the proposal.
    calls[0]?.resolve(ok(CHANGED_ANSWER));
    await flush();
    expect(controller.getState()).toMatchObject({ phase: 'running' });
    // Nor may its deltas move the second run's count.
    calls[0]?.onEvent?.({ type: 'delta', text: 'stale text' });
    expect(controller.getState()).toMatchObject({ phase: 'running', preview: 0 });
    calls[1]?.resolve(ok(GENERATE_ANSWER));
    await flush();
    const state = controller.getState();
    expect(state.phase).toBe('ready');
    if (state.phase === 'ready') expect(state.proposed.nodes.map((n) => n.id)).toEqual(['a', 'b', 'c']);
  });

  it('a rapid start / cancel / start / accept cycle leaves exactly one result', async () => {
    const { controller, calls, seen } = setup();
    controller.start(change('one'));
    controller.cancel();
    controller.start(change('two'));
    calls[0]?.resolve(ok(CHANGED_ANSWER));
    calls[1]?.resolve(ok(CHANGED_ANSWER));
    await flush();
    const readyStates = seen.filter((s) => s.phase === 'ready');
    expect(readyStates).toHaveLength(1);
    expect(calls[0]?.signal.aborted).toBe(true);
    expect(calls[1]?.signal.aborted).toBe(false);
    const accepted = controller.accept();
    expect(accepted).not.toBeNull();
    expect(controller.accept()).toBeNull();
    expect(accepted?.nodes.map((n) => n.id)).toEqual(['start', 'review', 'check', 'done']);
  });

  it('notifies subscribers and stops after unsubscribe', async () => {
    const { controller, calls } = setup();
    const heard: string[] = [];
    const off = controller.subscribe((s) => heard.push(s.phase));
    controller.start(change());
    off();
    calls[0]?.resolve(ok(CHANGED_ANSWER));
    await flush();
    expect(heard).toEqual(['running']);
  });
});

describe('graphFromLive', () => {
  it('parses a valid live source', () => {
    const result = graphFromLive(serialize(CURRENT));
    expect(result.ok).toBe(true);
  });

  it('says so when the live source does not parse', () => {
    expect(graphFromLive('{ not json')).toEqual({ ok: false, message: MSG_LIVE_UNREADABLE });
    expect(graphFromLive('')).toEqual({ ok: false, message: MSG_LIVE_UNREADABLE });
  });
});
