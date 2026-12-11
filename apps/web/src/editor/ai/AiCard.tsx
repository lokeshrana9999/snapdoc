/**
 * The review card: the one provisional surface for an AI run, mounted outside the contenteditable.
 *
 * It shows the streaming preview, then the validated Original / Suggestion pair with Accept,
 * Discard and Retry, or a short message. Everything is React text: model output never reaches
 * innerHTML. The card sits just below the selected range (via `coordsAtPos`) inside the editor's
 * scroll container and is clamped to the visible part of it.
 *
 * The polite live region is always mounted so a late message is still announced; it never carries
 * streamed tokens, only the outcome.
 */
import { useCallback, useEffect, useLayoutEffect, useRef, useState, type KeyboardEvent, type RefObject } from 'react';
import type { Editor } from '@tiptap/core';
import { FEATURE_LABEL, type AiReview, type AiReviewState } from './useAiReview';

export interface AiCardProps {
  editor: Editor | null;
  review: AiReview;
  /** The scroll container the card is positioned inside (it must be `position: relative`). */
  scrollRef: RefObject<HTMLDivElement | null>;
}

const GAP = 8;
const MARGIN = 8;

function announcement(state: AiReviewState): string {
  switch (state.phase) {
    case 'ready':
      return `${FEATURE_LABEL[state.feature]} suggestion ready. Review it, then accept or discard.`;
    case 'unchanged':
      return 'No changes suggested.';
    case 'notice':
    case 'failed':
    case 'stale':
      return state.message;
    default:
      return '';
  }
}

function elapsed(durationMs: number): string {
  return `${(durationMs / 1000).toFixed(1)} s`;
}

export function AiCard({ editor, review, scrollRef }: AiCardProps) {
  const { state } = review;
  const cardRef = useRef<HTMLDivElement>(null);
  const [top, setTop] = useState<number | null>(null);
  const visible = state.phase !== 'idle';
  const anchor = state.phase === 'idle' ? null : state.anchor;
  const anchorFrom = anchor?.from;
  const anchorTo = anchor?.to;

  const place = useCallback(() => {
    const container = scrollRef.current;
    const card = cardRef.current;
    if (!container || !card || !editor || editor.isDestroyed || anchorTo === undefined) return;
    try {
      const size = editor.state.doc.content.size;
      const end = editor.view.coordsAtPos(Math.min(anchorTo, size));
      const rect = container.getBoundingClientRect();
      const wanted = end.bottom - rect.top + container.scrollTop + GAP;
      const min = container.scrollTop + MARGIN;
      const max = container.scrollTop + container.clientHeight - card.offsetHeight - MARGIN;
      setTop(Math.round(Math.max(min, Math.min(wanted, Math.max(max, min)))));
    } catch {
      // The view cannot report coordinates: keep the card visible at the top of the scroll area.
      setTop(container.scrollTop + MARGIN);
    }
  }, [editor, scrollRef, anchorTo]);

  // Place before paint whenever the card changes size or content.
  useLayoutEffect(() => {
    if (visible) place();
  }, [visible, place, state]);

  useEffect(() => {
    const container = scrollRef.current;
    const card = cardRef.current;
    if (!visible || !container) return;
    const onMove = () => place();
    container.addEventListener('scroll', onMove, { passive: true });
    window.addEventListener('resize', onMove);
    const observer = card && typeof ResizeObserver !== 'undefined' ? new ResizeObserver(onMove) : null;
    if (card) observer?.observe(card);
    return () => {
      container.removeEventListener('scroll', onMove);
      window.removeEventListener('resize', onMove);
      observer?.disconnect();
    };
  }, [visible, place, scrollRef, anchorFrom]);

  const onKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    // Enter accepts only from inside the card, and a focused button keeps its own Enter.
    if (e.key !== 'Enter' || state.phase !== 'ready' || e.nativeEvent.isComposing) return;
    if (e.target instanceof HTMLButtonElement) return;
    e.preventDefault();
    review.accept();
  };

  return (
    <>
      <div role="status" aria-live="polite" aria-atomic="true" className="sr-only" data-testid="ai-live">
        {announcement(state)}
      </div>
      {visible && (
        <div className="pointer-events-none absolute inset-x-0 z-20" style={{ top: top ?? 0, visibility: top === null ? 'hidden' : 'visible' }}>
          <div className="mx-auto w-full max-w-[760px] px-8">
            <div
              ref={cardRef}
              role="region"
              aria-label="AI suggestion"
              tabIndex={-1}
              data-testid="ai-card"
              data-phase={state.phase}
              onKeyDown={onKeyDown}
              // Bounded height: the text areas scroll inside, the action row always stays visible.
              className="pointer-events-auto flex flex-col overflow-hidden rounded-xl border p-3.5 text-[14px] shadow-lg outline-none"
              style={{ background: 'var(--paper)', borderColor: 'var(--line-strong)', color: 'var(--ink)', maxHeight: 'min(60vh, 32rem)' }}
            >
              <CardBody review={review} />
            </div>
          </div>
        </div>
      )}
    </>
  );
}

