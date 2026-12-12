/**
 * The `/flow` chooser: Start blank, From steps (offline, from the numbered headings) or Generate
 * (AI, only when a provider is ready). It owns no document state: the host inserts through
 * `onInsert` at the placeholder's line, and Cancel / Escape change nothing.
 */
import { useEffect, useRef, useState, type FormEvent, type KeyboardEvent } from 'react';
import { createPortal } from 'react-dom';
import type { Editor } from '@tiptap/core';
import { useEditorState } from '@tiptap/react';
import { AI_FLOW_INSTRUCTION_MAX } from '@snapdoc/contracts';
import { MAX_STEPS, blankGraph, graphFromSteps, serialize } from '@snapdoc/flow';
import { useAiStatus } from '../../ai';
import { Icon } from '../../shell/Icon';
import { FlowReview } from './FlowReview';
import { cancelPlaceholder, flowPlaceholderPos, insertAtPlaceholder } from './insert';
import { FOCUS_CLASS, enter } from './motion';
import { collectStepTitles } from './steps';
import type { FlowInsertProps } from './types';
import './flow-insert.css';

export interface FlowInsertViewProps extends FlowInsertProps {
  /** Numbered step headings of the document, from `collectStepTitles`. */
  titles?: readonly string[];
}

type Mode = 'choose' | 'steps' | 'generate';

const NO_TITLES: readonly string[] = [];
const btn = (...names: string[]) => [FOCUS_CLASS, 't-btn', ...names].join(' ');

export function FlowInsert({ onInsert, onCancel, titles = NO_TITLES }: FlowInsertViewProps) {
  const root = useRef<HTMLDivElement>(null);
  const instructionRef = useRef<HTMLInputElement>(null);
  const [mode, setMode] = useState<Mode>('choose');
  const [instruction, setInstruction] = useState('');
  /** The instruction being reviewed; set while the AI review is on screen. */
  const [reviewing, setReviewing] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const { status } = useAiStatus();
  const aiAvailable = status?.available === true;

  // Appear like every flow layer, with the first choice focused so the keyboard can go straight on.
  useEffect(() => {
    const el = root.current;
    if (!el) return;
    enter(el);
    el.querySelector('button')?.focus();
  }, []);

  const generating = mode === 'generate' && aiAvailable;
  useEffect(() => {
    if (generating && reviewing === null) instructionRef.current?.focus();
  }, [generating, reviewing]);

  const steps = graphFromSteps(titles);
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

  const submitInstruction = (event: FormEvent) => {
    event.preventDefault();
    const text = instruction.trim();
    if (text) setReviewing(text);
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

          {mode === 'steps' && (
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
                <button type="button" className={btn('t-primary')} disabled={!steps} onClick={() => steps && insert(steps)}>Insert map</button>
              </div>
            </section>
          )}

          {generating && (
            <form className="flow-insert-panel" onSubmit={submitInstruction}>
              <input
                ref={instructionRef}
                type="text"
                aria-label="Map instruction"
                className={`${FOCUS_CLASS} t-input flow-insert-input`}
                placeholder="Describe the process, eg how a refund is approved"
                maxLength={AI_FLOW_INSTRUCTION_MAX}
                value={instruction}
                onChange={(e) => setInstruction(e.target.value)}
              />
              <div className="flow-insert-actions">
                <button type="submit" className={btn('t-primary')} disabled={!instruction.trim()}>Generate map</button>
              </div>
            </form>
          )}

          {error && <p role="alert" className="flow-insert-error">{error}</p>}
          <div className="flow-insert-foot">
            <button type="button" className={btn()} onClick={onCancel}>Cancel</button>
          </div>
        </>
      )}
    </div>
  );
}

const WIDTH = 400;
const MIN_ROOM = 240;

/** Puts the chooser under the placeholder line while one exists; it closes when the placeholder goes. */
export function FlowInsertHost({ editor }: { editor: Editor }) {
  const open = useEditorState({
    editor,
    selector: ({ editor: e }) => {
      const pos = flowPlaceholderPos(e.state);
      return pos === null ? null : { pos, titles: collectStepTitles(e.state.doc) };
    },
  });
  const [, redraw] = useState(0);
  const isOpen = open !== null;
  useEffect(() => {
    if (!isOpen) return;
    const again = () => redraw((n) => n + 1);
    window.addEventListener('resize', again);
    document.addEventListener('scroll', again, true);
    return () => {
      window.removeEventListener('resize', again);
      document.removeEventListener('scroll', again, true);
    };
  }, [isOpen]);
  if (!open || editor.isDestroyed) return null;

  let coords: { left: number; top: number; bottom: number };
  try {
    coords = editor.view.coordsAtPos(open.pos);
  } catch {
    return null;
  }
  const roomBelow = window.innerHeight - coords.bottom - 20;
  const below = roomBelow >= MIN_ROOM || roomBelow >= coords.top - 20;
  const width = Math.min(WIDTH, window.innerWidth - 16);
  const style = {
    left: Math.max(8, Math.min(coords.left, window.innerWidth - width - 8)),
    width,
    ...(below
      ? { top: coords.bottom + 8, maxHeight: Math.max(160, roomBelow) }
      : { bottom: window.innerHeight - coords.top + 8, maxHeight: Math.max(160, coords.top - 20) }),
  };

  const cancel = () => {
    const pos = cancelPlaceholder(editor.view);
    if (pos === null) editor.commands.focus();
    else editor.chain().focus().setTextSelection(Math.min(pos, editor.state.doc.content.size)).run();
  };
  const insert: FlowInsertProps['onInsert'] = (graph) => {
    const result = insertAtPlaceholder(editor.view, serialize(graph));
    if (result.ok) editor.commands.focus();
    return result;
  };

  return createPortal(
    <div className="flow-insert-anchor" style={style}>
      <FlowInsert titles={open.titles} onInsert={insert} onCancel={cancel} />
    </div>,
    document.body,
  );
}
