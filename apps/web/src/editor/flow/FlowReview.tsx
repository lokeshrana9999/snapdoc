/**
 * The AI review for a process map: one provisional layer that shows the proposed map next to the
 * original, with Accept, Discard, Retry. A thin binding of `flowReviewController` (all run logic
 * and message wording live there). DOM hooks are the "Review" part of the flow-editor contract in
 * plans/phase75/7.5b-agent-rules.md.
 *
 * Nothing edits the document except `onAccept`, called once from Accept. Unmounting is how
 * navigation, a document switch and a version restore abort the run: the NodeView or chooser
 * goes away and the cleanup disposes the controller.
 */
import { useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore, type KeyboardEvent, type ReactNode } from 'react';
import { scene, type FlowGraph, type GraphDiff } from '@snapdoc/flow';
import { runAi } from '../../ai';
import { Icon } from '../../shell/Icon';
import './flow-review.css';
import {
  createFlowReviewController, graphFromLive, MSG_STALE_MAP,
  type FlowReviewController, type FlowReviewState,
} from './flowReviewController';
import { enter, FOCUS_CLASS, staggerEntrance } from './motion';
import { SceneSvg } from './SceneSvg';
import type { FlowReviewProps } from './types';

const plural = (n: number, one: string, many: string): string => `${n} ${n === 1 ? one : many}`;
const countsOf = (graph: FlowGraph): string => `${plural(graph.nodes.length, 'step', 'steps')}, ${plural(graph.edges.length, 'link', 'links')}`;
const seconds = (ms: number): string => `${(ms / 1000).toFixed(1)} s`;

/** The scene for a graph, or null when it cannot be built (never throws into React). */
function sceneOf(graph: FlowGraph | null): ReturnType<typeof scene> | null {
  if (!graph) return null;
  try {
    return scene(graph, { palette: 'screen' });
  } catch {
    return null;
  }
}

interface ReadyProps {
  original: FlowGraph | null;
  proposed: FlowGraph;
  diff: GraphDiff;
  summary: string;
  meta: string;
  accepted: boolean;
  refusal: string | null;
  onAccept(): void;
  onDiscard(): void;
}

