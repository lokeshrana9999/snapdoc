/**
 * Pure helpers for the flow canvas (FlowCanvas.tsx): coordinate conversion, the drag threshold,
 * arrow-key targets, edit-refusal wording, and the gesture state machine. No DOM, no React: the
 * component only feeds events in and performs the effects that come out, so every rule here has a
 * Node test (canvas.test.ts).
 */
import {
  CELL_H,
  CELL_W,
  cellOf,
  incidentEdges,
  moveNode,
  type EditRefusal,
  type FlowGraph,
  type Point,
} from '@snapdoc/flow';

export type { Point };

/** Matrix-like, so the real `DOMMatrix` and a test literal both fit. */
export interface Matrix {
  a: number;
  b: number;
  c: number;
  d: number;
  e: number;
  f: number;
}

/**
 * A client (viewport) point in sheet units, given the INVERSE of the SVG's screen CTM
 * (`svg.getScreenCTM().inverse()`). Same maths as `DOMPoint.matrixTransform`.
 */
export function clientToSheet(inverse: Matrix, clientX: number, clientY: number): Point {
  return {
    x: inverse.a * clientX + inverse.c * clientY + inverse.e,
    y: inverse.b * clientX + inverse.d * clientY + inverse.f,
  };
}

/** Pointer travel (client px) under which a press is a click, not a move. */
export const DRAG_THRESHOLD = 4;

export function exceedsDragThreshold(from: Point, to: Point, threshold = DRAG_THRESHOLD): boolean {
  return Math.hypot(to.x - from.x, to.y - from.y) >= threshold;
}

/** Where the dragged node's centre is: its start plus how far the pointer has moved in sheet units. */
export function dragPosition(nodeStart: Point, pointerStart: Point, pointerNow: Point): Point {
  return { x: nodeStart.x + (pointerNow.x - pointerStart.x), y: nodeStart.y + (pointerNow.y - pointerStart.y) };
}

const ARROWS: Record<string, Point> = {
  ArrowLeft: { x: -CELL_W, y: 0 },
  ArrowRight: { x: CELL_W, y: 0 },
  ArrowUp: { x: 0, y: -CELL_H },
  ArrowDown: { x: 0, y: CELL_H },
};

export const isArrowKey = (key: string): boolean => key in ARROWS;

/** The cell centre one step from a node in an arrow key's direction, or null (not an arrow, or off the sheet). */
export function arrowTarget(from: Point, key: string): Point | null {
  const step = ARROWS[key];
  if (!step) return null;
  const x = from.x + step.x;
  const y = from.y + step.y;
  return cellOf(x, y) ? { x, y } : null;
}

/** A polyline as an SVG path (`M x y L x y ...`), for the transparent edge hit stroke. */
export function pathOfPoints(points: readonly Point[]): string {
  return points.map((p, i) => `${i === 0 ? 'M' : 'L'}${p.x} ${p.y}`).join('');
}

/** The point halfway along a polyline by length (where an edge's click handle sits), or null when empty. */
export function polylineMidpoint(points: readonly Point[]): Point | null {
  const first = points[0];
  if (!first) return null;
  let total = 0;
  for (let i = 1; i < points.length; i++) total += Math.hypot(points[i]!.x - points[i - 1]!.x, points[i]!.y - points[i - 1]!.y);
  let left = total / 2;
  for (let i = 1; i < points.length; i++) {
    const a = points[i - 1]!;
    const b = points[i]!;
    const run = Math.hypot(b.x - a.x, b.y - a.y);
    if (left <= run && run > 0) {
      const t = left / run;
      return { x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t };
    }
    left -= run;
  }
  return { x: first.x, y: first.y };
}

/** A sheet point as percentages of the visible viewBox, to place HTML controls over the SVG. */
export function anchorPercent(point: Point, viewBox: { x: number; y: number; width: number; height: number }): { left: number; top: number } {
  return { left: ((point.x - viewBox.x) / viewBox.width) * 100, top: ((point.y - viewBox.y) / viewBox.height) * 100 };
}

// --- Wording ----------------------------------------------------------------------------------

const sentence = (text: string): string => text.charAt(0).toUpperCase() + text.slice(1);

