/**
 * What the editor mounts for the AI review: the polite live region (always there, so a late message
 * is still announced) and, only while a review is open or opening, the card itself, which is loaded
 * on demand. The state machine (`useAiReview`) stays eager; Ctrl+J and the menu work before the card's
 * code has arrived: the run starts, the card appears when its chunk does.
 *
 * The host reads two primitives from the review state (the phase and the announcement), so it renders
 * when the card opens, closes or announces, not for every streamed token (the card follows those).
 */
import { lazy, Suspense, useEffect, useSyncExternalStore, type RefObject } from 'react';
import type { Editor } from '@tiptap/core';
import { useAiAvailable } from '../flow/useAiAvailable';
import { FEATURE_LABEL, type AiReview, type AiReviewState } from './useAiReview';

const loadAiCard = () => import('./AiCard');
const AiCard = lazy(() => loadAiCard().then((m) => ({ default: m.AiCard })));

export interface AiCardHostProps {
  editor: Editor | null;
  review: AiReview;
  /** The scroll container the card is positioned inside (it must be `position: relative`). */
  scrollRef: RefObject<HTMLDivElement | null>;
}

/** What the live region says for a state: the outcome only, never streamed tokens. */
export function announcement(state: AiReviewState): string {
  switch (state.phase) {
    case 'running':
      return state.waiting ? 'Waiting for AI.' : 'Writing.';
    case 'stopped':
      return 'Draft stopped.';
    case 'ready':
      return `${FEATURE_LABEL[state.feature]} suggestion ready. Review it, then accept or discard.`;
    case 'unchanged':
      return 'No changes suggested.';
    case 'notice':
    case 'stale':
      return state.message;
    default:
      return '';
  }
}

/** Fetch the card's code once AI is on and the page is quiet, so the first review opens at once. */
function useWarmCard(): void {
  const available = useAiAvailable();
  useEffect(() => {
    if (!available) return;
    const warm = () => void loadAiCard().catch(() => undefined);
    if (typeof requestIdleCallback === 'function') {
      const id = requestIdleCallback(warm, { timeout: 4000 });
      return () => cancelIdleCallback(id);
    }
    const id = setTimeout(warm, 2000);
    return () => clearTimeout(id);
  }, [available]);
}

export function AiCardHost({ editor, review, scrollRef }: AiCardHostProps) {
  useWarmCard();
  const text = useSyncExternalStore(
    review.subscribe,
    () => announcement(review.getState()),
    () => '',
  );
  const open = useSyncExternalStore(
    review.subscribe,
    () => review.getState().phase !== 'idle',
    () => false,
  );
  return (
    <>
      <div role="status" aria-live="polite" aria-atomic="true" className="sr-only" data-testid="ai-live">
        {text}
      </div>
      {open && (
        <Suspense fallback={null}>
          <AiCard editor={editor} review={review} scrollRef={scrollRef} />
        </Suspense>
      )}
    </>
  );
}