function Action({ label, onClick, primary, testId }: { label: string; onClick(): void; primary?: boolean; testId: string }) {
  return (
    <button
      type="button"
      data-testid={testId}
      onClick={onClick}
      className="rounded-md px-3 py-1.5 text-[13px] font-semibold transition-colors hover:brightness-95 focus-visible:outline-2 focus-visible:outline-offset-2"
      style={
        primary
          ? { background: 'var(--accent)', color: '#fff', outlineColor: 'var(--accent)' }
          : { background: 'var(--wash)', color: 'var(--ink)', outlineColor: 'var(--accent)' }
      }
    >
      {label}
    </button>
  );
}

const Label = ({ children }: { children: string }) => (
  <div className="mb-1 text-[11px] font-semibold uppercase tracking-wide" style={{ color: 'var(--ink-faint)' }}>
    {children}
  </div>
);

function CardBody({ review }: { review: AiReview }) {
  const { state } = review;
  switch (state.phase) {
    case 'idle':
      return null;
    case 'running':
      return (
        <>
          <div className="mb-2 flex shrink-0 items-center justify-between gap-3">
            <span className="font-semibold">{FEATURE_LABEL[state.feature]} · Writing…</span>
            <Action label="Cancel" onClick={review.cancel} testId="ai-cancel" />
          </div>
          <div className="min-h-0 overflow-y-auto">
            <p data-testid="ai-preview" className="m-0 whitespace-pre-wrap" style={{ color: 'var(--ink-soft)' }}>
              {state.preview || '…'}
            </p>
          </div>
        </>
      );
    case 'ready': {
      const { prepared } = state;
      return (
        <>
          <div className="mb-2 shrink-0 font-semibold">{FEATURE_LABEL[state.feature]}</div>
          <div className="mb-3 min-h-0 overflow-y-auto" data-testid="ai-scroll" tabIndex={0} aria-label="Original and suggested text">
            <Label>Original</Label>
            <p data-testid="ai-original" className="ai-del m-0 mb-3 whitespace-pre-wrap">
              {state.original}
            </p>
            <Label>Suggestion</Label>
            {prepared.kind === 'ordered_list' ? (
              <ol data-testid="ai-suggestion" className="ai-ins m-0 list-decimal pl-6">
                {prepared.steps.map((step, i) => (
                  <li key={i}>{step}</li>
                ))}
              </ol>
            ) : (
              <p data-testid="ai-suggestion" className="ai-ins m-0 whitespace-pre-wrap">
                {prepared.previewText}
              </p>
            )}
          </div>
          <div className="flex shrink-0 flex-wrap items-center justify-between gap-2">
            <span className="text-[12px]" style={{ color: 'var(--ink-faint)' }} data-testid="ai-meta">
              {[state.model, elapsed(state.durationMs)].filter(Boolean).join(' · ')}
            </span>
            <span className="flex gap-2">
              <Action label="Discard" onClick={review.discard} testId="ai-discard" />
              <Action label="Retry" onClick={review.retry} testId="ai-retry" />
              <Action label="Accept" onClick={review.accept} testId="ai-accept" primary />
            </span>
          </div>
        </>
      );
    }
    case 'unchanged':
      return (
        <div className="flex items-center justify-between gap-3">
          <p data-testid="ai-message" className="m-0">
            No changes suggested
          </p>
          <Action label="Close" onClick={review.close} testId="ai-close" />
        </div>
      );
    case 'notice':
    case 'stale':
      return (
        <div className="flex items-center justify-between gap-3">
          <p data-testid="ai-message" className="m-0">
            {state.message}
          </p>
          <Action label="Close" onClick={review.close} testId="ai-close" />
        </div>
      );
    case 'failed':
      return (
        <div className="flex items-center justify-between gap-3">
          <p data-testid="ai-message" className="m-0" style={{ color: 'var(--danger)' }}>
            {state.message}
          </p>
          <span className="flex gap-2">
            {state.canRetry && <Action label="Retry" onClick={review.retry} testId="ai-retry" />}
            <Action label="Close" onClick={review.close} testId="ai-close" />
          </span>
        </div>
      );
  }
}