/** Remounted per proposal (keyed by runId), so the view always starts on Proposed. */
function Ready({ original, proposed, diff, summary, meta, accepted, refusal, onAccept, onDiscard }: ReadyProps) {
  const [showing, setShowing] = useState<'proposed' | 'original'>('proposed');
  const figure = useRef<HTMLDivElement>(null);
  const hasOriginal = original !== null;
  const view = hasOriginal ? showing : 'proposed';
  const graph = view === 'proposed' ? proposed : original;
  // Both scenes are built once per proposal: a toggle remounts the drawing (below) but not its tree.
  const trees = useMemo(() => ({ original: sceneOf(original), proposed: sceneOf(proposed) }), [original, proposed]);
  const tree = view === 'proposed' ? trees.proposed : trees.original;

  // The drawing is remounted per view (key below), so `data-enter` never leaks from one graph's
  // elements to another's. The scene emits `g[data-node]`; entering nodes are marked and faded in
  // in stable id order (proposal order). The animations start before first paint: with
  // fill 'backwards' they hold opacity 0 until their offset, so there is no flash of full nodes.
  // Under reduced motion `staggerEntrance` returns nothing and the nodes are final at once.
  useLayoutEffect(() => {
    const root = figure.current;
    if (!root || view !== 'proposed') return;
    const added = new Set(diff.addedNodes);
    const entering: Element[] = [];
    // One pass over the drawing, then a lookup per entering node (the first element wins, as before).
    const byId = new Map<string, Element>();
    for (const g of root.querySelectorAll('g[data-node]')) {
      const id = g.getAttribute('data-node');
      if (id !== null && !byId.has(id)) byId.set(id, g);
    }
    for (const node of proposed.nodes) {
      if (!added.has(node.id)) continue;
      const el = byId.get(node.id);
      if (!el) continue;
      el.setAttribute('data-enter', '');
      entering.push(el);
    }
    const animations = staggerEntrance(entering);
    return () => {
      for (const animation of animations) animation.cancel();
    };
  }, [view, proposed, diff]);

  return (
    <>
      <div className="flow-review-bar">
        <span className="flow-review-counts">{graph ? countsOf(graph) : ''}</span>
        {/* A segmented pair: the pressed one is the map on screen (aria-pressed, never colour alone). */}
        <div className="flow-review-seg" role="group" aria-label="Map view">
          <button
            type="button"
            className={`t-btn flow-review-toggle ${FOCUS_CLASS}`}
            aria-pressed={view === 'original'}
            disabled={!hasOriginal}
            onClick={() => setShowing('original')}
          >
            Original
          </button>
          <button
            type="button"
            className={`t-btn flow-review-toggle ${FOCUS_CLASS}`}
            aria-pressed={view === 'proposed'}
            onClick={() => setShowing('proposed')}
          >
            Proposed
          </button>
        </div>
      </div>
      <div ref={figure} className="flow-review-figure">
        <div key={view}>{tree && <SceneSvg node={tree} />}</div>
      </div>
      <p className="t-chip t-chip--proposal flow-review-summary" data-flow-diff aria-live="polite">
        <Icon name="ai" />
        <span>{summary}</span>
      </p>
      {refusal && (
        <p className="flow-review-message" role="alert">
          <Icon name="alert" />
          <span>{refusal}</span>
        </p>
      )}
      <div className="flow-review-actions">
        <button type="button" className={`t-btn t-primary ${FOCUS_CLASS}`} disabled={accepted} onClick={onAccept}>
          <Icon name="check" />
          Accept
        </button>
        <button type="button" className={`t-btn t-line ${FOCUS_CLASS}`} onClick={onDiscard}>Discard</button>
        {/* Model and timing are a visual footnote; they vary run to run, so keep them out of the a11y tree. */}
        {meta && <span className="t-meta flow-review-meta" aria-hidden="true">{meta}</span>}
      </div>
    </>
  );
}

function useControllerState(controller: FlowReviewController): FlowReviewState {
  return useSyncExternalStore(controller.subscribe, controller.getState, controller.getState);
}

