/**
 * The run state machine behind the process-map review, with no React and no DOM so it runs in
 * Node tests. `FlowReview.tsx` is a thin binding of this to React state. Same semantics as the
 * text review (`editor/ai/reviewController.ts`): one session, runId guards, abort on a new run.
 *
 *   idle -> running -> ready | failed | closed          (start, retry)
 *   running | ready -> stale                            (markStale: the map changed under the run)
 *   any -> idle                                         (cancel, dispose)
 *
 * Invariants:
 *  - At most one session. A new start, retry, cancel or dispose aborts the previous run first,
 *    and every late callback is dropped unless its runId is still current.
 *  - Streamed deltas are a progress hint only: they move a character count and are never parsed.
 *    The authoritative `result.text` is the only thing that becomes a proposal.
 *  - Nothing here touches the document. `accept()` hands the proposed graph to the caller, once.
 *    Cancel, discard and dispose make zero edits.
 */
import type { AiEvent, AiRunRequest } from '@snapdoc/contracts';
import {
  describeDiff, diffGraphs, parse, parseLogical, placeLogical,
  type FlowGraph, type GraphDiff,
} from '@snapdoc/flow';
import type { AiRunOutcome } from '../../ai';
import { createCoalescer, intervalScheduler, type FrameScheduler } from '../ai/frameScheduler';
import { messageForError } from '../ai/reviewController';

/** How often the "N characters received" count may reach React while a map streams in. */
export const PROGRESS_INTERVAL_MS = 100;
const progressScheduler = intervalScheduler(PROGRESS_INTERVAL_MS);

export type FlowReviewMode = 'generate' | 'change';

export interface FlowReviewRequest {
  mode: FlowReviewMode;
  /** The graph being changed (`change`), or null (`generate`). */
  current: FlowGraph | null;
  instruction: string;
}

export type FlowReviewState =
  | { phase: 'idle' }
  /** `preview` is the number of streamed characters so far, nothing else. */
  | { phase: 'running'; runId: string; preview: number }
  | {
      phase: 'ready';
      runId: string;
      proposed: FlowGraph;
      diff: GraphDiff;
      summary: string;
      model?: string;
      /** Wall time from start to result, in ms (from the injected clock). */
      elapsedMs: number;
      /** True once `accept()` has handed the graph out; it never hands it out twice. */
      accepted: boolean;
    }
  | { phase: 'failed'; message: string; canRetry: boolean }
  | { phase: 'stale'; message: string }
  /** The run ended as canceled without the user asking (close quietly). */
  | { phase: 'closed' };

export const MSG_NOT_A_MAP = 'The AI answer was not a valid map. Try again.';
export const MSG_NO_CHANGES = 'No changes suggested';
export const MSG_STALE_MAP = 'The map changed while AI was working.';
export const MSG_NOTHING_TO_CHANGE = 'There is no map to change.';
export const MSG_LIVE_UNREADABLE = 'The map no longer reads as a valid diagram. Discard this and fix it in Source.';

/** Codes where another run cannot help: the status chip, not Retry, is the way forward. */
const NO_RETRY = new Set(['demo_unmatched', 'isolation_failed', 'not_logged_in', 'not_installed', 'unavailable']);

export interface FlowReviewDeps {
  run(req: AiRunRequest, opts: { signal: AbortSignal; onEvent?(e: AiEvent): void }): Promise<AiRunOutcome>;
  /** Clock for `elapsedMs`; tests pass a fake. */
  now?(): number;
  /**
   * When a progress count may be announced (default: every 100 ms in a browser, at once without
   * one). `getState()` has the latest count; only the notification is coalesced. Any other state
   * change notifies at once and drops a waiting announcement.
   */
  schedule?: FrameScheduler;
}

export interface FlowReviewController {
  getState(): FlowReviewState;
  subscribe(listener: (state: FlowReviewState) => void): () => void;
  /** Begin a run (aborting any earlier one). */
  start(request: FlowReviewRequest): void;
  /** Rerun the same request. */
  retry(): void;
  /** The map changed under the run or the proposal: ready and running become stale. */
  markStale(): void;
  /** The proposed graph, exactly once while ready; null otherwise and on every later call. */
  accept(): FlowGraph | null;
  /** Abort and forget. Zero document edits. */
  cancel(): void;
  /** Abort and clear. The controller stays usable (React strict mode re-runs effects). */
  dispose(): void;
}

/** The request body the server expects for a review. */
export function buildRequest(request: FlowReviewRequest): AiRunRequest | null {
  const instruction = request.instruction.trim();
  if (request.mode === 'generate') return { feature: 'flowGenerate', instruction };
  if (!request.current) return null;
  return { feature: 'flowChange', instruction, graph: request.current as unknown as Record<string, unknown> };
}

