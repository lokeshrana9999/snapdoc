/**
 * The run state machine behind the AI review card, with no React and no DOM so it runs in Node tests.
 * `useAiReview` is a thin binding of this to React state and the Tiptap editor.
 *
 *   idle -> running -> ready | unchanged | failed        (start, retry)
 *   ready -> idle                                        (accept: one transaction; discard: none)
 *   any   -> stale                                       (the document changed under the run)
 *   any   -> idle                                        (cancel, close, dispose)
 *
 * Invariants:
 *  - There is at most one session. A new run, retry, cancel, close or dispose aborts the previous
 *    one first, and every late callback is dropped unless its runId is still current.
 *  - Nothing here edits the document except `accept()`, through `applyReplacement`, and only while
 *    `view.state.doc` is still the document the selection was captured from.
 *  - Discard, cancel and close make zero document edits: they only clear the decoration.
 */
import type { AiEvent, AiTransformFeature, AiRunRequest } from '@snapdoc/contracts';
import type { AiRunOutcome } from '../../ai';
import { applyReplacement, MSG_STALE, MSG_UNSAFE, prepareReplacement, type Prepared, type ReplacementTarget } from './replacement';
import { createCoalescer, frameScheduler, type FrameScheduler } from './frameScheduler';
import { captureSelection, type Captured } from './selection';
import { aiSuggestionKey, onSuggestionStale, type SuggestionMeta } from './suggestion';

export const FEATURE_LABEL: Record<AiTransformFeature, string> = {
  rewrite: 'Rewrite',
  shorten: 'Shorten',
  fix_grammar: 'Fix grammar',
  steps: 'Turn into steps',
};

export interface Anchor {
  from: number;
  to: number;
}

export type AiReviewState =
  | { phase: 'idle' }
  /** A message with nothing running (an ineligible selection). */
  | { phase: 'notice'; feature: AiTransformFeature; anchor: Anchor; message: string }
  | { phase: 'running'; feature: AiTransformFeature; runId: string; anchor: Anchor; preview: string }
  | {
      phase: 'ready';
      feature: AiTransformFeature;
      runId: string;
      anchor: Anchor;
      original: string;
      prepared: Prepared;
      model?: string;
      durationMs: number;
    }
  | { phase: 'unchanged'; feature: AiTransformFeature; anchor: Anchor }
  /** `invalid` and `error` outcomes; `canRetry` is false when a fresh run cannot help. */
  | { phase: 'failed'; feature: AiTransformFeature; anchor: Anchor; message: string; canRetry: boolean }
  | { phase: 'stale'; feature: AiTransformFeature; anchor: Anchor; message: string };

export const IDLE: AiReviewState = { phase: 'idle' };

export const MSG_GENERIC = 'AI could not finish. Try again.';
export const MSG_SIGN_IN = 'Sign in to Claude to continue.';
export const MSG_UNAVAILABLE = 'Claude CLI is not available.';

const ERROR_MESSAGES: Partial<Record<string, string>> = {
  timeout: 'Claude took too long. Try again.',
  busy: 'AI is busy. Try again in a moment.',
  rate_limited: 'AI is busy. Try again in a moment.',
  not_logged_in: MSG_SIGN_IN,
  not_installed: MSG_UNAVAILABLE,
  unavailable: MSG_UNAVAILABLE,
  bad_output: MSG_UNSAFE,
  interrupted: 'The response was interrupted. Try again.',
  isolation_failed: 'AI is unavailable because the agent configuration could not be verified.',
  demo_unmatched: 'This demo only knows its recorded example. Copy it from the AI demo chip.',
};
/** Codes where another run cannot help: the status chip, not Retry, is the way forward. */
const NO_RETRY = new Set(['demo_unmatched', 'isolation_failed', 'not_logged_in', 'not_installed', 'unavailable']);
/** Codes that mean the cached "AI is ready" is wrong: re-probe so the chip and toolbar follow. */
const REFRESH_STATUS = new Set(['not_logged_in', 'not_installed', 'unavailable']);

