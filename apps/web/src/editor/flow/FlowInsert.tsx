/**
 * The `/flow` chooser: Start blank, From steps (offline, from the numbered headings) or Generate
 * (AI, only when a provider is ready). It owns no document state: the host (FlowInsertHost.tsx, which
 * loads this file on demand) inserts through `onInsert` at the placeholder's line, and Cancel /
 * Escape change nothing.
 */
import { memo, useEffect, useMemo, useRef, useState, type FormEvent, type KeyboardEvent, type MutableRefObject } from 'react';
import { AI_FLOW_INSTRUCTION_MAX } from '@snapdoc/contracts';
import { MAX_STEPS, blankGraph, graphFromSteps } from '@snapdoc/flow';
import { Icon } from '../../shell/Icon';
import { FlowReview } from './FlowReview';
import { FOCUS_CLASS, enter } from './motion';
import type { FlowInsertProps } from './types';
import { useAiAvailable } from './useAiAvailable';
import './flow-insert.css';

export interface FlowInsertViewProps extends FlowInsertProps {
  /** Numbered step headings of the document, from `collectStepTitles`. */
  titles?: readonly string[];
}

type Mode = 'choose' | 'steps' | 'generate';

const NO_TITLES: readonly string[] = [];
const btn = (...names: string[]) => [FOCUS_CLASS, 't-btn', ...names].join(' ');

/** The text of the Generate form; it outlives the form (which is replaced while the review is open). */
function GenerateForm({ draft, onSubmit }: { draft: MutableRefObject<string>; onSubmit(text: string): void }) {
  const input = useRef<HTMLInputElement>(null);
  const [instruction, setInstruction] = useState(draft.current);
  // The form is mounted exactly when the instruction should take focus (Generate chosen, or back from the review).
  useEffect(() => input.current?.focus(), []);
  const submit = (event: FormEvent) => {
    event.preventDefault();
    const text = instruction.trim();
    if (text) onSubmit(text);
  };
  return (
    <form className="flow-insert-panel" onSubmit={submit}>
      <input
        ref={input}
        type="text"
        aria-label="Map instruction"
        className={`${FOCUS_CLASS} t-input flow-insert-input`}
        placeholder="Describe the process, eg how a refund is approved"
        maxLength={AI_FLOW_INSTRUCTION_MAX}
        value={instruction}
        onChange={(e) => {
          draft.current = e.target.value;
          setInstruction(e.target.value);
        }}
      />
      <div className="flow-insert-actions">
        <button type="submit" className={btn('t-primary')} disabled={!instruction.trim()}>Generate map</button>
      </div>
    </form>
  );
}

/** The step preview. Only mounted for "From steps", so the graph is built only when it is shown and only when the titles change. */
function StepsPanel({ titles, onInsert }: { titles: readonly string[]; onInsert(graph: NonNullable<ReturnType<typeof graphFromSteps>>): void }) {
  const steps = useMemo(() => graphFromSteps(titles), [titles]);
  return (
    <section className="flow-insert-panel" aria-label="Steps from headings">
      {steps ? (
        <>
          <p className="t-meta flow-insert-count" data-flow-count>{titles.length} {titles.length === 1 ? 'step' : 'steps'}</p>
          {titles.length > MAX_STEPS && (
            <p className="t-chip t-chip--caution flow-insert-note">
              <Icon name="alert" size={14} />
              Only the first {MAX_STEPS} steps are used
            </p>
          )}
          <ol className="flow-insert-steps" aria-label="Step preview">
            {steps.nodes.map((node) => <li key={node.id}>{node.label}</li>)}
          </ol>
        </>
      ) : (
        <p className="t-meta flow-insert-note">No numbered headings found. Number your step headings (Step 1, 2. ...) to build a map from them.</p>
      )}
      <div className="flow-insert-actions">
        <button type="button" className={btn('t-primary')} disabled={!steps} onClick={() => steps && onInsert(steps)}>Insert map</button>
      </div>
    </section>
  );
}

/** Memoised: the host re-positions the chooser on scroll without re-rendering its content. */
export const FlowInsert = memo(function FlowInsert({ onInsert, onCancel, titles = NO_TITLES }: FlowInsertViewProps) {
  const root = useRef<HTMLDivElement>(null);
  const instruction = useRef('');
  const [mode, setMode] = useState<Mode>('choose');
  /** The instruction being reviewed; set while the AI review is on screen. */
  const [reviewing, setReviewing] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const aiAvailable = useAiAvailable();

  // Appear like every flow layer, with the first choice focused so the keyboard can go straight on.
  useEffect(() => {
    const el = root.current;
    if (!el) return;
    enter(el);
    el.querySelector('button')?.focus();
  }, []);

  const generating = mode === 'generate' && aiAvailable;
  const insert = (graph: Parameters<typeof onInsert>[0]) => {
    const result = onInsert(graph);
    setError(result.ok ? null : result.message);
    return result;
  };

  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (event.key !== 'Escape' || event.nativeEvent.isComposing) return;
    event.preventDefault();
    event.stopPropagation();
    if (reviewing !== null) setReviewing(null);
    else onCancel();
  };

  return (
    <div ref={root} role="dialog" aria-label="New process map" className="t-card flow-insert" onKeyDown={onKeyDown}>
      <p className="flow-insert-title">New process map</p>
      {reviewing !== null ? (
        <FlowReview
          mode="generate"
          current={null}
          baseSource=""
          liveSource=""
          instruction={reviewing}
          onAccept={(next) => onInsert(next)}
          onClose={() => setReviewing(null)}
        />
      ) : (
        <>
          <div className="flow-insert-choices">
            <button type="button" className={btn('t-line')} onClick={() => insert(blankGraph())}>Start blank</button>
            <button type="button" className={btn('t-soft')} aria-expanded={mode === 'steps'} onClick={() => setMode('steps')}>From steps</button>
            {aiAvailable && (
              <button type="button" className={btn('t-ai')} aria-expanded={generating} onClick={() => setMode('generate')}>
                <Icon name="ai" />
                Generate
              </button>
            )}
          </div>

          {mode === 'steps' && <StepsPanel titles={titles} onInsert={insert} />}

          {generating && <GenerateForm draft={instruction} onSubmit={setReviewing} />}

          {error && <p role="alert" className="flow-insert-error">{error}</p>}
          <div className="flow-insert-foot">
            <button type="button" className={btn()} onClick={onCancel}>Cancel</button>
          </div>
        </>
      )}
    </div>
  );
});
