/**
 * React binding for the AI review state machine (see reviewController.ts for the states and
 * invariants). One controller per editor; the hook only mirrors its state into React and ties its
 * lifetime to the component: unmount, editor change, document switch or reload abort the run and
 * clear the highlight.
 */
import { useEffect, useMemo, useState } from 'react';
import type { Editor } from '@tiptap/core';
import type { AiFeature } from '@snapdoc/contracts';
import { refreshAiStatusInStore, runAi } from '../../ai';
import { createReviewController, IDLE, type AiReviewState, type ReviewController, type ReviewView } from './reviewController';

export { FEATURE_LABEL, messageForError, type AiReviewState, type Anchor } from './reviewController';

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
          })
        : null,
    [editor],
  );
  const [state, setState] = useState<AiReviewState>(IDLE);

  useEffect(() => {
    if (!controller || !editor) return;
    setState(controller.getState());
    const unsubscribe = controller.subscribe(setState);
    const onUpdate = () => controller.noteEdit();
    editor.on('update', onUpdate);
    return () => {
      editor.off('update', onUpdate);
      unsubscribe();
      controller.dispose();
    };
  }, [controller, editor]);

  // Stable per controller, so a streamed delta does not re-render the toolbar.
  const actions = useMemo<Omit<AiReview, 'state'>>(
    () => ({
      start: (feature) => controller?.start(feature),
      accept: () => controller?.accept(),
      discard: () => controller?.dismiss(),
      retry: () => controller?.retry(),
      cancel: () => controller?.dismiss(),
      close: () => controller?.dismiss(),
    }),
    [controller],
  );
  return useMemo<AiReview>(() => ({ state, ...actions }), [state, actions]);
}