/** Parse the live source for a stale Retry. Never throws. */
export function graphFromLive(source: string): { ok: true; graph: FlowGraph } | { ok: false; message: string } {
  try {
    const result = parse(source);
    return result.ok ? { ok: true, graph: result.graph } : { ok: false, message: MSG_LIVE_UNREADABLE };
  } catch {
    return { ok: false, message: MSG_LIVE_UNREADABLE };
  }
}

const noDifferences = (diff: GraphDiff): boolean =>
  !diff.addedNodes.length && !diff.removedNodes.length && !diff.changedNodes.length &&
  !diff.addedEdges.length && !diff.removedEdges.length && !diff.changedEdges.length;

export function createFlowReviewController(deps: FlowReviewDeps): FlowReviewController {
  const now = deps.now ?? Date.now;
  let state: FlowReviewState = { phase: 'idle' };
  let request: FlowReviewRequest | null = null;
  let session: { runId: string; controller: AbortController; startedAt: number } | null = null;
  let counter = 0;
  const listeners = new Set<(s: FlowReviewState) => void>();

  const emit = (): void => {
    const current = state;
    for (const listener of listeners) listener(current);
  };
  const progress = createCoalescer(deps.schedule ?? progressScheduler, emit);

  const setState = (next: FlowReviewState): void => {
    progress.drop();
    state = next;
    emit();
  };

  /** Abort and forget the session: its late callbacks no longer match. */
  const retire = (): void => {
    const current = session;
    session = null;
    current?.controller.abort();
  };

  function finish(req: FlowReviewRequest, runId: string, startedAt: number, outcome: AiRunOutcome): void {
    if (outcome.type === 'error') {
      const message = messageForError(outcome.code);
      if (message === null) {
        session = null;
        setState({ phase: 'closed' });
        return;
      }
      setState({ phase: 'failed', message, canRetry: !NO_RETRY.has(outcome.code) });
      return;
    }
    const logical = parseLogical(outcome.text);
    const placed = logical.ok ? placeLogical(logical.graph, req.current) : null;
    if (!placed?.ok || placed.graph.nodes.length === 0) {
      setState({ phase: 'failed', message: MSG_NOT_A_MAP, canRetry: true });
      return;
    }
    const proposed = placed.graph;
    const diff = diffGraphs(req.current, proposed);
    if (req.mode === 'change' && noDifferences(diff)) {
      setState({ phase: 'failed', message: MSG_NO_CHANGES, canRetry: false });
      return;
    }
    setState({
      phase: 'ready',
      runId,
      proposed,
      diff,
      summary: describeDiff(diff),
      ...(outcome.model === undefined ? {} : { model: outcome.model }),
      elapsedMs: Math.max(0, now() - startedAt),
      accepted: false,
    });
  }

  function launch(req: FlowReviewRequest): void {
    retire();
    request = req;
    const body = buildRequest(req);
    if (!body) {
      setState({ phase: 'failed', message: MSG_NOTHING_TO_CHANGE, canRetry: false });
      return;
    }
    const runId = String(++counter);
    const controller = new AbortController();
    const startedAt = now();
    const current = { runId, controller, startedAt };
    session = current;
    setState({ phase: 'running', runId, preview: 0 });

    const live = (): boolean => session === current && !controller.signal.aborted;
    void deps
      .run(body, {
        signal: controller.signal,
        onEvent: (event) => {
          // Deltas only move the count: never parsed, never applied.
          if (event.type !== 'delta' || !live()) return;
          if (state.phase === 'running' && state.runId === runId) {
            state = { ...state, preview: state.preview + event.text.length };
            progress.request();
          }
        },
      })
      .then(
        (outcome) => {
          if (!live()) return;
          finish(req, runId, startedAt, outcome);
        },
        () => {
          if (!live()) return;
          setState({ phase: 'failed', message: messageForError('interrupted') ?? '', canRetry: true });
        },
      );
  }

  return {
    getState: () => state,

    subscribe(listener) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },

    start(req) {
      launch(req);
    },

    retry() {
      if (request) launch(request);
    },

    markStale() {
      if (state.phase !== 'ready' && state.phase !== 'running') return;
      retire();
      setState({ phase: 'stale', message: MSG_STALE_MAP });
    },

    accept() {
      if (state.phase !== 'ready' || state.accepted) return null;
      const { proposed } = state;
      state = { ...state, accepted: true };
      emit();
      return proposed;
    },

    cancel() {
      retire();
      setState({ phase: 'idle' });
    },

    dispose() {
      retire();
      progress.drop();
      state = { phase: 'idle' };
    },
  };
}
