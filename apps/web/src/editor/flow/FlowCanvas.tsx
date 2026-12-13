/**
 * The interactive process-map canvas. The scene (from `scene`/`place`, never edited here) is
 * drawn through SceneSvg with no handlers; a transparent overlay SVG with the same viewBox sits
 * on top and holds one hit target per node and per link, the selection and focus rings, the
 * snapped-cell rect and the connect wire. Everything here is thin: the rules live in canvas.ts
 * (gesture machine, coordinates, wording) and packages/flow (edits).
 *
 * One commit per action: pointermove only schedules one animation frame that moves the dragged
 * node, the snap rect and the wire in the DOM; React state and `onCommit` are touched on release.
 */
import {
  memo,
  useCallback,
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type FormEvent,
  type KeyboardEvent,
  type PointerEvent as ReactPointerEvent,
  type RefObject,
} from 'react';
import {
  CELL_H,
  CELL_W,
  NODE_H,
  NODE_W,
  addNode,
  connect,
  deleteEdge,
  deleteNode,
  edgeKey,
  labelEdge,
  nodeAt,
  place,
  renameNode,
  sceneFromLayout,
  snapToCell,
  type FlowNode,
  type PlacedEdge,
} from '@snapdoc/flow';
import {
  DONE,
  IDLE,
  anchorPercent,
  arrowTarget,
  clientToSheet,
  deleteLinkCount,
  deletePrompt,
  dragPosition,
  isArrowKey,
  pathOfPoints,
  planMove,
  polylineMidpoint,
  selectionAfterDelete,
  statusFor,
  transition,
  visualGesture,
  type Gesture,
  type GestureEffect,
  type GestureEvent,
  type Matrix,
  type Point,
} from './canvas';
import { FOCUS_CLASS, enter } from './motion';
import { SceneSvg } from './SceneSvg';
import type { FlowCanvasProps } from './types';
import './flow-canvas.css';
import { perfRender } from '../../perf';

/** Wide transparent stroke around a link, so it is easy to hit (sheet units). */
const EDGE_HIT = 20;
const EDGE_HANDLE_R = 14;
/** Selection ring sits 2 px outside the node box; the focus ring 3 px beyond that. */
const RING_SELECT = 2;
const RING_FOCUS = 6;

interface DragRecord {
  id: string;
  pointerId: number;
  captor: Element;
  /** Pointer at press, in sheet units. */
  startSheet: Point;
  nodeStart: Point;
  /** Latest pointer, client px. */
  at: Point;
  active: boolean;
  scene: SVGGElement | null;
  hit: SVGGElement;
  sceneTransform: string | null;
  hitTransform: string | null;
}

type FocusTarget = { node: string } | { edge: string } | null;

const translate = (p: Point): string => `translate(${p.x} ${p.y})`;

/** Sheet-unit geometry of a cell's highlight (inset so adjacent cells never touch). */
const snapBox = (cell: Point) => ({ x: cell.x - CELL_W / 2 + 6, y: cell.y - CELL_H / 2 + 6, width: CELL_W - 12, height: CELL_H - 12 });

/** Fade/rise a floating layer in when it mounts (no-op under reduced motion). */
function useEnter<T extends HTMLElement>(): RefObject<T | null> {
  const ref = useRef<T>(null);
  useEffect(() => {
    if (ref.current) enter(ref.current);
  }, []);
  return ref;
}

/**
 * Memoised: the shell passes a stable graph, commit and status callback, so a keystroke in the
 * map instruction (or any shell state that is not about the canvas) renders nothing here.
 */