/** The card message for a failed outcome, or null when the run was canceled (close quietly). */
export function messageForError(code: string): string | null {
  if (code === 'canceled') return null;
  return ERROR_MESSAGES[code] ?? MSG_GENERIC;
}

/** The slice of the editor view the controller drives. */
export interface ReviewView extends ReplacementTarget {
  focus(): void;
}

export interface ReviewHost {
  readonly isDestroyed: boolean;
  /** The live view. Only read at the moment of a user action: before mount it is not usable. */
  readonly view: ReviewView;
}

export interface ReviewDeps {
  host: ReviewHost;
  run(req: AiRunRequest, opts: { signal: AbortSignal; onEvent?(e: AiEvent): void }): Promise<AiRunOutcome>;
  /** Re-probe AI availability (never throws). */
  refreshStatus(): void;
  /**
   * When a streamed delta may be announced to subscribers (default: once per animation frame, or
   * at once without a browser). `getState()` always has the latest preview; only the notification
   * is coalesced. Every other state change notifies at once and drops a pending announcement.
   */
  schedule?: FrameScheduler;
}

interface Session {
  runId: string;
  captured: Captured;
  controller: AbortController | null;
}

export interface ReviewController {
  getState(): AiReviewState;
  subscribe(listener: (state: AiReviewState) => void): () => void;
  start(feature: AiTransformFeature): void;
  accept(): void;
  retry(): void;
  /** Cancel a run, discard a suggestion or dismiss a message. Zero document edits. */
  dismiss(): void;
  /** A document edit happened: messages not tied to a run go away. */
  noteEdit(): void;
  /** Abort and clear. The controller stays usable (React strict mode re-runs effects). */
  dispose(): void;
}