export function FlowReview({ mode, current, baseSource, liveSource, instruction, onAccept, onClose }: FlowReviewProps) {
  const controller = useMemo(() => createFlowReviewController({ run: runAi }), []);
  const state = useControllerState(controller);
  // What the run was started against; a stale Retry moves it to the live map.
  const [base, setBase] = useState({ graph: current, source: baseSource });
  const [retryError, setRetryError] = useState<string | null>(null);
  const [refusal, setRefusal] = useState<string | null>(null);
  const section = useRef<HTMLElement>(null);
  const latest = useRef({ onAccept, onClose, mode, instruction, graph: base.graph });
  latest.current = { onAccept, onClose, mode, instruction, graph: base.graph };

  // Edits that landed during the run or the review make the proposal stale, whatever state we are in.
  const stale = mode === 'change' && liveSource !== base.source;
  const phase = stale ? 'stale' : state.phase === 'idle' ? 'running' : state.phase === 'closed' ? 'running' : state.phase;

  useEffect(() => {
    const { mode: m, instruction: text, graph } = latest.current;
    controller.start({ mode: m, current: graph, instruction: text });
    return () => controller.dispose();
  }, [controller]);

  useEffect(() => {
    if (stale) controller.markStale();
  }, [stale, controller]);

  // The run ended as canceled without the user asking: close quietly.
  useEffect(() => {
    if (state.phase === 'closed') latest.current.onClose();
  }, [state.phase]);

  // Fade the layer in once.
  useEffect(() => {
    const el = section.current;
    const animation = el ? enter(el) : null;
    return () => animation?.cancel();
  }, []);

  // Focus the first action whenever the state changes.
  useEffect(() => {
    section.current?.querySelector<HTMLButtonElement>('.flow-review-actions button:not([disabled])')?.focus();
  }, [phase]);

  const discard = () => {
    controller.cancel();
    onClose();
  };

  const accept = () => {
    const proposed = controller.accept();
    if (!proposed) return;
    const result = latest.current.onAccept(proposed);
    if (!result.ok) setRefusal(result.message);
  };

  const retryFromLive = () => {
    const live = graphFromLive(liveSource);
    if (!live.ok) {
      setRetryError(live.message);
      return;
    }
    setRetryError(null);
    setRefusal(null);
    setBase({ graph: live.graph, source: liveSource });
    controller.start({ mode: 'change', current: live.graph, instruction });
  };

  const retry = () => {
    setRefusal(null);
    controller.retry();
  };

  const onKeyDown = (event: KeyboardEvent<HTMLElement>) => {
    if (event.nativeEvent.isComposing) return;
    if (event.key === 'Escape') {
      event.preventDefault();
      event.stopPropagation();
      discard();
    } else if (event.key === 'o' && !event.metaKey && !event.ctrlKey && !event.altKey && phase === 'ready' && mode === 'change') {
      event.preventDefault();
      // The segmented pair: `o` presses whichever view is not showing.
      section.current?.querySelector<HTMLButtonElement>('.flow-review-toggle[aria-pressed="false"]:not(:disabled)')?.click();
    }
  };

  // Header row: the state in an icon and a verb, so it never rests on colour alone.
  let head: { icon: 'ai' | 'alert'; verb: ReactNode };
  let body;
  if (phase === 'ready' && state.phase === 'ready') {
    head = { icon: 'ai', verb: 'Ready to review' };
    const meta = [state.model, seconds(state.elapsedMs)].filter(Boolean).join(' · ');
    body = (
      <Ready
        key={state.runId}
        original={base.graph}
        proposed={state.proposed}
        diff={state.diff}
        summary={state.summary}
        meta={meta}
        accepted={state.accepted}
        refusal={refusal}
        onAccept={accept}
        onDiscard={discard}
      />
    );
  } else if (phase === 'stale') {
    head = { icon: 'alert', verb: 'Out of date' };
    body = (
      <>
        <p className="flow-review-message" role="alert">
          <span>{state.phase === 'stale' ? state.message : MSG_STALE_MAP}</span>
          {retryError && <span className="flow-review-detail">{retryError}</span>}
        </p>
        <div className="flow-review-actions">
          <button type="button" className={`t-btn ${FOCUS_CLASS}`} onClick={retryFromLive}>
            <Icon name="undo" />
            Retry
          </button>
          <button type="button" className={`t-btn t-line ${FOCUS_CLASS}`} onClick={discard}>Discard</button>
        </div>
      </>
    );
  } else if (phase === 'failed' && state.phase === 'failed') {
    head = { icon: 'alert', verb: "Couldn't finish" };
    body = (
      <>
        <p className="flow-review-message" role="alert">{state.message}</p>
        <div className="flow-review-actions">
          {state.canRetry && (
            <button type="button" className={`t-btn ${FOCUS_CLASS}`} onClick={retry}>
              <Icon name="undo" />
              Retry
            </button>
          )}
          <button type="button" className={`t-btn t-line ${FOCUS_CLASS}`} onClick={discard}>Discard</button>
        </div>
      </>
    );
  } else {
    const received = state.phase === 'running' ? state.preview : 0;
    head = {
      icon: 'ai',
      verb: (
        <>
          <span aria-live="polite">Drafting map…</span>
          {received > 0 && <span className="flow-review-detail">{received.toLocaleString('en-US')} characters received</span>}
        </>
      ),
    };
    body = (
      <div className="flow-review-actions">
        <button type="button" className={`t-btn ${FOCUS_CLASS}`} onClick={discard}>Cancel</button>
      </div>
    );
  }

  return (
    <section ref={section} className="flow-review t-card" aria-label="Proposed map" data-review={phase} onKeyDown={onKeyDown}>
      <div className="flow-review-head">
        <Icon name={head.icon} className={head.icon === 'alert' ? 'flow-review-alert' : undefined} />
        <span className="flow-review-verb">{head.verb}</span>
      </div>
      <div className="flow-review-body">{body}</div>
    </section>
  );
}