/**
 * Short, plain status for a refused edit. The occupied message is the contract's
 * `Cell taken by <label>` (edit.ts wraps the label in quotes; only that wrapping pair goes).
 */
export function statusFor(refusal: { reason: EditRefusal; message: string }): string {
  switch (refusal.reason) {
    case 'occupied':
      return refusal.message.replace(/^(Cell taken by )"([\s\S]*)"$/, '$1$2');
    case 'off-sheet':
      return 'That cell is outside the map';
    case 'full':
    case 'too-many-edges':
      return refusal.message;
    case 'unknown-node':
      return 'That node no longer exists';
    case 'unknown-edge':
      return 'That link no longer exists';
    case 'duplicate-edge':
      return 'Those nodes are already linked';
    case 'self-edge':
      return 'A node cannot link to itself';
    case 'bad-label':
      return sentence(refusal.message);
    case 'last-node':
      return 'A map needs at least one node';
    default: {
      const unreachable: never = refusal.reason;
      return String(unreachable);
    }
  }
}

/** Confirmation text; always names how many links go with the node. */
export function deletePrompt(label: string, links: number): string {
  return `Delete ${label} and ${links} ${links === 1 ? 'link' : 'links'}?`;
}

/** Link count for the confirmation, straight from the graph. */
export const deleteLinkCount = (graph: FlowGraph, id: string): number => incidentEdges(graph, id).length;

/** Feedback for a committed action (the shell's live region announces it, and it replaces any stale refusal). */
export const DONE = {
  moved: (label: string) => `Moved ${label}`,
  added: (label: string) => `Added ${label}`,
  renamed: (label: string) => `Renamed to ${label}`,
  linked: (from: string, to: string) => `Linked ${from} to ${to}`,
  labelled: 'Link label saved',
  unlabelled: 'Link label cleared',
  unlinked: 'Link deleted',
  deleted: (label: string) => `Deleted ${label}`,
  connectFrom: 'Connect: choose the node the link starts from',
  connectTo: 'Connect: choose the node the link goes to',
  connectCancelled: 'Connect cancelled',
} as const;

/** After deleting node `id`: the node that takes its place in tab order, so focus has somewhere to go. */
export function selectionAfterDelete(graph: FlowGraph, id: string): string | null {
  const index = graph.nodes.findIndex((n) => n.id === id);
  if (index < 0) return null;
  return graph.nodes[index + 1]?.id ?? graph.nodes[index - 1]?.id ?? null;
}

// --- Moving a node ----------------------------------------------------------------------------

export type MovePlan =
  | { kind: 'none' }
  | { kind: 'commit'; graph: FlowGraph }
  | { kind: 'refused'; status: string };

/** What dropping (or arrow-keying) node `id` onto cell `to` does. Dropping on its own cell commits nothing. */
export function planMove(graph: FlowGraph, id: string, to: Point): MovePlan {
  const node = graph.nodes.find((n) => n.id === id);
  if (node && node.x === to.x && node.y === to.y) return { kind: 'none' };
  const result = moveNode(graph, id, to.x, to.y);
  return result.ok ? { kind: 'commit', graph: result.graph } : { kind: 'refused', status: statusFor(result) };
}

// --- Gesture state machine --------------------------------------------------------------------

export type Gesture =
  | { kind: 'idle' }
  /** Button down on a node, not yet moved past the threshold: still a click. */
  | { kind: 'pressing'; id: string; origin: Point }
  | { kind: 'dragging'; id: string; origin: Point }
  /** Connect mode. `from` is null until the start node is chosen (tap source, then destination). */
  | { kind: 'connecting'; from: string | null }
  | { kind: 'renaming'; id: string }
  | { kind: 'edge-panel'; key: string }
  | { kind: 'confirm-delete'; id: string };

export type GestureEvent =
  | { type: 'press'; id: string; at: Point }
  | { type: 'move'; at: Point }
  | { type: 'release' }
  /** pointercancel, or capture lost. */
  | { type: 'cancel' }
  | { type: 'escape' }
  /** Open rename: Rename tool, double-click, or a freshly added node. */
  | { type: 'rename'; id: string }
  /** Enter on a node: renames, or picks it while connecting. */
  | { type: 'activate'; id: string }
  /** The Connect tool; `selected` is the node it starts from, if one is selected. */
  | { type: 'connect'; selected: string | null }
  | { type: 'edge'; key: string }
  | { type: 'ask-delete'; id: string }
  /** The gesture finished (committed, refused for good, or its target vanished). */
  | { type: 'done' };

