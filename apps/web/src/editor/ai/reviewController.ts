/**
 * The run state machine behind the AI review card, with no React and no DOM so it runs in Node tests.
 * `useAiReview` is a thin binding of this to React state and the Tiptap editor.
 *
 * Writing captures an insertion site before composition. Transforms capture an explicit selection
 * and start immediately. Both keep the captured document identity through retry and review.
 *
 * Invariants:
 *  - There is at most one session. A new run, retry, cancel, close or dispose aborts the previous
 *    one first, and every late callback is dropped unless its runId is still current.
 *  - Only `accept()` edits the document, through the checked insertion or replacement.
 *  - Discard, cancel and close make zero document edits: they only clear the decoration.
 */
import { isWritingRequest, writingMode, type AiEvent, type AiFeature, type AiTransformFeature, type AiRunRequest, type AiWritingMode } from '@snapdoc/contracts';
import { TextSelection } from '@tiptap/pm/state';
import type { AiRunOutcome } from '../../ai';
import { perfCount } from '../../perf';
import { applyInsertion, INSERT_STALE, INSERT_UNSAFE, prepareInsertionAsync, type PreparedInsertion } from './insertion';
import { applyReplacement, MSG_STALE, MSG_UNSAFE, prepareReplacement, type Prepared, type ReplacementTarget } from './replacement';
import { createCoalescer, frameScheduler, type FrameScheduler } from './frameScheduler';
import { captureSelection, type Captured } from './selection';
import { aiSuggestionKey, onSuggestionStale, type SuggestionMeta } from './suggestion';
import { captureWritingSite, projectSummary, projectWriting, summaryRequest, writeRequest, WRITING_SITE_REASON,
  type SummaryProjection, type WriteProjection, type WritingSite } from './writingContext';

export const FEATURE_LABEL: Record<AiFeature, string> = {
  rewrite: 'Rewrite',
  shorten: 'Shorten',
  fix_grammar: 'Fix grammar',
  steps: 'Turn into steps',
  write: 'Write here',
  summarize: 'Summarise document',
};

export interface Anchor {
  from: number;
  to: number;
}

export type ComposerMode = 'write' | 'summarize';
export interface ComposerState {
  phase: 'compose';
  feature: ComposerMode;
  anchor: Anchor;
  sessionId: string;
  writing: WriteProjection;
  summary?: SummaryProjection;
  summaryPossible: boolean;
  instruction: string;
}

export type AiReviewState =
  | { phase: 'idle' }
  | ComposerState
  /** A message with nothing running (an ineligible selection). */
  | { phase: 'notice'; feature: AiFeature; anchor: Anchor; message: string }
  | { phase: 'running'; feature: AiFeature; runId: string; anchor: Anchor; preview: string; original?: string; waiting: boolean }
  | {
      phase: 'ready';
      feature: AiFeature;
      runId: string;
      anchor: Anchor;
      original: string;
      prepared: Prepared | PreparedInsertion;
      model?: string;
      durationMs: number;
    }
  | { phase: 'unchanged'; feature: AiFeature; anchor: Anchor; original?: string }
  /** `invalid` and `error` outcomes; `canRetry` is false when a fresh run cannot help. */
  | { phase: 'failed'; feature: AiFeature; anchor: Anchor; message: string; canRetry: boolean;
      canEdit?: boolean; refresh?: boolean; original?: string }
  | { phase: 'stopped'; feature: AiFeature; anchor: Anchor; original?: string }
  | { phase: 'stale'; recoverable?: boolean; feature: AiFeature; anchor: Anchor; message: string };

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
  offline: 'Cannot reach AI. Check connection.',
};
/** Codes where another run cannot help: the status chip, not Retry, is the way forward. */
const NO_RETRY = new Set(['demo_unmatched', 'isolation_failed', 'not_logged_in', 'not_installed', 'unavailable']);
/** Codes that mean the cached "AI is ready" is wrong: re-probe so the chip and toolbar follow. */
const REFRESH_STATUS = new Set(['not_logged_in', 'not_installed', 'unavailable']);
const EDITABLE_FAILURES = new Set(['bad_output', 'too_large', 'demo_unmatched', 'invalid']);

/** The card message for a failed outcome, or null when the run was canceled (close quietly). */
export function messageForError(code: string): string | null {
  if (code === 'canceled') return null;
  return ERROR_MESSAGES[code] ?? MSG_GENERIC;
}

/** The slice of the editor view the controller drives. */
export interface ReviewView extends ReplacementTarget {
  readonly editable?: boolean;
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
  available?(): boolean;
  reducedMotion?(): boolean;
  /**
   * When a streamed delta may be announced to subscribers (default: once per animation frame, or
   * at once without a browser). The preview and its authoritative replacement share this slot.
   */
  schedule?: FrameScheduler;
}

