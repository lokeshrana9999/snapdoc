/**
 * The review card: the one provisional surface for an AI run, mounted outside the contenteditable.
 *
 * It shows the streaming preview, then the validated Original / Suggestion pair with Accept,
 * Discard and Retry, or a short message. Everything is React text: model output never reaches
 * innerHTML. The card sits just below the selected range (via `coordsAtPos`) inside the editor's
 * scroll container and is clamped to the visible part of it.
 *
 * Look (Trace): a `.t-card` framed in the proposal colours with a tinted header row that says the
 * state in an icon and a verb ("Rewriting…", "Ready to review", "Couldn't finish"); see ai.css.
 * Between states only the inner content cross-fades: the card's size is never animated.
 *
 * The polite live region is not here: AiCardHost (eager) keeps it mounted, and loads this card on
 * demand, only while a review is open.
 */
import { useCallback, useEffect, useLayoutEffect, useRef, useSyncExternalStore, type KeyboardEvent, type ReactNode, type RefObject } from 'react';
import type { Editor } from '@tiptap/core';
import type { AiTransformFeature } from '@snapdoc/contracts';
import { perfRender } from '../../perf';
import { Icon, type IconName } from '../../shell/Icon';
import { FEATURE_LABEL, type AiReview, type AiReviewState } from './useAiReview';
import './ai.css';

export interface AiCardProps {
  editor: Editor | null;
  review: AiReview;
  /** The scroll container the card is positioned inside (it must be `position: relative`). */
  scrollRef: RefObject<HTMLDivElement | null>;
}

const GAP = 8;
const MARGIN = 8;
const WRAPPER_INITIAL = { top: 0, visibility: 'hidden' } as const;

/** What the header says while a run is in flight, per feature. */
const RUNNING_VERB: Record<AiTransformFeature, string> = {
  rewrite: 'Rewriting…',
  shorten: 'Shortening…',
  fix_grammar: 'Fixing grammar…',
  steps: 'Writing steps…',
};

function elapsed(durationMs: number): string {
  return `${(durationMs / 1000).toFixed(1)} s`;
}