export const FlowCanvas = memo(function FlowCanvas({ graph, editable, active, onCommit, onStatus }: FlowCanvasProps) {
  perfRender('FlowCanvas');
  const layout = useMemo(() => place(graph), [graph]);
  const tree = useMemo(() => sceneFromLayout(layout, { palette: 'screen' }), [layout]);
  const { viewBox } = layout;
  const viewBoxAttr = `${viewBox.x} ${viewBox.y} ${viewBox.width} ${viewBox.height}`;

  const [selected, setSelected] = useState<string | null>(null);
  const [gesture, setGesture] = useState<Gesture>(IDLE);
  const gestureRef = useRef<Gesture>(IDLE);

  const rootRef = useRef<SVGSVGElement>(null);
  const stageRef = useRef<HTMLDivElement>(null);
  const snapRef = useRef<SVGRectElement>(null);
  const wireRef = useRef<SVGPathElement>(null);
  const dragRef = useRef<DragRecord | null>(null);
  const wirePointer = useRef<Point | null>(null);
  const frame = useRef(0);
  /** What the frame callback needs; it runs outside React's event closure. */
  const latest = useRef({ graph, layout });
  latest.current = { graph, layout };

  const selectedId = selected !== null && graph.nodes.some((n) => n.id === selected) ? selected : null;
  const showTools = editable && active;
  const dragging = gesture.kind === 'dragging';
  const connecting = gesture.kind === 'connecting';
  const nodesById = useMemo(() => new Map(graph.nodes.map((n) => [n.id, n])), [graph]);
  const labelOf = (id: string): string => nodesById.get(id)?.label ?? id;

  useEffect(() => () => cancelAnimationFrame(frame.current), []);

  // A gesture whose target vanished (undo, Source Apply, restore) or whose layer is gone ends.
  useEffect(() => {
    const g = gestureRef.current;
    const has = (id: string) => graph.nodes.some((n) => n.id === id);
    const gone =
      ((g.kind === 'renaming' || g.kind === 'confirm-delete') && !has(g.id)) ||
      (g.kind === 'edge-panel' && !graph.edges.some((e) => edgeKey(e) === g.key)) ||
      (g.kind === 'connecting' && g.from !== null && !has(g.from));
    if (gone) send({ type: 'done' });
  }, [graph]);
  useEffect(() => {
    const kind = gestureRef.current.kind;
    if (!showTools && (kind === 'connecting' || kind === 'edge-panel' || kind === 'confirm-delete' || kind === 'renaming')) send({ type: 'done' });
  }, [showTools]);

  // --- Gesture plumbing ---------------------------------------------------------------------

  function send(event: GestureEvent): void {
    const { state, effect } = transition(gestureRef.current, event);
    if (state !== gestureRef.current) {
      gestureRef.current = state;
      // React only hears of what changes the drawing: a press below the drag threshold is idle to it.
      setGesture(visualGesture(state));
      if (state.kind !== 'connecting') wirePointer.current = null;
    }
    if (effect) run(effect);
  }

  function run(effect: GestureEffect): void {
    switch (effect.do) {
      case 'select':
        select(effect.id);
        break;
      case 'click':
        break;
      case 'drag-start': {
        const drag = dragRef.current;
        if (drag) {
          drag.active = true;
          schedule();
        }
        break;
      }
      case 'drop':
        finishDrag();
        break;
      case 'revert':
        restoreDrag();
        break;
      case 'link-from':
        select(effect.id);
        onStatus(DONE.connectTo);
        break;
      case 'connect':
        link(effect.from, effect.to);
        break;
    }
  }

  function select(id: string): void {
    setSelected(id);
    focusNow({ node: id });
  }

  /** Focus a node or link by its data attribute, now and once more after the next frame (re-render). */
  function focusNow(target: FocusTarget): void {
    if (!target) return;
    const attr = 'node' in target ? 'data-node' : 'data-edge';
    const value = 'node' in target ? target.node : target.edge;
    const attempt = () => {
      for (const el of stageRef.current?.querySelectorAll<SVGGElement>(`[data-part="hit"] [${attr}]`) ?? []) {
        if (el.getAttribute(attr) === value) {
          if (document.activeElement !== el) el.focus({ preventScroll: true });
          return;
        }
      }
    };
    attempt();
    // After the re-render, unless the user has already moved focus somewhere else (a tool, an input).
    const settled = document.activeElement;
    requestAnimationFrame(() => {
      const now = document.activeElement;
      if (now === settled || now === null || now === document.body) attempt();
    });
  }

  // --- Frame callback: the only work during a drag or a live wire ---------------------------

  function schedule(): void {
    if (!frame.current) frame.current = requestAnimationFrame(paint);
  }

  function inverseCtm(): Matrix | null {
    const ctm = rootRef.current?.getScreenCTM();
    return ctm ? ctm.inverse() : null;
  }

  function paint(): void {
    frame.current = 0;
    const { graph: g } = latest.current;
    const inverse = inverseCtm();
    if (!inverse) return;
    const drag = dragRef.current;
    if (drag?.active) {
      const now = clientToSheet(inverse, drag.at.x, drag.at.y);
      const pos = dragPosition(drag.nodeStart, drag.startSheet, now);
      const t = translate(pos);
      drag.scene?.setAttribute('transform', t);
      drag.hit.setAttribute('transform', t);
      const cell = snapToCell(pos.x, pos.y);
      const box = snapBox(cell);
      const rect = snapRef.current;
      if (rect) {
        rect.setAttribute('x', String(box.x));
        rect.setAttribute('y', String(box.y));
        const other = nodeAt(g, cell.x, cell.y);
        if (other && other.id !== drag.id) rect.setAttribute('data-blocked', 'true');
        else rect.removeAttribute('data-blocked');
      } else {
        schedule(); // React has not mounted the snap rect yet: try again next frame.
      }
    }
    const current = gestureRef.current;
    const pointer = wirePointer.current;
    if (current.kind === 'connecting' && current.from && pointer && wireRef.current) {
      const from = g.nodes.find((n) => n.id === current.from);
      if (from) {
        const to = clientToSheet(inverse, pointer.x, pointer.y);
        wireRef.current.setAttribute('d', `M${from.x} ${from.y}L${to.x} ${to.y}`);
      }
    }
  }

  function restoreDrag(): void {
    const drag = dragRef.current;
    if (!drag) return;
    setTransform(drag, drag.sceneTransform, drag.hitTransform);
  }

  function setTransform(drag: DragRecord, scene: string | null, hit: string | null): void {
    if (drag.scene) (scene === null ? drag.scene.removeAttribute('transform') : drag.scene.setAttribute('transform', scene));
    (hit === null ? drag.hit.removeAttribute('transform') : drag.hit.setAttribute('transform', hit));
  }

  function releaseDrag(): void {
    const drag = dragRef.current;
    if (!drag) return;
    cancelAnimationFrame(frame.current);
    frame.current = 0;
    try {
      if (drag.captor.hasPointerCapture(drag.pointerId)) drag.captor.releasePointerCapture(drag.pointerId);
    } catch {
      // The element may already be gone; nothing to release.
    }
    dragRef.current = null;
  }

  /** Drop: snap, then commit once, or send the node back with a reason. */
  function finishDrag(): void {
    const drag = dragRef.current;
    const inverse = inverseCtm();
    if (!drag || !inverse) return;
    const now = clientToSheet(inverse, drag.at.x, drag.at.y);
    const pos = dragPosition(drag.nodeStart, drag.startSheet, now);
    const to = snapToCell(pos.x, pos.y);
    const plan = planMove(graph, drag.id, to);
    if (plan.kind === 'none') {
      restoreDrag();
      return;
    }
    if (plan.kind === 'refused') {
      restoreDrag();
      onStatus(plan.status);
      return;
    }
    // Leave the node on its new cell while the document updates, so nothing flickers back.
    setTransform(drag, translate(to), translate(to));
    const result = onCommit(plan.graph);
    if (!result.ok) {
      restoreDrag();
      return;
    }
    onStatus(DONE.moved(labelOf(drag.id)));
  }

  // --- Node pointer handlers ----------------------------------------------------------------

  function onNodePointerDown(event: ReactPointerEvent<SVGGElement>, node: FlowNode): void {
    if (!editable || event.button !== 0 || !event.isPrimary) return;
    const at = { x: event.clientX, y: event.clientY };
    if (gestureRef.current.kind === 'connecting') {
      send({ type: 'press', id: node.id, at });
      return;
    }
    const inverse = inverseCtm();
    const hit = event.currentTarget;
    hit.focus({ preventScroll: true });
    if (inverse) {
      try {
        hit.setPointerCapture(event.pointerId);
      } catch {
        // Synthetic or already-ended pointers cannot be captured; the press still works as a click.
      }
      let scene: SVGGElement | null = null;
      for (const el of rootRef.current?.querySelectorAll<SVGGElement>('g[data-node]') ?? []) {
        if (el.getAttribute('data-node') === node.id) scene = el;
      }
      dragRef.current = {
        id: node.id,
        pointerId: event.pointerId,
        captor: hit,
        startSheet: clientToSheet(inverse, at.x, at.y),
        nodeStart: { x: node.x, y: node.y },
        at,
        active: false,
        scene,
        hit,
        sceneTransform: scene?.getAttribute('transform') ?? null,
        hitTransform: hit.getAttribute('transform'),
      };
    }
    send({ type: 'press', id: node.id, at });
  }

  function onNodePointerMove(event: ReactPointerEvent<SVGGElement>): void {
    const drag = dragRef.current;
    if (!drag || drag.pointerId !== event.pointerId) return;
    drag.at = { x: event.clientX, y: event.clientY };
    send({ type: 'move', at: drag.at });
    if (drag.active) schedule();
  }

  function onNodePointerUp(event: ReactPointerEvent<SVGGElement>): void {
    const drag = dragRef.current;
    if (!drag || drag.pointerId !== event.pointerId) return;
    drag.at = { x: event.clientX, y: event.clientY };
    send({ type: 'release' });
    releaseDrag();
  }

  function onNodePointerCancel(event: ReactPointerEvent<SVGGElement>): void {
    const drag = dragRef.current;
    if (!drag || drag.pointerId !== event.pointerId) return;
    send({ type: 'cancel' });
    releaseDrag();
  }

  /** Capture lost without a pointerup (element removed, window lost): same as a cancel. */
  function onNodeLostCapture(event: ReactPointerEvent<SVGGElement>): void {
    const drag = dragRef.current;
    if (!drag || drag.pointerId !== event.pointerId) return;
    send({ type: 'cancel' });
    releaseDrag();
  }

  // --- Keyboard -----------------------------------------------------------------------------

  function onNodeKeyDown(event: KeyboardEvent<SVGGElement>, node: FlowNode): void {
    if (event.ctrlKey || event.metaKey || event.altKey) return;
    const busy = gestureRef.current.kind === 'pressing' || gestureRef.current.kind === 'dragging';
    const key = event.key;
    const handled = () => {
      event.preventDefault();
      event.stopPropagation();
    };
    if (isArrowKey(key)) {
      handled();
      if (!busy) moveByKey(node, key);
    } else if (key === 'Enter') {
      handled();
      if (!busy) send({ type: 'activate', id: node.id });
    } else if (key === ' ') {
      handled();
      if (!busy) select(node.id);
    } else if (key === 'Delete' || key === 'Backspace') {
      handled();
      if (!busy) send({ type: 'ask-delete', id: node.id });
    }
  }

  function moveByKey(node: FlowNode, key: string): void {
    setSelected(node.id);
    const to = arrowTarget(node, key);
    if (!to) {
      onStatus(statusFor({ reason: 'off-sheet', message: '' }));
      return;
    }
    const plan = planMove(graph, node.id, to);
    if (plan.kind === 'refused') {
      onStatus(plan.status);
      return;
    }
    if (plan.kind === 'none') return;
    if (onCommit(plan.graph).ok) onStatus(DONE.moved(node.label));
  }

  /** Escape closes whatever is open and puts focus back where the user was working. */
  function onRootKeyDown(event: KeyboardEvent<HTMLDivElement>): void {
    if (event.key !== 'Escape') return;
    const g = gestureRef.current;
    if (g.kind === 'idle') return;
    event.preventDefault();
    event.stopPropagation();
    send({ type: 'escape' });
    releaseDrag();
    if (g.kind === 'edge-panel') focusNow({ edge: g.key });
    else if (g.kind === 'connecting') focusNow(g.from ? { node: g.from } : null);
    else focusNow({ node: g.id });
  }

  // --- Actions ------------------------------------------------------------------------------

  function addTool(): void {
    const result = addNode(graph);
    if (!result.ok) {
      onStatus(statusFor(result));
      return;
    }
    const id = result.id;
    if (!id || !onCommit(result.graph).ok) return;
    setSelected(id);
    send({ type: 'rename', id });
    onStatus(DONE.added('New step'));
  }

  function connectTool(): void {
    const wasConnecting = gestureRef.current.kind === 'connecting';
    send({ type: 'connect', selected: selectedId });
    onStatus(wasConnecting ? DONE.connectCancelled : selectedId ? DONE.connectTo : DONE.connectFrom);
  }

  function link(from: string, to: string): void {
    const result = connect(graph, from, to);
    if (!result.ok) {
      onStatus(statusFor(result));
      return;
    }
    const names: [string, string] = [labelOf(from), labelOf(to)];
    focusNow({ node: from });
    send({ type: 'done' });
    if (onCommit(result.graph).ok) onStatus(DONE.linked(...names));
  }

  function submitRename(id: string, raw: string): void {
    const node = graph.nodes.find((n) => n.id === id);
    if (!node) {
      send({ type: 'done' });
      return;
    }
    const label = raw.trim();
    if (label === node.label) {
      focusNow({ node: id });
      send({ type: 'done' });
      return;
    }
    const result = renameNode(graph, id, label);
    if (!result.ok) {
      onStatus(statusFor(result));
      return;
    }
    focusNow({ node: id });
    send({ type: 'done' });
    if (onCommit(result.graph).ok) onStatus(DONE.renamed(label));
  }

  function confirmDelete(id: string): void {
    const result = deleteNode(graph, id);
    if (!result.ok) {
      focusNow({ node: id });
      send({ type: 'done' });
      onStatus(statusFor(result));
      return;
    }
    const label = labelOf(id);
    const next = selectionAfterDelete(graph, id);
    setSelected(next);
    focusNow(next ? { node: next } : null);
    send({ type: 'done' });
    if (onCommit(result.graph).ok) onStatus(DONE.deleted(label));
    else {
      setSelected(id);
      focusNow({ node: id });
    }
  }

  function keepNode(id: string): void {
    focusNow({ node: id });
    send({ type: 'done' });
  }

  function openEdge(key: string): void {
    if (!editable) return;
    send({ type: 'edge', key });
  }

  function saveEdgeLabel(key: string, raw: string): void {
    const edge = graph.edges.find((e) => edgeKey(e) === key);
    if (!edge) {
      send({ type: 'done' });
      return;
    }
    const label = raw.trim();
    if ((edge.label ?? '') === label) {
      focusNow({ edge: key });
      send({ type: 'done' });
      return;
    }
    const result = labelEdge(graph, key, label === '' ? undefined : label);
    if (!result.ok) {
      onStatus(statusFor(result));
      return;
    }
    focusNow({ edge: key });
    send({ type: 'done' });
    if (onCommit(result.graph).ok) onStatus(label === '' ? DONE.unlabelled : DONE.labelled);
  }

  function removeEdge(key: string): void {
    const edge = graph.edges.find((e) => edgeKey(e) === key);
    const result = deleteEdge(graph, key);
    if (!result.ok || !edge) {
      send({ type: 'done' });
      if (!result.ok) onStatus(statusFor(result));
      return;
    }
    focusNow({ node: edge.from });
    send({ type: 'done' });
    if (onCommit(result.graph).ok) onStatus(DONE.unlinked);
  }

  function onBackgroundPointerDown(event: ReactPointerEvent<SVGSVGElement>): void {
    if (event.target !== event.currentTarget) return;
    const kind = gestureRef.current.kind;
    if (kind === 'renaming' || kind === 'edge-panel' || kind === 'confirm-delete') send({ type: 'done' });
    if (kind !== 'connecting') setSelected(null);
    // Focusing the stage is what tells the block it is active (tools appear) after a click on empty canvas.
    stageRef.current?.focus({ preventScroll: true });
  }

  function onOverlayPointerMove(event: ReactPointerEvent<SVGSVGElement>): void {
    const g = gestureRef.current;
    if (g.kind !== 'connecting' || !g.from) return;
    wirePointer.current = { x: event.clientX, y: event.clientY };
    schedule();
  }

  // --- Render -------------------------------------------------------------------------------

  // Stable between renders unless a flag flips, so the memoised scene is not re-rendered by a
  // selection, a status message or a rename.
  const rootExtra = useMemo(
    () => ({
      ref: rootRef,
      'data-flow-canvas': '',
      'data-dragging': dragging ? 'true' : undefined,
      'data-connecting': connecting ? 'true' : undefined,
    }),
    [dragging, connecting],
  );

  // One stable opener for every link (the latest `openEdge` is read at click time), so the
  // memoised link targets are not re-rendered by unrelated state.
  const openEdgeRef = useRef(openEdge);
  openEdgeRef.current = openEdge;
  const onOpenEdge = useCallback((key: string, el: SVGGElement) => {
    el.focus({ preventScroll: true });
    openEdgeRef.current(key);
  }, []);

  const classes = ['flow-canvas', editable ? 'is-editable' : '', dragging ? 'is-dragging' : '', connecting ? 'is-connecting' : '']
    .filter(Boolean)
    .join(' ');

  const draggedNode = gesture.kind === 'dragging' ? nodesById.get(gesture.id) : undefined;
  const openEdgeKey = gesture.kind === 'edge-panel' ? gesture.key : null;
  const wireFrom = gesture.kind === 'connecting' ? gesture.from : null;

  return (
    <div className={classes} onKeyDown={onRootKeyDown}>
      {editable && <div className="flow-cue t-meta">↔ Swipe sideways to explore the map</div>}
      <div className="flow-stage" ref={stageRef} tabIndex={editable ? -1 : undefined}>
        <SceneSvg node={tree} extra={rootExtra} />
        {editable && (
          <svg
            className="flow-overlay"
            viewBox={viewBoxAttr}
            role="group"
            aria-label="Process map nodes and links"
            onPointerDown={onBackgroundPointerDown}
            onPointerMove={onOverlayPointerMove}
          >
            <g data-part="hit">
              {layout.nodes.map((placed) => {
                const node = nodesById.get(placed.id)!;
                const isSelected = node.id === selectedId;
                return (
                  <g
                    key={node.id}
                    className="flow-node-hit"
                    data-node={node.id}
                    data-selected={isSelected ? 'true' : undefined}
                    transform={translate(node)}
                    tabIndex={0}
                    role="button"
                    aria-label={`${node.label} (${node.kind})`}
                    aria-current={isSelected ? 'true' : undefined}
                    onFocus={() => setSelected(node.id)}
                    onKeyDown={(e) => onNodeKeyDown(e, node)}
                    onPointerDown={(e) => onNodePointerDown(e, node)}
                    onPointerMove={onNodePointerMove}
                    onPointerUp={onNodePointerUp}
                    onPointerCancel={onNodePointerCancel}
                    onLostPointerCapture={onNodeLostCapture}
                    onMouseDown={(e) => e.preventDefault()}
                    onDoubleClick={() => send({ type: 'rename', id: node.id })}
                  >
                    <rect className="flow-hit-rect" x={-NODE_W / 2} y={-NODE_H / 2} width={NODE_W} height={NODE_H} rx={12} />
                    <rect
                      className="flow-ring flow-ring--select"
                      x={-NODE_W / 2 - RING_SELECT}
                      y={-NODE_H / 2 - RING_SELECT}
                      width={NODE_W + 2 * RING_SELECT}
                      height={NODE_H + 2 * RING_SELECT}
                      rx={14}
                    />
                    <rect
                      className="flow-ring flow-ring--focus"
                      x={-NODE_W / 2 - RING_FOCUS}
                      y={-NODE_H / 2 - RING_FOCUS}
                      width={NODE_W + 2 * RING_FOCUS}
                      height={NODE_H + 2 * RING_FOCUS}
                      rx={18}
                    />
                  </g>
                );
              })}
              {layout.edges.map((placed) => (
                <EdgeHit
                  key={placed.key}
                  edge={placed}
                  title={edgeTitle(placed, labelOf)}
                  selected={openEdgeKey === placed.key}
                  onOpen={onOpenEdge}
                />
              ))}
            </g>
            {draggedNode && (
              <rect
                ref={snapRef}
                data-part="snap"
                className="flow-snap"
                rx={14}
                {...snapBox(draggedNode)}
              />
            )}
            {wireFrom && <path key={wireFrom} ref={wireRef} data-part="wire" className="flow-wire" d="" />}
          </svg>
        )}
        {/* Mounted once its node exists (a just-added node arrives a render after the tool opens this),
            so the field starts with the label instead of correcting itself in an effect. */}
        {editable && gesture.kind === 'renaming' && nodesById.get(gesture.id) && (
          <RenameField
            key={gesture.id}
            node={nodesById.get(gesture.id)!}
            viewBox={viewBox}
            onSubmit={(value) => submitRename(gesture.id, value)}
            onBlur={() => {
              if (gestureRef.current.kind === 'renaming' && document.hasFocus()) send({ type: 'escape' });
            }}
          />
        )}
        {editable && gesture.kind === 'edge-panel' && (
          <EdgePanel
            key={gesture.key}
            edge={layout.edges.find((e) => e.key === gesture.key)}
            from={(id) => labelOf(id)}
            viewBox={viewBox}
            onSave={(value) => saveEdgeLabel(gesture.key, value)}
            onDelete={() => removeEdge(gesture.key)}
          />
        )}
        {editable && gesture.kind === 'confirm-delete' && (
          <DeleteDialog
            key={gesture.id}
            node={nodesById.get(gesture.id)}
            links={deleteLinkCount(graph, gesture.id)}
            viewBox={viewBox}
            onDelete={() => confirmDelete(gesture.id)}
            onKeep={() => keepNode(gesture.id)}
          />
        )}
      </div>
      {showTools && (
        <Tools
          selected={selectedId !== null}
          connecting={connecting}
          onAdd={addTool}
          onConnect={connectTool}
          onRename={() => selectedId && send({ type: 'rename', id: selectedId })}
          onDelete={() => selectedId && send({ type: 'ask-delete', id: selectedId })}
        />
      )}
    </div>
  );
});