interface Session {
  id: string;
  captured: Captured | WritingSite;
  writing?: WriteProjection;
  summary?: SummaryProjection;
  request?: AiRunRequest;
  attempt?: string;
  controller: AbortController | null;
}

export interface ReviewController {
  getState(): AiReviewState;
  subscribe(listener: (state: AiReviewState) => void): () => void;
  start(feature: AiTransformFeature): void;
  compose(): void;
  chooseMode(mode: ComposerMode): void;
  submit(instruction: string): void;
  editPrompt(): void;
  stop(): void;
  refresh(): void;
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
  let recovery: { site: WritingSite; mode: ComposerMode; instruction: string } | undefined;
  let counter = 0;
  let unsubscribeStale: (() => void) | undefined;
  const listeners = new Set<(s: AiReviewState) => void>();
  const emit = () => { for (const listener of listeners) listener(state); };
  let pendingPaint: (() => void) | undefined;
  const frame = createCoalescer(deps.schedule ?? frameScheduler, () => {
    const paint = pendingPaint;
    pendingPaint = undefined;
    paint?.();
  });
  const alive = () => !host.isDestroyed;
  const available = () => deps.available?.() ?? true;

  function clearPaint() {
    frame.drop();
    pendingPaint = undefined;
  }

  function paintNext(paint: () => void) {
    pendingPaint = paint;
    frame.request();
  }

  function publish(next: AiReviewState) {
    clearPaint();
    state = next;
    emit();
  }

  function clearDecoration() {
    if (!alive()) return;
    try {
      const view = host.view;
      if (aiSuggestionKey.getState(view.state)?.range) {
        view.dispatch(view.state.tr.setMeta(aiSuggestionKey, { type: 'clear' } satisfies SuggestionMeta));
      }
    } catch {
      // The view may be detaching while the controller is being disposed.
    }
  }

  function abortAttempt(current: Session) {
    current.attempt = undefined;
    current.controller?.abort();
    current.controller = null;
    clearPaint();
  }

  function retire(clear: boolean) {
    const current = session;
    recovery = undefined;
    session = null;
    unsubscribeStale?.();
    unsubscribeStale = undefined;
    if (current) abortAttempt(current);
    if (clear) clearDecoration();
  }

  function stale(current: Session, clear: boolean) {
    const { captured } = current;
    const feature = current.request?.feature ?? ('feature' in captured ? captured.feature : 'write');
    retire(clear);
    if (feature === 'flowGenerate' || feature === 'flowChange') return;
    if (!('feature' in captured) && current.request && isWritingRequest(current.request)) {
      recovery = { site: captured, mode: current.request.feature, instruction: current.request.instruction };
    }
    publish({ phase: 'stale', ...(recovery ? { recoverable: true } : {}), feature, anchor: anchorOf(captured), message: current.writing ? INSERT_STALE : MSG_STALE });
  }

  // Never reuse a stale request. Find the untouched paragraph by identity, or
  // ask for a fresh caret if the paragraph itself was changed.
  function recover(submit: boolean) {
    if (!recovery || !alive()) return;
    const { site: old, mode, instruction } = recovery;
    const { view } = host;
    const { doc } = view.state;
    let position = -1;
    doc.forEach((node, offset) => {
      if (node === old.doc.child(old.index)) position = offset + old.from - old.blockFrom;
    });
    if (position >= 0) view.dispatch(view.state.tr.setSelection(TextSelection.create(doc, position)));
    const site = captureWritingSite(view.state);
    if (!site || (mode === 'summarize' && site.mode !== 'blocks')) {
      if (state.phase === 'stale') publish({ ...state, message: mode === 'summarize'
        ? 'Place the cursor in an empty paragraph and retry.' : 'Place the cursor in plain text and retry.' });
      return;
    }
    const current = stage(site, projectWriting(site));
    if (mode === 'summarize') current.summary = projectSummary(site);
    showComposer(current, mode, instruction);
    if (submit && available()) {
      const request = current.summary ? summaryRequest(current.summary, instruction) : writeRequest(current.writing!, instruction)?.request;
      if (request) launch(current, request);
    }
  }

  function currentDocument(current: Session): boolean {
    if (host.view.state.doc === current.captured.doc) return true;
    stale(current, true);
    return false;
  }

  function stage(captured: Session['captured'], writing?: WriteProjection): Session {
    retire(false);
    const id = String(++counter);
    const current: Session = { id, captured, controller: null, ...(writing ? { writing } : {}) };
    session = current;
    const view = host.view;
    unsubscribeStale = onSuggestionStale(view, (staleId) => {
      if (session === current && staleId === id) stale(current, false);
    });
    const { from, to } = captured;
    view.dispatch(view.state.tr.setMeta(aiSuggestionKey, { type: 'set', runId: id, from, to } satisfies SuggestionMeta));
    return current;
  }

