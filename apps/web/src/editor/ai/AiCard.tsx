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
 * The polite live region is always mounted so a late message is still announced; it never carries
 * streamed tokens, only the outcome.
 */
import { useCallback, useEffect, useLayoutEffect, useRef, useState, type KeyboardEvent, type ReactNode, type RefObject } from 'react';
import type { Editor } from '@tiptap/core';
import type { AiFeature } from '@snapdoc/contracts';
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

/** What the header says while a run is in flight, per feature. */
const RUNNING_VERB: Record<AiFeature, string> = {
  rewrite: 'Rewriting…',
  shorten: 'Shortening…',
  fix_grammar: 'Fixing grammar…',
  steps: 'Writing steps…',
};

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
              <CardBody key={state.phase} review={review} />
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

function CardBody({ review }: { review: AiReview }) {
  const { state } = review;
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