function edgeTitle(edge: PlacedEdge, labelOf: (id: string) => string): string {
  return `Link from ${labelOf(edge.from)} to ${labelOf(edge.to)}${edge.label !== undefined ? `, labelled ${edge.label}` : ''}`;
}

/** One link's hit target: a wide transparent stroke plus a handle at its midpoint (or label). */
const EdgeHit = memo(function EdgeHit({
  edge,
  title,
  selected,
  onOpen,
}: {
  edge: PlacedEdge;
  title: string;
  selected: boolean;
  onOpen(key: string, el: SVGGElement): void;
}) {
  // The path and the handle depend on the placed link only: computed once per layout.
  const { d, handle } = useMemo(
    () => (edge.points.length === 0 ? { d: '', handle: null } : { d: pathOfPoints(edge.points), handle: edge.labelAt ?? polylineMidpoint(edge.points)! }),
    [edge],
  );
  if (!handle) return null;
  return (
    <g
      className="flow-edge-hit"
      data-edge={edge.key}
      data-selected={selected ? 'true' : undefined}
      tabIndex={0}
      role="button"
      aria-label={title}
      onClick={(e) => onOpen(edge.key, e.currentTarget)}
      onKeyDown={(e) => {
        if (e.key === 'Enter' || e.key === ' ') {
          e.preventDefault();
          e.stopPropagation();
          onOpen(edge.key, e.currentTarget);
        }
      }}
    >
      <path className="flow-edge-mark" d={d} />
      <path className="flow-edge-stroke" d={d} strokeWidth={EDGE_HIT} />
      {edge.label === undefined && <circle className="flow-edge-dot" cx={handle.x} cy={handle.y} r={4} />}
      <circle className="flow-edge-handle" data-part="edge-handle" cx={handle.x} cy={handle.y} r={EDGE_HANDLE_R} />
    </g>
  );
});

