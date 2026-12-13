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
import { useCallback, useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore, type KeyboardEvent, type ReactNode, type RefObject } from 'react';
import type { Editor } from '@tiptap/core';
import type { Fragment } from '@tiptap/pm/model';
import { AI_SUMMARY_INSTRUCTION_MAX, AI_SUMMARY_TOO_LONG, AI_WRITE_INSTRUCTION_MAX, type AiFeature } from '@snapdoc/contracts';
import { useAiStatus } from '../../ai';
import { perfCommit, perfRender } from '../../perf';
import { Icon, type IconName } from '../../shell/Icon';
import { FEATURE_LABEL, type AiReview, type AiReviewState, type ComposerMode, type ComposerState } from './useAiReview';
import { SUMMARY_EMPTY_REASON, SUMMARY_SITE_REASON, WRITING_EXCLUSIONS, summaryRequest, writeRequest } from './writingContext';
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
const RUNNING_VERB: Record<AiFeature, string> = {
  rewrite: 'Rewriting…',
  shorten: 'Shortening…',
  fix_grammar: 'Fixing grammar…',
  steps: 'Writing steps…',
  write: 'Writing…',
  summarize: 'Writing…',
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
  const focusInCard = useRef(false);
  const drafts = useRef<{ id: string; write: string; summarize: string }>({ id: '', write: '', summarize: '' });
  const { status, refreshing } = useAiStatus();
  const available = status?.available === true && !refreshing;
  const visible = state.phase !== 'idle';
  const phase = state.phase;
  const anchor = state.phase === 'idle' ? null : state.anchor;
  const anchorFrom = anchor?.from;
  const anchorTo = anchor?.to;
  const sessionId = state.phase === 'compose' ? state.sessionId : null;
  const partial = state.phase === 'running' ? state.preview : '';
  const prepared = state.phase === 'ready' ? state.prepared : null;

  useLayoutEffect(() => {
    if (partial) perfCommit('ai:partialCommit');
    if (prepared) perfCommit('ai:finalCommit');
  }, [partial, prepared]);

  const place = useCallback(() => {
    const container = scrollRef.current;
    const card = cardRef.current;
    const wrapper = wrapperRef.current;
    if (!container || !card || !wrapper || !editor || editor.isDestroyed || anchorTo === undefined) return;
    if (window.innerWidth <= 600) {
      const viewport = window.visualViewport;
      const bottom = viewport ? window.innerHeight - viewport.height - viewport.offsetTop : 0;
      wrapper.style.setProperty('--ai-visible-height', `${viewport?.height ?? window.innerHeight}px`);
      wrapper.style.setProperty('--ai-keyboard', `${Math.max(0, bottom)}px`);
      wrapper.style.visibility = 'visible';
      return;
    }
    let top: number;
    try {
      const size = editor.state.doc.content.size;
      const end = editor.view.coordsAtPos(Math.min(anchorTo, size));
      const rect = container.getBoundingClientRect();
      const wanted = end.bottom - rect.top + container.scrollTop + GAP;
      const min = container.scrollTop + MARGIN;
      const max = container.scrollTop + container.clientHeight - card.offsetHeight - MARGIN;
      const start = editor.view.coordsAtPos(Math.min(anchorFrom ?? anchorTo, size));
      const above = start.top - rect.top + container.scrollTop - card.offsetHeight - GAP;
      const reserve = phase === 'failed' && above < min && anchorFrom === anchorTo;
      if (reserve) container.style.setProperty('--ai-error-space', (card.offsetHeight + 2 * GAP) + 'px');
      else container.style.removeProperty('--ai-error-space');
      const preferAbove = phase === 'failed' && above >= min;
      top = Math.round(Math.max(min, Math.min(preferAbove || wanted > max ? above : wanted, Math.max(max, min))));
    } catch {
      // The view cannot report coordinates: keep the card visible at the top of the scroll area.
      top = container.scrollTop + MARGIN;
    }
    wrapper.style.top = `${top}px`;
    wrapper.style.visibility = 'visible';
  }, [editor, scrollRef, anchorFrom, anchorTo, phase]);

  // Place before paint when the card opens or its phase (so its content and height) changes. A
  // streamed token that leaves the height alone needs no measuring; one that grows it reaches
  // `place` through the ResizeObserver below.
  useLayoutEffect(() => {
    const container = scrollRef.current;
    if (visible) place();
    return () => { container?.style.removeProperty('--ai-error-space'); };
  }, [visible, place, phase]);

  useLayoutEffect(() => {
    const card = cardRef.current;
    if (phase === 'compose') card?.querySelector('textarea')?.focus({ preventScroll: true });
    else if (focusInCard.current && phase !== 'stale') {
      card?.querySelector<HTMLButtonElement>('button:not(:disabled)')?.focus({ preventScroll: true });
    }
  }, [phase, sessionId]);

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
    window.visualViewport?.addEventListener('resize', onMove);
    window.visualViewport?.addEventListener('scroll', onMove);
    const onPointerDown = (event: PointerEvent) => {
      focusInCard.current = event.target instanceof Node && cardRef.current?.contains(event.target) === true;
    };
    document.addEventListener('pointerdown', onPointerDown, true);
    // Observer callbacks already run once per frame, just before paint: place right there.
    const observer = card && typeof ResizeObserver !== 'undefined' ? new ResizeObserver(() => place()) : null;
    if (card) observer?.observe(card);
    return () => {
      cancelAnimationFrame(frame);
      container.removeEventListener('scroll', onMove);
      window.removeEventListener('resize', onMove);
      window.visualViewport?.removeEventListener('resize', onMove);
      window.visualViewport?.removeEventListener('scroll', onMove);
      document.removeEventListener('pointerdown', onPointerDown, true);
      observer?.disconnect();
    };
  }, [visible, place, scrollRef, anchorFrom]);

  const onKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    if (e.nativeEvent.isComposing || e.key.toLowerCase() !== 'j' || (!e.ctrlKey && !e.metaKey)) return;
    e.preventDefault();
    cardRef.current?.querySelector<HTMLElement>('select:not(:disabled), button:not(:disabled), textarea:not(:disabled)')?.focus();
  };

  const writing = state.phase !== 'idle' && (state.feature === 'write' || state.feature === 'summarize');
  const screenPhase = writing && state.phase === 'running' ? state.waiting ? 'waiting' : 'streaming' : state.phase;
  if (state.phase === 'compose' && drafts.current.id !== state.sessionId) {
    drafts.current = { id: state.sessionId, write: '', summarize: '' };
  }
  return (
    <>
      {visible && (
        // Hidden until `place` has measured it (a layout effect, before the first paint); `place`
        // then owns `top` and `visibility`. These constants never change, so React never rewrites them.
        <div ref={wrapperRef} className="ai-card-wrap pointer-events-none absolute inset-x-0 z-20" style={WRAPPER_INITIAL}>
          <div className="mx-auto w-full max-w-[760px] px-3 sm:px-8">
            <div
              ref={cardRef}
              role="region"
              aria-label={writing ? 'Writing with AI' : 'AI suggestion'}
              tabIndex={-1}
              data-testid="ai-card"
              data-phase={screenPhase}
              onKeyDown={onKeyDown}
              onFocusCapture={() => { focusInCard.current = true; }}
              onBlurCapture={(e) => {
                if (e.relatedTarget instanceof Node && !e.currentTarget.contains(e.relatedTarget)) focusInCard.current = false;
              }}
              // Bounded height: the text areas scroll inside, the action row always stays visible.
              className="ai-card t-card t-rise pointer-events-auto flex flex-col overflow-hidden"
            >
              {/* Keyed by phase: a new state cross-fades in; the card itself only changes size. */}
              {state.phase === 'compose'
                ? <Composer key={state.sessionId} state={state} review={review} drafts={drafts.current} available={available} />
                : <CardBody key={state.phase} state={state} review={review} available={available} />}
            </div>
          </div>
        </div>
      )}
    </>
  );
}