  function showComposer(current: Session, feature: ComposerMode, instruction = '') {
    const { captured, writing, summary, id } = current;
    if (!writing || 'feature' in captured) return;
    publish({
      phase: 'compose', feature, anchor: anchorOf(captured), writing, sessionId: id, instruction,
      summaryPossible: captured.mode === 'blocks' && captured.doc.childCount > 1,
      ...(summary ? { summary } : {}),
    });
  }

  async function finish(
    current: Session, runId: string, feature: AiFeature, outcome: AiRunOutcome, streamed: boolean, signal: AbortSignal,
  ) {
    if (!alive() || !currentDocument(current)) return;
    const { captured, request } = current;
    const anchor = anchorOf(captured);
    const original = 'text' in captured ? captured.text : '';
    if (outcome.type === 'error') {
      current.controller = null;
      const { code } = outcome;
      if (code === 'canceled') {
        retire(true);
        publish(IDLE);
        return;
      }
      const refresh = REFRESH_STATUS.has(code) || code === 'isolation_failed';
      if (REFRESH_STATUS.has(code)) deps.refreshStatus();
      const shape = code === 'bad_output' && current.request && isWritingRequest(current.request)
        ? WRITING_SHAPES[writingMode(current.request)] : undefined;
      const message = shape ? `${INSERT_UNSAFE} ${shape}`
        : (current.writing || code === 'rate_limited' ? WRITING_ERRORS[code] : undefined) ?? messageForError(code) ?? MSG_GENERIC;
      publish({
        phase: 'failed', feature, anchor, message, original,
        canRetry: (!NO_RETRY.has(code) && code !== 'too_large') || (!!deps.available && REFRESH_STATUS.has(code)),
        canEdit: !!current.writing && EDITABLE_FAILURES.has(code),
        refresh,
      });
      return;
    }

    const editorState = host.view.state;
    if (current.writing) clearPaint();
    const prepared = 'feature' in captured
      ? prepareReplacement(editorState, captured, outcome.text)
      : request && isWritingRequest(request)
        ? await prepareInsertionAsync(editorState, captured, writingMode(request), outcome.text, signal)
        : { invalid: INSERT_UNSAFE };
    if (signal.aborted || session !== current || current.attempt !== runId || !alive() || !currentDocument(current)) return;
    current.controller = null;
    const showResult = (next: AiReviewState) => {
      if (streamed) paintNext(() => publish(next));
      else publish(next);
    };
    if ('unchanged' in prepared) showResult({ phase: 'unchanged', feature, anchor, original });
    else if ('invalid' in prepared) {
      publish({ phase: 'failed', feature, anchor, message: prepared.invalid, canRetry: true, canEdit: !!current.writing, original });
    } else {
      showResult({
        phase: 'ready', feature, runId, anchor, original, prepared, durationMs: outcome.durationMs,
        ...(outcome.model === undefined ? {} : { model: outcome.model }),
      });
    }
  }

  function launch(current: Session, request: AiRunRequest) {
    if (!alive() || !currentDocument(current) || request.feature === 'flowGenerate' || request.feature === 'flowChange') return;
    abortAttempt(current);
    const runId = String(++counter);
    const controller = new AbortController();
    const { captured } = current;
    const feature = request.feature;
    const anchor = anchorOf(captured);
    const original = 'text' in captured ? captured.text : undefined;
    current.attempt = runId;
    current.controller = controller;
    current.request = request;
    const reduced = deps.reducedMotion?.() ?? false;
    let preview = '';
    const publishPreview = () => {
      if (state.phase === 'running') publish({ ...state, waiting: false, preview });
    };
    publish({ phase: 'running', feature, runId, anchor, preview: '', waiting: true, ...(original ? { original } : {}) });
    void deps.run(request, {
      signal: controller.signal,
      onEvent(event) {
        if (session !== current || current.attempt !== runId || state.phase !== 'running') return;
        if (event.type === 'meta') {
          publish({ ...state, waiting: false });
        } else if (event.type === 'delta') {
          perfCount('ai:deltaReceived');
          if (!reduced && event.text && !('encoded' in captured)) {
            preview += event.text;
            paintNext(publishPreview);
          }
        }
      },
    }).then((outcome) => {
      if (session !== current || current.attempt !== runId || controller.signal.aborted) return;
      return finish(current, runId, feature, outcome, preview.length > 0, controller.signal);
    });
  }