function Tools(props: {
  selected: boolean;
  connecting: boolean;
  onAdd(): void;
  onConnect(): void;
  onRename(): void;
  onDelete(): void;
}) {
  const ref = useEnter<HTMLDivElement>();
  const cls = `flow-tool ${FOCUS_CLASS}`;
  return (
    <div ref={ref} className="flow-tools" role="toolbar" aria-label="Map tools">
      <button type="button" className={cls} onClick={props.onAdd}>Add node</button>
      <button type="button" className={cls} aria-pressed={props.connecting} onClick={props.onConnect}>Connect</button>
      <button type="button" className={cls} disabled={!props.selected} onClick={props.onRename}>Rename</button>
      <button type="button" className={cls} disabled={!props.selected} onClick={props.onDelete}>Delete node</button>
    </div>
  );
}

const anchorStyle = (left: number, top: number, extra: Record<string, string> = {}): CSSProperties =>
  ({ '--x': `${left}%`, '--y': `${top}%`, ...extra }) as CSSProperties;

function RenameField({
  node,
  viewBox,
  onSubmit,
  onBlur,
}: {
  node: FlowNode;
  viewBox: { x: number; y: number; width: number; height: number };
  onSubmit(value: string): void;
  onBlur(): void;
}) {
  // Mounted only once the node exists, so the draft starts as its label.
  const [value, setValue] = useState(node.label);
  const { left, top } = anchorPercent(node, viewBox);
  return (
    <div className="flow-anchor flow-anchor--rename" style={anchorStyle(left, top)}>
      <input
        className={`flow-input ${FOCUS_CLASS}`}
        aria-label="Node label"
        value={value}
        autoComplete="off"
        spellCheck={false}
        autoFocus
        onFocus={(e) => e.currentTarget.select()}
        onChange={(e) => setValue(e.target.value)}
        onBlur={onBlur}
        onKeyDown={(e) => {
          if (e.key === 'Enter' && !e.nativeEvent.isComposing) {
            e.preventDefault();
            e.stopPropagation();
            onSubmit(value);
          }
        }}
      />
    </div>
  );
}

