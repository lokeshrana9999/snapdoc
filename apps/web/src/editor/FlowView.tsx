/**
 * The flow NodeView shell: decides the mode (view / source / review), shows the toolbar only
 * while the block is focused or selected and the document is editable, and owns the single
 * commit path (one history-isolated transaction per action, see flow/commit.ts). The parts
 * (canvas, source panel, review) only call back with a graph or source; none touches the editor.
 */
import { lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState, type FormEvent, type MutableRefObject, type RefObject } from 'react';
import { NodeViewWrapper, type ReactNodeViewProps } from '@tiptap/react';
import { AI_FLOW_INSTRUCTION_MAX } from '@snapdoc/contracts';
import { parse, scene, serialize, type FlowGraph, type ParseResult } from '@snapdoc/flow';
import { Icon } from '../shell/Icon';
import { perfRender } from '../perf';
import { commitFlowSource } from './flow/commit';
import { loadFlowCanvas, loadFlowReview, loadSourcePanel, preloadMapLayers } from './flow/loadFlowEditing';
// The editing layers' code loads on demand (see loadFlowEditing.ts); their stylesheets stay with the
// page's, so a layer is styled from its first frame and the cascade keeps its order.
import './flow/flow-canvas.css';
import './flow/flow-review.css';
import './flow/flow-source.css';
import { FOCUS_CLASS } from './flow/motion';
import { SceneSvg } from './flow/SceneSvg';
import type { CommitResult } from './flow/types';
import { useAiAvailable } from './flow/useAiAvailable';

const FlowCanvas = lazy(() => loadFlowCanvas().then((m) => ({ default: m.FlowCanvas })));
const FlowReview = lazy(() => loadFlowReview().then((m) => ({ default: m.FlowReview })));
const SourcePanel = lazy(() => loadSourcePanel().then((m) => ({ default: m.SourcePanel })));

type Mode = { kind: 'view' } | { kind: 'source' } | { kind: 'review'; instruction: string; baseSource: string; base: FlowGraph };

function safeParse(source: string): ParseResult {
  try {
    return parse(source);
  } catch (error) {
    return { ok: false, reason: 'invalid', errors: [error instanceof Error ? error.message : 'could not read this diagram'] };
  }
}

/** Read-only drawing for a valid graph that the canvas cannot take (never throws). */
function StaticScene({ graph }: { graph: FlowGraph }) {
  try {
    return <SceneSvg node={scene(graph, { palette: 'screen' })} />;
  } catch {
    return null;
  }
}

/**
 * What an editable map shows while the canvas code loads: the same drawing, in the canvas's own
 * wrapper (same classes, so the same box), so the map is on screen from the first paint and the
 * canvas takes its place without a change. The overlay (hit targets, tools) arrives with the canvas.
 */
function CanvasFallback({ graph }: { graph: FlowGraph }) {
  return (
    <div className="flow-canvas is-editable">
      <div className="flow-stage">
        <StaticScene graph={graph} />
      </div>
    </div>
  );
}

/**
 * The "Change this map…" form. It owns what is typed, so a keystroke renders this form and
 * nothing else (not the shell, not the canvas). The text outlives the form (the toolbar hides
 * when the block loses focus, and the form is replaced while a review is open) through `draft`,
 * which the shell clears after an accepted change. Renders nothing unless AI is ready; the
 * availability subscription lives here so a status refresh never re-renders the map itself.
 */
function MapInstruction({
  draft,
  buttonRef,
  onStart,
}: {
  draft: MutableRefObject<string>;
  buttonRef: RefObject<HTMLButtonElement | null>;
  onStart(text: string): void;
}) {
  const aiAvailable = useAiAvailable();
  const [text, setText] = useState(draft.current);
  if (!aiAvailable) return null;
  const submit = (event: FormEvent) => {
    event.preventDefault();
    const trimmed = text.trim();
    if (trimmed) onStart(trimmed);
  };
  return (
    <form className="flow-ask" onSubmit={submit}>
      <input
        className={`t-input ${FOCUS_CLASS}`}
        aria-label="Map instruction"
        placeholder="Change this map… e.g. add a failed pilot branch"
        maxLength={AI_FLOW_INSTRUCTION_MAX}
        value={text}
        onChange={(e) => {
          draft.current = e.target.value;
          setText(e.target.value);
        }}
      />
      <button ref={buttonRef} type="submit" className={`t-btn t-ai ${FOCUS_CLASS}`} disabled={!text.trim()}>
        <Icon name="ai" />
        Change map
      </button>
    </form>
  );
}

