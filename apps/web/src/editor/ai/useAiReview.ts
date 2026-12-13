/**
 * React binding for the AI review state machine (see reviewController.ts for the states and
 * invariants). One controller per editor; the hook ties its lifetime to the component: unmount,
 * editor change, document switch or reload abort the run and clear the highlight.
 *
 * The hook holds NO React state. It returns one stable handle per controller, so the component
 * that calls it (the `Editor`) does not render when a token streams in; only `AiCard`, which reads
 * the state through `subscribe` / `getState` (useSyncExternalStore), does. `state` is a live
 * getter for handlers that need the phase at event time (Escape).
 */
import { useEffect, useMemo } from 'react';
import type { Editor } from '@tiptap/core';
import type { AiTransformFeature } from '@snapdoc/contracts';
import { refreshAiStatusInStore, runAi } from '../../ai';
import { aiStatusStore } from '../../ai/useAiStatus';
import { createReviewController, IDLE, type AiReviewState, type ComposerMode, type ReviewController, type ReviewView } from './reviewController';

export { FEATURE_LABEL, messageForError, type AiReviewState, type Anchor } from './reviewController';
export { type ComposerState, type ComposerMode } from './reviewController';

export interface AiReview {
  /** The state right now (a live read, not a render snapshot). */
  readonly state: AiReviewState;
  getState(): AiReviewState;
  /** For `useSyncExternalStore`: stable per controller. */
  subscribe(listener: () => void): () => void;
  start(feature: AiTransformFeature): void;
  compose(): void;
  chooseMode(mode: ComposerMode): void;
  submit(instruction: string): void;
  editPrompt(): void;
  stop(): void;
  refresh(): void;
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

const noUnsubscribe = (): void => {};
const subscribeNothing = (): (() => void) => noUnsubscribe;
const getIdle = (): AiReviewState => IDLE;

export function useAiReview(editor: Editor | null): AiReview {
  const controller = useMemo<ReviewController | null>(
    () =>
      editor
        ? createReviewController({
            host: {
              get isDestroyed() {
                return editor.isDestroyed;
              },
              get view() {
                return editor.view as unknown as ReviewView;
              },
            },
            run: runAi,
            refreshStatus: () => void refreshAiStatusInStore(),
            available: () => {
              const { status, refreshing } = aiStatusStore.getState();
              return editor.isEditable && !refreshing && status?.available === true;
            },
            reducedMotion: () => window.matchMedia('(prefers-reduced-motion: reduce)').matches,
          })
        : null,
    [editor],
  );

  useEffect(() => {
    if (!controller || !editor) return;
    const onUpdate = () => controller.noteEdit();
    editor.on('update', onUpdate);
    return () => {
      editor.off('update', onUpdate);
      controller.dispose();
    };
  }, [controller, editor]);

  // Stable per controller: nothing here changes while a delta streams.
  return useMemo<AiReview>(
    () => ({
      get state() {
        return controller ? controller.getState() : IDLE;
      },
      getState: controller ? controller.getState : getIdle,
      subscribe: controller ? (listener) => controller.subscribe(listener) : subscribeNothing,
      start: (feature) => controller?.start(feature),
      compose: () => controller?.compose(),
      chooseMode: (mode) => controller?.chooseMode(mode),
      submit: (instruction) => controller?.submit(instruction),
      editPrompt: () => controller?.editPrompt(),
      stop: () => controller?.stop(),
      refresh: () => controller?.refresh(),
      accept: () => controller?.accept(),
      discard: () => controller?.dismiss(),
      retry: () => controller?.retry(),
      cancel: () => controller?.dismiss(),
      close: () => controller?.dismiss(),
    }),
    [controller],
  );
}