function EdgePanel({
  edge,
  from,
  viewBox,
  onSave,
  onDelete,
}: {
  edge: PlacedEdge | undefined;
  from(id: string): string;
  viewBox: { x: number; y: number; width: number; height: number };
  onSave(value: string): void;
  onDelete(): void;
}) {
  const ref = useEnter<HTMLFormElement>();
  const [value, setValue] = useState(edge?.label ?? '');
  const titleId = useId();
  if (!edge) return null;
  const at = edge.labelAt ?? polylineMidpoint(edge.points) ?? { x: 0, y: 0 };
  const { left, top } = anchorPercent(at, viewBox);
  const submit = (event: FormEvent) => {
    event.preventDefault();
    onSave(value);
  };
  return (
    <div
      className="flow-anchor flow-anchor--card"
      data-place={top > 55 ? 'above' : 'below'}
      style={anchorStyle(left, top, { '--gap': '16px' })}
    >
      <form ref={ref} className="flow-card flow-edge-panel" role="group" aria-labelledby={titleId} onSubmit={submit}>
        <span id={titleId} className="flow-card__title">{from(edge.from)} to {from(edge.to)}</span>
        <input
          className={`flow-input ${FOCUS_CLASS}`}
          aria-label="Link label"
          placeholder="Label (optional)"
          value={value}
          autoComplete="off"
          spellCheck={false}
          autoFocus
          onFocus={(e) => e.currentTarget.select()}
          onChange={(e) => setValue(e.target.value)}
        />
        <div className="flow-card__actions">
          <button type="submit" className={`flow-btn flow-btn--primary ${FOCUS_CLASS}`}>Save label</button>
          <button type="button" className={`flow-btn flow-btn--danger ${FOCUS_CLASS}`} onClick={onDelete}>Delete link</button>
        </div>
      </form>
    </div>
  );
}