export function AiCard({ editor, review, scrollRef }: AiCardProps) {
  perfRender('AiCard');
  // The card is the only subscriber to the review state, so a streamed token renders it alone.
  const state = useSyncExternalStore(review.subscribe, review.getState, review.getState);
  const cardRef = useRef<HTMLDivElement>(null);
  /** The positioned wrapper: its `top` and visibility are written here, not through React state. */
  const wrapperRef = useRef<HTMLDivElement>(null);
  const visible = state.phase !== 'idle';
  const phase = state.phase;
  const anchor = state.phase === 'idle' ? null : state.anchor;
  const anchorFrom = anchor?.from;
  const anchorTo = anchor?.to;

  const place = useCallback(() => {
    const container = scrollRef.current;
    const card = cardRef.current;
    const wrapper = wrapperRef.current;
    if (!container || !card || !wrapper || !editor || editor.isDestroyed || anchorTo === undefined) return;
    let top: number;
    try {
      const size = editor.state.doc.content.size;
      const end = editor.view.coordsAtPos(Math.min(anchorTo, size));
      const rect = container.getBoundingClientRect();
      const wanted = end.bottom - rect.top + container.scrollTop + GAP;
      const min = container.scrollTop + MARGIN;
      const max = container.scrollTop + container.clientHeight - card.offsetHeight - MARGIN;
      top = Math.round(Math.max(min, Math.min(wanted, Math.max(max, min))));
    } catch {
      // The view cannot report coordinates: keep the card visible at the top of the scroll area.
      top = container.scrollTop + MARGIN;
    }
    wrapper.style.top = `${top}px`;
    wrapper.style.visibility = 'visible';
  }, [editor, scrollRef, anchorTo]);

  // Place before paint when the card opens or its phase (so its content and height) changes. A
  // streamed token that leaves the height alone needs no measuring; one that grows it reaches
  // `place` through the ResizeObserver below.
  useLayoutEffect(() => {
    if (visible) place();
  }, [visible, place, phase]);

  useEffect(() => {
    const container = scrollRef.current;
    const card = cardRef.current;
    if (!visible || !container) return;
    // Scroll and resize can fire many times a frame: measure once per frame.
    let frame = 0;
    const onMove = () => {
      if (frame) return;
      frame = requestAnimationFrame(() => {
        frame = 0;
        place();
      });
    };
    container.addEventListener('scroll', onMove, { passive: true });
    window.addEventListener('resize', onMove);
    // Observer callbacks already run once per frame, just before paint: place right there.
    const observer = card && typeof ResizeObserver !== 'undefined' ? new ResizeObserver(() => place()) : null;
    if (card) observer?.observe(card);
    return () => {
      cancelAnimationFrame(frame);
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
      {visible && (
        // Hidden until `place` has measured it (a layout effect, before the first paint); `place`
        // then owns `top` and `visibility`. These constants never change, so React never rewrites them.
        <div ref={wrapperRef} className="pointer-events-none absolute inset-x-0 z-20" style={WRAPPER_INITIAL}>
          <div className="mx-auto w-full max-w-[760px] px-3 sm:px-8">
            <div
              ref={cardRef}
              role="region"
              aria-label="AI suggestion"
              tabIndex={-1}
              data-testid="ai-card"
              data-phase={state.phase}
              onKeyDown={onKeyDown}
              // Bounded height: the text areas scroll inside, the action row always stays visible.
              className="ai-card t-card t-rise pointer-events-auto flex flex-col overflow-hidden"
              style={{ maxHeight: 'min(60vh, 32rem)' }}
            >
              {/* Keyed by phase: a new state cross-fades in; the card itself only changes size. */}
              <CardBody key={state.phase} state={state} review={review} />
            </div>
          </div>
        </div>
      )}
    </>
  );
}

type ActionKind = 'primary' | 'line' | 'quiet';

/** A card button: Accept is primary (check), Discard is outlined, Retry and Cancel are quiet. */
function Action({ label, onClick, kind, icon, testId }: { label: string; onClick(): void; kind: ActionKind; icon?: IconName; testId: string }) {
  const variant = kind === 'primary' ? ' t-primary' : kind === 'line' ? ' t-line' : '';
  return (
    <button type="button" data-testid={testId} onClick={onClick} className={`t-btn${variant}`}>
      {icon && <Icon name={icon} />}
      {label}
    </button>
  );
}

const Label = ({ children }: { children: string }) => <div className="ai-card__label">{children}</div>;

/** The tinted header row: icon plus verb, so state never rests on colour. `end` is a quiet action. */
function Head({ icon = 'ai', verb, feature, end }: { icon?: IconName; verb: string; feature?: string; end?: ReactNode }) {
  return (
    <div className="ai-card__head">
      <Icon name={icon} className={icon === 'alert' ? 'ai-card__alert' : undefined} />
      <span className="ai-card__verb">{verb}</span>
      {feature && <span className="ai-card__feature">{feature}</span>}
      {end}
    </div>
  );
}

function CardBody({ state, review }: { state: AiReviewState; review: AiReview }) {
  switch (state.phase) {
    case 'idle':
      return null;
    case 'running':
      return (
        <div className="ai-card__inner">
          <Head verb={RUNNING_VERB[state.feature]} end={<Action label="Cancel" onClick={review.cancel} testId="ai-cancel" kind="quiet" />} />
          <div className="ai-card__body overflow-y-auto">
            <p data-testid="ai-preview" className="ai-card__preview">
              {state.preview || '…'}
            </p>
          </div>
        </div>
      );
    case 'ready': {
      const { prepared } = state;
      return (
        <div className="ai-card__inner">
          <Head verb="Ready to review" feature={FEATURE_LABEL[state.feature]} />
          <div className="ai-card__body">
            <div className="mb-3 min-h-0 overflow-y-auto" data-testid="ai-scroll" tabIndex={0} aria-label="Original and suggested text">
              <Label>Original</Label>
              <p data-testid="ai-original" className="ai-del mb-3 whitespace-pre-wrap">
                {state.original}
              </p>
              <Label>Suggestion</Label>
              {prepared.kind === 'ordered_list' ? (
                <ol data-testid="ai-suggestion" className="ai-ins list-decimal">
                  {prepared.steps.map((step, i) => (
                    <li key={i}>{step}</li>
                  ))}
                </ol>
              ) : (
                <p data-testid="ai-suggestion" className="ai-ins whitespace-pre-wrap">
                  {prepared.previewText}
                </p>
              )}
            </div>
            <div className="ai-card__row shrink-0">
              <span className="t-meta" data-testid="ai-meta">
                {[state.model, elapsed(state.durationMs)].filter(Boolean).join(' · ')}
              </span>
              <span className="ai-card__actions">
                <Action label="Discard" onClick={review.discard} testId="ai-discard" kind="line" />
                <Action label="Retry" onClick={review.retry} testId="ai-retry" kind="quiet" icon="undo" />
                <Action label="Accept" onClick={review.accept} testId="ai-accept" kind="primary" icon="check" />
              </span>
            </div>
          </div>
        </div>
      );
    }
    case 'unchanged':
      return (
        <div className="ai-card__inner">
          <Head verb="No changes" feature={FEATURE_LABEL[state.feature]} />
          <div className="ai-card__body">
            <div className="ai-card__row">
              <p data-testid="ai-message" className="ai-card__message">
                No changes suggested
              </p>
              <Action label="Close" onClick={review.close} testId="ai-close" kind="quiet" />
            </div>
          </div>
        </div>
      );
    case 'notice':
    case 'stale':
      return (
        <div className="ai-card__inner">
          <Head verb={state.phase === 'stale' ? 'Out of date' : 'Heads up'} feature={FEATURE_LABEL[state.feature]} />
          <div className="ai-card__body">
            <div className="ai-card__row">
              <p data-testid="ai-message" className="ai-card__message">
                {state.message}
              </p>
              <Action label="Close" onClick={review.close} testId="ai-close" kind="quiet" />
            </div>
          </div>
        </div>
      );
    case 'failed':
      return (
        <div className="ai-card__inner">
          <Head icon="alert" verb="Couldn't finish" feature={FEATURE_LABEL[state.feature]} />
          <div className="ai-card__body">
            <div className="ai-card__row">
              <p data-testid="ai-message" className="ai-card__message">
                {state.message}
              </p>
              <span className="ai-card__actions">
                {state.canRetry && <Action label="Retry" onClick={review.retry} testId="ai-retry" kind="quiet" icon="undo" />}
                <Action label="Close" onClick={review.close} testId="ai-close" kind="quiet" />
              </span>
            </div>
          </div>
        </div>
      );
  }
}