export function createReviewController(deps: ReviewDeps): ReviewController {
  const { host } = deps;
  let state: AiReviewState = IDLE;
  let session: Session | null = null;
  let counter = 0;
  let unsubscribeStale: (() => void) | null = null;
  const listeners = new Set<(s: AiReviewState) => void>();

  const emit = (): void => {
    const current = state;
    for (const listener of listeners) listener(current);
  };
  const previews = createCoalescer(deps.schedule ?? frameScheduler, emit);

  const setState = (next: AiReviewState): void => {
    previews.drop();
    state = next;
    emit();
  };

  /** A streamed delta: the state is current now, subscribers hear of it at most once per frame. */
  const setPreview = (next: AiReviewState): void => {
    state = next;
    previews.request();
  };

  const alive = (): boolean => !host.isDestroyed;

  const dispatchMeta = (meta: SuggestionMeta): void => {
    if (!alive()) return;
    try {
      const { view } = host;
      view.dispatch(view.state.tr.setMeta(aiSuggestionKey, meta));
    } catch {
      /* the view went away: there is no decoration left to clear */
    }
  };

  /** Remove the highlight, only when there is one (a meta-only dispatch otherwise is wasted work). */
  const clearDecoration = (): void => {
    if (!alive()) return;
    try {
      if (aiSuggestionKey.getState(host.view.state)?.range) dispatchMeta({ type: 'clear' });
    } catch {
      /* not mounted */
    }
  };

  /** Abort and forget the session; optionally drop the highlight too. */
  const retire = (clear: boolean): void => {
    const current = session;
    session = null;
    current?.controller?.abort();
    if (clear) clearDecoration();
  };

  const markStale = (feature: AiTransformFeature, anchor: Anchor, clear: boolean): void => {
    retire(clear);
    setState({ phase: 'stale', feature, anchor, message: MSG_STALE });
  };

  const refocus = (): void => {
    if (alive()) host.view.focus();
  };

  function finish(current: Session, outcome: AiRunOutcome): void {
    if (!alive()) return;
    const { captured } = current;
    const { feature } = captured;
    const anchor: Anchor = { from: captured.from, to: captured.to };
    if (outcome.type === 'error') {
      const message = messageForError(outcome.code);
      if (message === null) {
        retire(true);
        setState(IDLE);
        return;
      }
      if (REFRESH_STATUS.has(outcome.code)) deps.refreshStatus();
      setState({ phase: 'failed', feature, anchor, message, canRetry: !NO_RETRY.has(outcome.code) });
      return;
    }
    const { view } = host;
    if (view.state.doc !== captured.doc) {
      markStale(feature, anchor, true);
      return;
    }
    let prepared: ReturnType<typeof prepareReplacement>;
    try {
      prepared = prepareReplacement(view.state, captured, outcome.text);
    } catch {
      prepared = { invalid: MSG_UNSAFE };
    }
    if ('unchanged' in prepared) setState({ phase: 'unchanged', feature, anchor });
    else if ('invalid' in prepared) setState({ phase: 'failed', feature, anchor, message: prepared.invalid, canRetry: true });
    else {
      setState({
        phase: 'ready',
        feature,
        runId: current.runId,
        anchor,
        original: captured.text,
        prepared,
        model: outcome.model,
        durationMs: outcome.durationMs,
      });
    }
  }

  function launch(captured: Captured): void {
    if (!alive()) return;
    retire(false);
    const runId = String(++counter);
    const controller = new AbortController();
    const current: Session = { runId, captured, controller };
    session = current;
    const { feature } = captured;
    const anchor: Anchor = { from: captured.from, to: captured.to };

    // The plugin reports a document change under this view; register on the live view each run.
    unsubscribeStale?.();
    unsubscribeStale = onSuggestionStale(host.view, (staleRunId) => {
      if (session?.runId === staleRunId) markStale(feature, anchor, false);
    });

    dispatchMeta({ type: 'set', runId, from: captured.from, to: captured.to });
    setState({ phase: 'running', feature, runId, anchor, preview: '' });

    const request: AiRunRequest = { feature, selection: captured.text };
    void deps
      .run(request, {
        signal: controller.signal,
        onEvent: (event) => {
          if (event.type !== 'delta' || session?.runId !== runId) return;
          if (state.phase === 'running' && state.runId === runId) setPreview({ ...state, preview: state.preview + event.text });
        },
      })
      .then((outcome) => {
        if (session?.runId !== runId || controller.signal.aborted) return;
        current.controller = null;
        finish(current, outcome);
      });
  }

  return {
    getState: () => state,

    subscribe(listener) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },

    start(feature) {
      if (!alive()) return;
      const { view } = host;
      const captured = captureSelection(view.state, feature);
      if ('ineligible' in captured) {
        retire(true);
        const { from, to } = view.state.selection;
        setState({ phase: 'notice', feature, anchor: { from, to }, message: captured.ineligible });
        return;
      }
      launch(captured);
    },

    accept() {
      const s = state;
      const current = session;
      if (!alive() || s.phase !== 'ready' || !current || current.runId !== s.runId) return;
      const { view } = host;
      if (view.state.doc !== current.captured.doc) {
        markStale(s.feature, s.anchor, true);
        return;
      }
      session = null;
      try {
        // One document change; the plugin treats it as its own and clears the decoration with it.
        if (!applyReplacement(view, s.prepared, current.captured)) {
          markStale(s.feature, s.anchor, true);
          return;
        }
      } catch {
        clearDecoration();
        setState({ phase: 'failed', feature: s.feature, anchor: s.anchor, message: MSG_UNSAFE, canRetry: false });
        return;
      }
      setState(IDLE);
      refocus();
    },

    retry() {
      const s = state;
      const current = session;
      if (!alive() || !current) return;
      if (s.phase !== 'ready' && s.phase !== 'failed' && s.phase !== 'unchanged') return;
      if (host.view.state.doc !== current.captured.doc) {
        markStale(s.feature, s.anchor, true);
        return;
      }
      launch(current.captured);
      // The button that was clicked is gone: keep focus where Esc still reaches the card.
      refocus();
    },

    dismiss() {
      retire(true);
      setState(IDLE);
      refocus();
    },

    noteEdit() {
      if (state.phase === 'notice') setState(IDLE);
    },

    dispose() {
      unsubscribeStale?.();
      unsubscribeStale = null;
      retire(true);
      previews.drop();
      state = IDLE;
    },
  };
}