function DeleteDialog({
  node,
  links,
  viewBox,
  onDelete,
  onKeep,
}: {
  node: FlowNode | undefined;
  links: number;
  viewBox: { x: number; y: number; width: number; height: number };
  onDelete(): void;
  onKeep(): void;
}) {
  const ref = useEnter<HTMLDivElement>();
  const deleteButton = useRef<HTMLButtonElement>(null);
  const keepButton = useRef<HTMLButtonElement>(null);
  const textId = useId();
  // Keep is the safe default: Enter right after the Delete key does not delete.
  useEffect(() => keepButton.current?.focus(), []);
  if (!node) return null;
  const { left, top } = anchorPercent(node, viewBox);
  return (
    <div
      className="flow-anchor flow-anchor--card"
      data-place={top > 55 ? 'above' : 'below'}
      style={anchorStyle(left, top, { '--gap': `calc(${(NODE_H / 2 / viewBox.height) * 100}% + 8px)` })}
    >
      <div
        ref={ref}
        className="flow-card flow-confirm"
        role="alertdialog"
        aria-labelledby={textId}
        onKeyDown={(e) => {
          if (e.key !== 'Tab') return;
          const first = deleteButton.current;
          const last = keepButton.current;
          if (e.shiftKey && document.activeElement === first) {
            e.preventDefault();
            last?.focus();
          } else if (!e.shiftKey && document.activeElement === last) {
            e.preventDefault();
            first?.focus();
          }
        }}
      >
        <p id={textId} className="flow-card__text">{deletePrompt(node.label, links)}</p>
        <div className="flow-card__actions">
          <button ref={deleteButton} type="button" className={`flow-btn flow-btn--danger ${FOCUS_CLASS}`} onClick={onDelete}>Delete</button>
          <button ref={keepButton} type="button" className={`flow-btn ${FOCUS_CLASS}`} onClick={onKeep}>Keep</button>
        </div>
      </div>
    </div>
  );
}