export function FlowBlockView({ node, selected, editor, getPos }: ReactNodeViewProps) {
  perfRender('FlowBlockView');
  const source = String(node.attrs.source ?? '');
  const parsed = useMemo(() => safeParse(source), [source]);
  const editable = editor.isEditable;

  const [mode, setMode] = useState<Mode>({ kind: 'view' });
  const [focusWithin, setFocusWithin] = useState(false);
  const [status, setStatus] = useState('');
  /** What is typed in the map instruction; the form keeps its own copy for rendering. */
  const instruction = useRef('');
  const wrapper = useRef<HTMLDivElement>(null);
  const sourceButton = useRef<HTMLButtonElement>(null);
  const changeButton = useRef<HTMLButtonElement>(null);
  // The latest position getter, so the commit callbacks (and with them the canvas props) do not
  // change identity when the node view re-renders.
  const getPosRef = useRef(getPos);
  getPosRef.current = getPos;

  // Read-only documents (a restored version preview) never keep an editing layer open.
  useEffect(() => {
    if (!editable) setMode((current) => (current.kind === 'view' ? current : { kind: 'view' }));
  }, [editable]);

  const active = editable && (selected || focusWithin || mode.kind !== 'view');
  // The user is on this map: its next layers (Source, Change map) are fetched before they are asked for.
  useEffect(() => {
    if (active) preloadMapLayers();
  }, [active]);
  /** While a layer's code loads the map stays on screen (a raw block has nothing to keep). */
  const layerFallback = parsed.ok ? <StaticScene graph={parsed.graph} /> : null;

  const commitSource = useCallback((next: string): CommitResult => {
    if (!editor.isEditable) return { ok: false, message: 'This version is read-only.' };
    const result = commitFlowSource(editor.view, () => getPosRef.current(), source, next);
    if (!result.ok) setStatus(result.message);
    return result;
  }, [editor, source]);

  const commitGraph = useCallback((next: FlowGraph): CommitResult => commitSource(serialize(next)), [commitSource]);

  const closeLayer = (focusTarget: HTMLElement | null) => {
    setMode({ kind: 'view' });
    // Focus returns to the control that opened the layer once it re-renders.
    requestAnimationFrame(() => focusTarget?.focus());
  };

  const startChange = (text: string) => {
    if (!parsed.ok) return;
    setMode({ kind: 'review', instruction: text, baseSource: source, base: parsed.graph });
  };

  return (
    <NodeViewWrapper
      ref={wrapper}
      className={`flow-view${selected ? ' ProseMirror-selectednode' : ''}`}
      contentEditable={false}
      data-flow={parsed.ok ? 'scene' : 'raw'}
      data-flow-state={mode.kind}
      data-focused={active ? 'true' : 'false'}
      onFocus={() => setFocusWithin(true)}
      onBlur={(event: React.FocusEvent) => {
        if (!wrapper.current?.contains(event.relatedTarget as Node | null)) setFocusWithin(false);
      }}
    >
      <div className="flow-head">
        <Icon name="map" />
        <b>Process map</b>
        {parsed.ok && <span className="flow-count">· {parsed.graph.nodes.length} {parsed.graph.nodes.length === 1 ? 'step' : 'steps'}</span>}
      </div>

      {mode.kind === 'source' ? (
        <div data-flow-interactive>
          <Suspense fallback={layerFallback}>
            <SourcePanel source={source} onApply={commitSource} onClose={() => closeLayer(sourceButton.current)} />
          </Suspense>
        </div>
      ) : mode.kind === 'review' ? (
        <div data-flow-interactive>
          <Suspense fallback={layerFallback}>
          <FlowReview
            mode="change"
            current={mode.base}
            baseSource={mode.baseSource}
            liveSource={source}
            instruction={mode.instruction}
            onAccept={(next) => {
              const result = commitSource(serialize(next));
              if (result.ok) {
                instruction.current = '';
                closeLayer(changeButton.current ?? sourceButton.current);
              }
              return result;
            }}
            onClose={() => closeLayer(changeButton.current ?? sourceButton.current)}
          />
          </Suspense>
        </div>
      ) : parsed.ok ? (
        editable ? (
          <div data-flow-interactive>
            <Suspense fallback={<CanvasFallback graph={parsed.graph} />}>
              <FlowCanvas graph={parsed.graph} editable={editable} active={active} onCommit={commitGraph} onStatus={setStatus} />
            </Suspense>
          </div>
        ) : (
          <StaticScene graph={parsed.graph} />
        )
      ) : (
        <>
          <span className="flow-tag">
            Kept as written: {parsed.reason === 'version' ? 'needs a newer Snapdoc' : parsed.errors[0] ?? 'not a valid diagram'}
          </span>
          <pre className="flow-source">{source}</pre>
        </>
      )}

      {active && (
        <div className="flow-toolbar" role="toolbar" aria-label="Process map" data-flow-interactive>
          <button
            ref={sourceButton}
            type="button"
            className={`t-btn t-line ${FOCUS_CLASS}`}
            aria-pressed={mode.kind === 'source'}
            onClick={() => (mode.kind === 'source' ? closeLayer(sourceButton.current) : setMode({ kind: 'source' }))}
          >
            <Icon name="source" />
            Source
          </button>
          {parsed.ok && mode.kind === 'view' && <MapInstruction draft={instruction} buttonRef={changeButton} onStart={startChange} />}
        </div>
      )}
      <span className="flow-status" role="status" aria-live="polite" data-flow-status>{status}</span>
    </NodeViewWrapper>
  );
}