export type GestureEffect =
  /** Select the node and focus it. */
  | { do: 'select'; id: string }
  /** Release without moving. */
  | { do: 'click'; id: string }
  | { do: 'drag-start'; id: string }
  /** Release after moving: snap, then commit or send it back. */
  | { do: 'drop'; id: string }
  /** The drag was abandoned: put the node back, no commit. */
  | { do: 'revert'; id: string }
  /** Connect mode: the start node was chosen. */
  | { do: 'link-from'; id: string }
  | { do: 'connect'; from: string; to: string };

export interface Transition {
  state: Gesture;
  effect?: GestureEffect;
}

export const IDLE: Gesture = { kind: 'idle' };

/**
 * What the drawing shows for a gesture. A press that has not yet moved past the threshold is
 * still a click: nothing on screen differs from idle, so it publishes the (same) idle object and
 * a plain click renders nothing for its pressing step. The machine itself keeps `pressing`.
 */
export function visualGesture(gesture: Gesture): Gesture {
  return gesture.kind === 'pressing' ? IDLE : gesture;
}

/** Pick a node in connect mode: first choice is the start, the next is the destination. */
function pick(state: Extract<Gesture, { kind: 'connecting' }>, id: string): Transition {
  if (state.from === null) return { state: { kind: 'connecting', from: id }, effect: { do: 'link-from', id } };
  return { state, effect: { do: 'connect', from: state.from, to: id } };
}

/**
 * One step of the gesture machine. Pure: returns the next state (the SAME object when nothing
 * changes, so React can skip the render) and at most one effect for the component to perform.
 * Escape always ends in `idle`; only an abandoned drag has an effect to undo.
 */
export function transition(state: Gesture, event: GestureEvent): Transition {
  switch (state.kind) {
    case 'pressing':
      switch (event.type) {
        case 'move':
          return exceedsDragThreshold(state.origin, event.at)
            ? { state: { kind: 'dragging', id: state.id, origin: state.origin }, effect: { do: 'drag-start', id: state.id } }
            : { state };
        case 'release':
          return { state: IDLE, effect: { do: 'click', id: state.id } };
        case 'cancel':
        case 'escape':
        case 'done':
          return { state: IDLE };
        default:
          return { state };
      }
    case 'dragging':
      switch (event.type) {
        case 'release':
          return { state: IDLE, effect: { do: 'drop', id: state.id } };
        case 'cancel':
        case 'escape':
        case 'done':
          return { state: IDLE, effect: { do: 'revert', id: state.id } };
        default:
          return { state };
      }
    case 'connecting':
      switch (event.type) {
        case 'press':
        case 'activate':
          return pick(state, event.id);
        case 'connect': // the Connect tool again cancels
        case 'escape':
        case 'cancel':
        case 'done':
          return { state: IDLE };
        case 'rename':
          return { state: { kind: 'renaming', id: event.id } };
        case 'ask-delete':
          return { state: { kind: 'confirm-delete', id: event.id } };
        default:
          return { state };
      }
    default:
      // idle, renaming, edge-panel, confirm-delete: one open thing at a time, each replaced by the next.
      switch (event.type) {
        case 'press':
          return { state: { kind: 'pressing', id: event.id, origin: event.at }, effect: { do: 'select', id: event.id } };
        case 'rename':
          return { state: { kind: 'renaming', id: event.id } };
        case 'activate':
          return state.kind === 'idle' ? { state: { kind: 'renaming', id: event.id } } : { state };
        case 'connect':
          return { state: { kind: 'connecting', from: event.selected } };
        case 'edge':
          return { state: { kind: 'edge-panel', key: event.key } };
        case 'ask-delete':
          return { state: { kind: 'confirm-delete', id: event.id } };
        case 'escape':
        case 'cancel':
        case 'done':
          return { state: state.kind === 'idle' ? state : IDLE };
        default:
          return { state };
      }
  }
}