  return {
    getState: () => state,
    subscribe(listener) {
      listeners.add(listener);
      return () => { listeners.delete(listener); };
    },
    start(feature) {
      if (!alive() || !available()) return;
      const { view } = host;
      const captured = captureSelection(view.state, feature);
      if ('ineligible' in captured) {
        retire(true);
        publish({ phase: 'notice', feature, anchor: anchorOf(view.state.selection), message: captured.ineligible });
        return;
      }
      launch(stage(captured), { feature, selection: captured.encoded ?? captured.text });
    },
    compose() {
      if (!alive() || !available()) return;
      const { view } = host;
      const site = captureWritingSite(view.state);
      if (!site) {
        retire(true);
        publish({ phase: 'notice', feature: 'write', anchor: anchorOf(view.state.selection), message: WRITING_SITE_REASON });
        return;
      }
      showComposer(stage(site, projectWriting(site)), 'write');
    },
    chooseMode(mode) {
      const current = session;
      if (!current || state.phase !== 'compose' || !current.writing || !currentDocument(current)) return;
      if (mode === 'summarize' && !('feature' in current.captured)) current.summary ??= projectSummary(current.captured);
      showComposer(current, mode);
    },
    submit(instruction) {
      const current = session;
      if (!current || state.phase !== 'compose' || !current.writing || !available() || !currentDocument(current)) return;
      const request = state.feature === 'write'
        ? writeRequest(current.writing, instruction)?.request
        : current.summary && summaryRequest(current.summary, instruction);
      if (request) launch(current, request);
    },
    editPrompt() {
      if (state.phase === 'stale') return recover(false);
      const current = session;
      const request = current?.request;
      if (!current || !request || !isWritingRequest(request) || !currentDocument(current)) return;
      if (state.phase !== 'ready' && state.phase !== 'failed' && state.phase !== 'stopped') return;
      abortAttempt(current);
      showComposer(current, request.feature, request.instruction);
    },
    stop() {
      const current = session;
      if (state.phase !== 'running' || !current) return;
      const { feature, anchor, original } = state;
      abortAttempt(current);
      publish({ phase: 'stopped', feature, anchor, ...(original ? { original } : {}) });
    },
    refresh() {
      deps.refreshStatus();
    },
    accept() {
      const current = session;
      if (!alive() || host.view.editable === false || state.phase !== 'ready' || !current || current.attempt !== state.runId || !currentDocument(current)) return;
      const { prepared, feature, anchor } = state;
      const { view } = host;
      retire(false);
      try {
        const applied = prepared.kind === 'write_inline' || prepared.kind === 'write_blocks'
          ? applyInsertion(view, prepared)
          : 'feature' in current.captured && applyReplacement(view, prepared, current.captured);
        if (applied) {
          publish(IDLE);
          view.focus();
          return;
        }
      } catch {
        // The editor refused to apply the checked transaction.
      }
      clearDecoration();
      publish({ phase: 'failed', feature, anchor, message: current.writing ? INSERT_UNSAFE : MSG_UNSAFE, canRetry: false });
    },
    retry() {
      if (state.phase === 'stale') return recover(true);
      const current = session;
      if (!available() || !current?.request || !currentDocument(current)) return;
      if (state.phase === 'failed' && !state.canRetry) return;
      if (state.phase === 'failed' || state.phase === 'ready' || state.phase === 'unchanged' || state.phase === 'stopped') {
        launch(current, current.request);
      }
    },
    dismiss() {
      const current = session;
      const restore = alive() && (!current || host.view.state.doc === current.captured.doc) && state.phase !== 'stale';
      retire(true);
      publish(IDLE);
      if (restore) {
        const { view } = host;
        if (current) {
          const { from, to } = current.captured;
          if (view.state.selection.from !== from || view.state.selection.to !== to) {
            view.dispatch(view.state.tr.setSelection(TextSelection.create(view.state.doc, from, to)).setMeta('addToHistory', false));
          }
        }
        view.focus();
      }
    },
    noteEdit() {
      if (state.phase === 'notice') publish(IDLE);
    },
    dispose() {
      retire(true);
      clearPaint();
      state = IDLE;
    },
  };
}

function anchorOf({ from, to }: Anchor): Anchor {
  return { from, to };
}

/** What each writing mode can insert, said after the server rejects a reply (`bad_output`). */
export const WRITING_SHAPES: Record<AiWritingMode, string> = {
  blocks: 'Write here adds only plain paragraphs, headings and lists, not code blocks, images, links or formatting.',
  inline: 'Write here adds only a short plain phrase.',
  summarize: 'A summary is one plain paragraph.',
};

const WRITING_ERRORS: Partial<Record<string, string>> = {
  busy: 'AI is busy. Try again shortly.',
  rate_limited: 'AI limit reached. Try later.',
  timeout: 'AI timed out.',
  interrupted: 'Reply interrupted.',
  unavailable: 'AI unavailable.',
  not_installed: 'AI unavailable.',
  isolation_failed: 'AI unavailable.',
  bad_output: INSERT_UNSAFE,
  too_large: 'Shorten the request.',
  demo_unmatched: 'Use a recorded example.',
};
