/**
 * Owns the one AI run (or staged suggestion) per editor and the state the review card shows.
 *
 *   idle -> running -> ready | unchanged | failed        (start, retry)
 *   ready -> idle                                        (accept: one transaction; discard: none)
 *   any   -> stale                                       (the document changed under the run)
 *   any   -> idle                                        (cancel, close, unmount)
 *
 * Invariants:
 *  - There is at most one session. A new run, retry, cancel, close or unmount aborts the previous
 *    one first, and every late callback is dropped unless its runId is still current.
 *  - Nothing here edits the document except `accept()`, through `applyReplacement`, and only while
 *    `view.state.doc` is still the document the selection was captured from.
 *  - Discard, cancel and close make zero document edits: they only clear the decoration.
 */
import { useCallback, useEffect, useRef, useState } from 'react';
import type { Editor } from '@tiptap/core';
import type { AiFeature, AiRunRequest } from '@snapdoc/contracts';
import { runAi, type AiRunOutcome } from '../../ai';
import { applyReplacement, MSG_STALE, prepareReplacement, MSG_UNSAFE, type Prepared } from './replacement';
import { captureSelection, type Captured } from './selection';
import { aiSuggestionKey, onSuggestionStale, type SuggestionMeta } from './suggestion';

export const FEATURE_LABEL: Record<AiFeature, string> = {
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
  | { phase: 'notice'; feature: AiFeature; anchor: Anchor; message: string }
  | { phase: 'running'; feature: AiFeature; runId: string; anchor: Anchor; preview: string }
  | {
      phase: 'ready';
      feature: AiFeature;
      runId: string;
      anchor: Anchor;
      original: string;
      prepared: Prepared;
      model?: string;
      durationMs: number;
    }
  | { phase: 'unchanged'; feature: AiFeature; anchor: Anchor }
  /** `invalid` and `error` outcomes; `canRetry` is false when a fresh run cannot help. */
  | { phase: 'failed'; feature: AiFeature; anchor: Anchor; message: string; canRetry: boolean }
  | { phase: 'stale'; feature: AiFeature; anchor: Anchor; message: string };

export interface AiReview {
  state: AiReviewState;
  start(feature: AiFeature): void;
  accept(): void;
  /** Throw away a staged suggestion (zero document edits). */
  discard(): void;
  /** Retry with a fresh run on the same captured selection, when the document is unchanged. */
  retry(): void;
  /** Abort a running request (zero document edits). */
  cancel(): void;
  /** Dismiss any message. */
  close(): void;
}

const IDLE: AiReviewState = { phase: 'idle' };

export const MSG_GENERIC = 'AI could not finish. Try again.';
const ERROR_MESSAGES: Partial<Record<string, string>> = {
  timeout: 'Claude took too long. Try again.',
  busy: 'AI is busy. Try again in a moment.',
  rate_limited: 'AI is busy. Try again in a moment.',
  not_logged_in: 'Sign in to Claude to continue.',
  bad_output: MSG_UNSAFE,
  interrupted: 'The response was interrupted. Try again.',
  isolation_failed: 'AI is unavailable because the agent configuration could not be verified.',
  demo_unmatched: 'This demo only knows its recorded example. Copy it from the AI demo chip.',
};
/** Codes where another run with the same input cannot help. */
const NO_RETRY = new Set(['demo_unmatched', 'isolation_failed']);

/** The card message for a failed outcome, or null when the run was canceled (close quietly). */
export function messageForError(code: string): string | null {
  if (code === 'canceled') return null;
  return ERROR_MESSAGES[code] ?? MSG_GENERIC;
}

interface Session {
  runId: string;
  captured: Captured;
  controller: AbortController | null;
}

export function useAiReview(editor: Editor | null): AiReview {
  const [state, setStateRaw] = useState<AiReviewState>(IDLE);
  const stateRef = useRef<AiReviewState>(IDLE);
  const session = useRef<Session | null>(null);
  const counter = useRef(0);
  const unsubscribe = useRef<(() => void) | null>(null);

  const setState = useCallback((next: AiReviewState | ((s: AiReviewState) => AiReviewState)) => {
    const value = typeof next === 'function' ? next(stateRef.current) : next;
    stateRef.current = value;
    setStateRaw(value);
  }, []);

  const dispatchMeta = useCallback(
    (meta: SuggestionMeta) => {
      if (!editor || editor.isDestroyed) return;
      try {
        editor.view.dispatch(editor.state.tr.setMeta(aiSuggestionKey, meta));
      } catch {
        /* the view went away: there is no decoration left to clear */
      }
    },
    [editor],
  );

  /** Abort and forget the session. `clear` also removes the decoration (not needed after a doc change). */
  const retire = useCallback(
    (clear: boolean) => {
      const current = session.current;
      session.current = null;
      current?.controller?.abort();
      if (clear && current) dispatchMeta({ type: 'clear' });
    },
    [dispatchMeta],
  );

  const markStale = useCallback(
    (feature: AiFeature, anchor: Anchor, clearDecoration: boolean) => {
      retire(clearDecoration);
      setState({ phase: 'stale', feature, anchor, message: MSG_STALE });
    },
    [retire, setState],
  );

  const launch = useCallback(
    (captured: Captured) => {
      if (!editor || editor.isDestroyed) return;
      retire(false);
      const runId = String(++counter.current);
      const controller = new AbortController();
      const current: Session = { runId, captured, controller };
      session.current = current;
      const { feature } = captured;
      const anchor: Anchor = { from: captured.from, to: captured.to };

      // The plugin reports a document change under this view; register on the live view each run.
      unsubscribe.current?.();
      unsubscribe.current = onSuggestionStale(editor.view, (staleRunId) => {
        if (session.current?.runId === staleRunId) markStale(feature, anchor, false);
      });

      dispatchMeta({ type: 'set', runId, from: captured.from, to: captured.to });
      setState({ phase: 'running', feature, runId, anchor, preview: '' });

      const request: AiRunRequest = { feature, selection: captured.text };
      void runAi(request, {
        signal: controller.signal,
        onEvent: (event) => {
          if (event.type !== 'delta' || session.current?.runId !== runId) return;
          setState((s) => (s.phase === 'running' && s.runId === runId ? { ...s, preview: s.preview + event.text } : s));
        },
      }).then((outcome) => {
        if (session.current?.runId !== runId || controller.signal.aborted) return;
        current.controller = null;
        finish(current, outcome);
      });
    },
    // `finish` is declared below (it must not be in this list: reading it here would be a TDZ error).
    // It is stable for a given editor, as are its own dependencies.
    [editor, retire, markStale, dispatchMeta, setState],
  );

  const finish = useCallback(
    (current: Session, outcome: AiRunOutcome) => {
      if (!editor || editor.isDestroyed) return;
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
        setState({ phase: 'failed', feature, anchor, message, canRetry: !NO_RETRY.has(outcome.code) });
        return;
      }
      if (editor.state.doc !== captured.doc) {
        markStale(feature, anchor, true);
        return;
      }
      let prepared: ReturnType<typeof prepareReplacement>;
      try {
        prepared = prepareReplacement(editor.state, captured, outcome.text);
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
    },
    [editor, retire, markStale, setState],
  );

  const dismiss = useCallback(
    (refocus: boolean) => {
      retire(true);
      setState(IDLE);
      if (refocus && editor && !editor.isDestroyed) editor.view.focus();
    },
    [editor, retire, setState],
  );

  const start = useCallback(
    (feature: AiFeature) => {
      if (!editor || editor.isDestroyed) return;
      const captured = captureSelection(editor.state, feature);
      if ('ineligible' in captured) {
        retire(true);
        const { from, to } = editor.state.selection;
        setState({ phase: 'notice', feature, anchor: { from, to }, message: captured.ineligible });
        return;
      }
      launch(captured);
    },
    [editor, launch, retire, setState],
  );

  const accept = useCallback(() => {
    const s = stateRef.current;
    const current = session.current;
    if (!editor || editor.isDestroyed || s.phase !== 'ready' || !current || current.runId !== s.runId) return;
    if (editor.state.doc !== current.captured.doc) {
      markStale(s.feature, s.anchor, true);
      return;
    }
    session.current = null;
    // One document change; the plugin treats it as its own and clears the decoration with it.
    if (!applyReplacement(editor.view, s.prepared, current.captured)) {
      markStale(s.feature, s.anchor, true);
      return;
    }
    setState(IDLE);
    editor.view.focus();
  }, [editor, markStale, setState]);

  const retry = useCallback(() => {
    const s = stateRef.current;
    const current = session.current;
    if (!editor || editor.isDestroyed || !current) return;
    if (s.phase !== 'ready' && s.phase !== 'failed' && s.phase !== 'unchanged') return;
    if (editor.state.doc !== current.captured.doc) {
      markStale(s.feature, s.anchor, true);
      return;
    }
    launch(current.captured);
  }, [editor, launch, markStale]);

  const discard = useCallback(() => dismiss(true), [dismiss]);
  const cancel = useCallback(() => dismiss(true), [dismiss]);
  const close = useCallback(() => dismiss(true), [dismiss]);

  // A message that is not tied to a run goes away when the user edits the document.
  useEffect(() => {
    if (!editor) return;
    const onUpdate = () => setState((s) => (s.phase === 'notice' ? IDLE : s));
    editor.on('update', onUpdate);
    return () => {
      editor.off('update', onUpdate);
    };
  }, [editor, setState]);

  // Teardown (editor unmount, document switch, reload): abort the run and drop the decoration.
  useEffect(() => {
    if (!editor) return;
    return () => {
      unsubscribe.current?.();
      unsubscribe.current = null;
      const current = session.current;
      session.current = null;
      current?.controller?.abort();
      if (current && !editor.isDestroyed) {
        try {
          editor.view.dispatch(editor.state.tr.setMeta(aiSuggestionKey, { type: 'clear' } satisfies SuggestionMeta));
        } catch {
          /* already torn down */
        }
      }
    };
  }, [editor]);

  return { state, start, accept, discard, retry, cancel, close };
}
