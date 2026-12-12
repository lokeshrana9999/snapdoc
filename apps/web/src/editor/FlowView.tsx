/**
 * The flow NodeView shell: decides the mode (view / source / review), shows the toolbar only
 * while the block is focused or selected and the document is editable, and owns the single
 * commit path (one history-isolated transaction per action, see flow/commit.ts). The parts
 * (canvas, source panel, review) only call back with a graph or source; none touches the editor.
 */
import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent } from 'react';
import { NodeViewWrapper, type ReactNodeViewProps } from '@tiptap/react';
import { AI_FLOW_INSTRUCTION_MAX } from '@snapdoc/contracts';
import { parse, scene, serialize, type FlowGraph, type ParseResult } from '@snapdoc/flow';
import { useAiStatus } from '../ai';
import { Icon } from '../shell/Icon';
import { commitFlowSource } from './flow/commit';
import { FlowCanvas } from './flow/FlowCanvas';
import { FlowReview } from './flow/FlowReview';
import { FOCUS_CLASS } from './flow/motion';
import { SceneSvg } from './flow/SceneSvg';
import { SourcePanel } from './flow/SourcePanel';
import type { CommitResult } from './flow/types';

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

export function FlowBlockView({ node, selected, editor, getPos }: ReactNodeViewProps) {
  const source = String(node.attrs.source ?? '');
  const parsed = useMemo(() => safeParse(source), [source]);
  const editable = editor.isEditable;
  const { status: aiStatus } = useAiStatus();
  const aiAvailable = aiStatus?.available === true;

  const [mode, setMode] = useState<Mode>({ kind: 'view' });
  const [focusWithin, setFocusWithin] = useState(false);
  const [status, setStatus] = useState('');
  const [instruction, setInstruction] = useState('');
  const wrapper = useRef<HTMLDivElement>(null);
  const sourceButton = useRef<HTMLButtonElement>(null);
  const changeButton = useRef<HTMLButtonElement>(null);

  // Read-only documents (a restored version preview) never keep an editing layer open.
  useEffect(() => {
    if (!editable) setMode({ kind: 'view' });
  }, [editable]);

  const active = editable && (selected || focusWithin || mode.kind !== 'view');

  const commitSource = useCallback((next: string): CommitResult => {
    if (!editor.isEditable) return { ok: false, message: 'This version is read-only.' };
    const result = commitFlowSource(editor.view, () => getPos(), source, next);
    if (!result.ok) setStatus(result.message);
    return result;
  }, [editor, getPos, source]);

  const commitGraph = useCallback((next: FlowGraph): CommitResult => commitSource(serialize(next)), [commitSource]);

  const closeLayer = (focusTarget: HTMLElement | null) => {
    setMode({ kind: 'view' });
    // Focus returns to the control that opened the layer once it re-renders.
    requestAnimationFrame(() => focusTarget?.focus());
  };

  const startChange = (event: FormEvent) => {
    event.preventDefault();
    const text = instruction.trim();
    if (!parsed.ok || !text) return;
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
          <SourcePanel source={source} onApply={commitSource} onClose={() => closeLayer(sourceButton.current)} />
        </div>
      ) : mode.kind === 'review' ? (
        <div data-flow-interactive>
          <FlowReview
            mode="change"
            current={mode.base}
            baseSource={mode.baseSource}
            liveSource={source}
            instruction={mode.instruction}
            onAccept={(next) => {
              const result = commitSource(serialize(next));
              if (result.ok) {
                setInstruction('');
                closeLayer(changeButton.current ?? sourceButton.current);
              }
              return result;
            }}
            onClose={() => closeLayer(changeButton.current ?? sourceButton.current)}
          />
        </div>
      ) : parsed.ok ? (
        editable ? (
          <div data-flow-interactive>
            <FlowCanvas graph={parsed.graph} editable={editable} active={active} onCommit={commitGraph} onStatus={setStatus} />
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
          {aiAvailable && parsed.ok && mode.kind === 'view' && (
            <form className="flow-ask" onSubmit={startChange}>
              <input
                className={`t-input ${FOCUS_CLASS}`}
                aria-label="Map instruction"
                placeholder="Change this map… e.g. add a failed pilot branch"
                maxLength={AI_FLOW_INSTRUCTION_MAX}
                value={instruction}
                onChange={(e) => setInstruction(e.target.value)}
              />
              <button ref={changeButton} type="submit" className={`t-btn t-ai ${FOCUS_CLASS}`} disabled={!instruction.trim()}>
                <Icon name="ai" />
                Change map
              </button>
            </form>
          )}
        </div>
      )}
      <span className="flow-status" role="status" aria-live="polite" data-flow-status>{status}</span>
    </NodeViewWrapper>
  );
}