type ActionKind = 'primary' | 'line' | 'quiet';

/** A card button: Accept is primary (check), Discard is outlined, Retry and Cancel are quiet. */
function Action({ label, onClick, kind, icon, testId, disabled }: {
  label: string; onClick(): void; kind: ActionKind; icon?: IconName; testId: string; disabled?: boolean;
}) {
  const variant = kind === 'primary' ? ' t-primary' : kind === 'line' ? ' t-line' : '';
  return (
    <button type="button" data-testid={testId} onClick={onClick} disabled={disabled} className={`t-btn${variant}`}>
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

export function Composer({ state, review, drafts, available }: {
  state: ComposerState; review: Pick<AiReview, 'submit' | 'chooseMode' | 'discard'>;
  drafts: Record<ComposerMode, string>; available: boolean;
}) {
  const [directions, setDirections] = useState(() => ({ ...drafts, [state.feature]: state.instruction || drafts[state.feature] }));
  const input = useRef<HTMLTextAreaElement>(null);
  const [inspect, setInspect] = useState(false);
  const mode = state.feature;
  const summary = mode === 'summarize';
  const instruction = directions[mode];
  const count = instruction.trim().length;
  const max = summary ? AI_SUMMARY_INSTRUCTION_MAX : AI_WRITE_INSTRUCTION_MAX;
  const local = summary ? null : writeRequest(state.writing, instruction);
  const whole = summary && state.summary ? summaryRequest(state.summary, instruction) : null;
  const reason = !available ? 'AI unavailable.'
    : summary && state.summary && 'reason' in state.summary ? state.summary.reason
    : count > max ? `Use at most ${max} characters.`
    : !summary && count === 0 ? 'Enter an instruction.'
    : summary && !whole ? AI_SUMMARY_TOO_LONG
    : !summary && !local ? 'Shorten the request.' : '';
  const context = summary
    ? whole?.context ?? (state.summary && 'context' in state.summary ? state.summary.context : null)
    : local?.request.context ?? state.writing.context;
  const clipped = summary ? [] : local?.clipped ?? state.writing.clipped;
  const summaryUnavailable = state.summary && 'reason' in state.summary ? state.summary.reason
    : state.summaryPossible ? undefined : state.writing.mode === 'inline' ? SUMMARY_SITE_REASON : SUMMARY_EMPTY_REASON;
  const emptyWrite = available && !summary && count === 0;
  const update = (value: string) => {
    drafts[mode] = value;
    setDirections((previous) => ({ ...previous, [mode]: value }));
  };
  const example = (value: string) => {
    update(value);
    input.current?.focus();
  };
  const submit = () => { if (!reason) review.submit(instruction); };

  return (
    <form className="ai-card__inner" onSubmit={(event) => { event.preventDefault(); submit(); }}>
      <div className="ai-card__head">
        <Icon name="ai" />
        <select aria-label="Writing mode" value={mode} onChange={(event) => review.chooseMode(event.target.value as ComposerMode)}>
          <option value="write">Write here</option>
          <option value="summarize" disabled={!!summaryUnavailable} title={summaryUnavailable} aria-description={summaryUnavailable}>
            Summarise document
          </option>
        </select>
        <span className="ai-card__count" aria-label={`${count} of ${max} characters`}>{count}/{max}</span>
      </div>
      <div className="ai-card__body ai-card__compose">
        <label className="ai-card__label" htmlFor="ai-writing-instruction">{summary ? 'Direction (optional)' : 'Instruction'}</label>
        <textarea
          ref={input}
          id="ai-writing-instruction"
          aria-describedby="ai-writing-context"
          value={instruction}
          rows={3}
          placeholder={summary ? 'For a manager…' : state.writing.mode === 'inline' ? 'What goes at the cursor?' : 'What should this step say?'}
          onChange={(event) => update(event.target.value)}
          onKeyDown={(event) => {
            if (event.key !== 'Enter' || event.shiftKey || event.nativeEvent.isComposing || event.keyCode === 229) return;
            event.preventDefault();
            submit();
          }}
        />
        {!summary && state.writing.mode === 'blocks' && (
          <div className="ai-card__actions">
            <button className="t-btn" type="button" onClick={() => example('Draft a step about ')}>Draft a step</button>
            <button className="t-btn" type="button" onClick={() => example('Before you begin, list ')}>Before you begin</button>
          </div>
        )}
        <div id="ai-writing-context" className="ai-card__row ai-card__quiet">
          <span>{summary ? 'Claude CLI receives the whole eligible document' : 'Claude CLI receives nearby text'}</span>
          <button type="button" className="t-btn" aria-expanded={inspect} onClick={() => setInspect(!inspect)}>
            {inspect ? 'Hide text' : 'View text'}
          </button>
        </div>
        {inspect && (
          <div className="ai-card__context">
            <p>{WRITING_EXCLUSIONS} Claude processes the text through its CLI.</p>
            {context && <pre data-testid="ai-context">{JSON.stringify(context, null, 2)}</pre>}
            {clipped.length > 0 && <p>Clipped fields: {clipped.join(', ')}.</p>}
          </div>
        )}
        {reason && !emptyWrite && <p id="ai-compose-reason" role="status" className="ai-card__quiet" data-testid="ai-compose-reason">{reason}</p>}
      </div>
      <div className="ai-card__footer">
        <Action label="Cancel" onClick={review.discard} testId="ai-cancel" kind="line" />
        <button type="submit" className="t-btn t-primary" disabled={!!reason}
          aria-description={emptyWrite ? reason : undefined}
          aria-describedby={reason && !emptyWrite ? 'ai-compose-reason' : undefined}>Generate</button>
      </div>
    </form>
  );
}

function BlockPreview({ content }: { content: Fragment }) {
  const preview: ReactNode[] = [];
  content.forEach((block, _offset, index) => {
    if (block.type.name === 'heading') {
      preview.push(block.attrs.level === 2 ? <h2 key={index}>{block.textContent}</h2> : <h3 key={index}>{block.textContent}</h3>);
    } else if (block.type.name === 'orderedList' || block.type.name === 'bulletList') {
      const items: ReactNode[] = [];
      block.forEach((item, _at, i) => items.push(<li key={i}>{item.textContent}</li>));
      preview.push(block.type.name === 'orderedList' ? <ol key={index}>{items}</ol> : <ul key={index}>{items}</ul>);
    } else {
      preview.push(<p key={index}>{block.textContent}</p>);
    }
  });
  return preview;
}

function Original({ text }: { text: string | undefined }) {
  return text ? <><Label>Original</Label><p data-testid="ai-original" className="ai-del mb-3 whitespace-pre-wrap">{text}</p></> : null;
}

function CardBody({ state, review, available }: { state: AiReviewState; review: AiReview; available: boolean }) {
  if (state.phase === 'idle' || state.phase === 'compose') return null;
  const writing = state.feature === 'write' || state.feature === 'summarize';
  const edit = <Action label="Edit prompt" onClick={review.editPrompt} testId="ai-edit-prompt" kind="quiet" />;
  const retry = <Action label="Retry" onClick={review.retry} testId="ai-retry" kind="quiet" icon="undo" disabled={!available} />;
  const discard = <Action label="Discard" onClick={review.discard} testId="ai-discard" kind="line" />;
  const close = <Action label="Close" onClick={review.close} testId="ai-close" kind="quiet" />;

  if (state.phase === 'running') {
    return (
      <div className="ai-card__inner">
        <Head verb={state.waiting ? 'Waiting for AI…' : RUNNING_VERB[state.feature]}
          end={<Action label="Stop" onClick={review.stop} testId="ai-stop" kind="quiet" />} />
        <div className="ai-card__body ai-card__stream overflow-y-auto">
          <Original text={state.original} />
          <p data-testid="ai-preview" className="ai-card__preview">{state.preview || (writing ? '' : '…')}</p>
        </div>
      </div>
    );
  }

  if (state.phase === 'ready') {
    const { prepared } = state;
    return (
      <div className="ai-card__inner">
        <Head verb="Ready to review" feature={FEATURE_LABEL[state.feature]} />
        <div className="ai-card__body ai-card__scroll" data-testid="ai-scroll" aria-label={writing ? 'Insertion preview' : 'Original and suggested text'}>
          <Original text={state.original} />
          <Label>{writing ? 'Insert here' : 'Suggestion'}</Label>
          {prepared.kind === 'write_blocks' ? (
            <div data-testid="ai-suggestion" className="ai-draft"><BlockPreview content={prepared.content} /></div>
          ) : prepared.kind === 'write_inline' ? (
            <p data-testid="ai-suggestion" className="ai-draft ai-inline-seam">
              <span>{prepared.before}</span><strong>{prepared.inserted}</strong><span>{prepared.after}</span>
            </p>
          ) : prepared.kind === 'ordered_list' ? (
            <ol data-testid="ai-suggestion" className="ai-ins list-decimal">
              {prepared.steps.map((step, i) => <li key={i}>{step}</li>)}
            </ol>
          ) : (
            <p data-testid="ai-suggestion" className="ai-ins whitespace-pre-wrap">{prepared.previewText}</p>
          )}
        </div>
        <div className="ai-card__footer">
          {!writing && <span className="t-meta" data-testid="ai-meta">{[state.model, elapsed(state.durationMs)].filter(Boolean).join(' · ')}</span>}
          <Action label="Accept" onClick={review.accept} testId="ai-accept" kind="primary" icon="check" />
          {discard}{retry}{writing && edit}
        </div>
      </div>
    );
  }

  const failed = state.phase === 'failed';
  const recover = state.phase === 'stale' && state.recoverable;
  const stopped = state.phase === 'stopped';
  const unchanged = state.phase === 'unchanged';
  const message = unchanged && state.feature === 'shorten' ? 'No shorter version suggested.' : stopped ? 'Draft stopped.' : unchanged ? (writing ? 'No changes suggested.' : 'No changes suggested') : state.message;
  return (
    <div className="ai-card__inner">
      <Head verb={stopped ? 'Stopped' : unchanged ? 'No changes' : failed ? "Couldn't finish" : 'Heads up'}
        feature={FEATURE_LABEL[state.feature]} icon={failed ? 'alert' : 'ai'} />
      <div className="ai-card__body ai-card__scroll">
        {'original' in state && <Original text={state.original} />}
        <p role={failed ? 'alert' : undefined} data-testid="ai-message" className="ai-card__message">{message}</p>
      </div>
      <div className="ai-card__footer">
        {failed && state.refresh && <Action label="Refresh" onClick={review.refresh} kind="quiet" testId="ai-refresh" />}
        {((failed && state.canRetry) || stopped || recover) && retry}
        {((failed && state.canEdit) || recover || (writing && stopped)) && edit}
        {(writing && failed && !state.refresh) || stopped ? discard : close}
      </div>
    </div>
  );
}
