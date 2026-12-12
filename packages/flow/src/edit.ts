/**
 * Pure graph edits shared by the editor NodeView, the Source panel, the offline "From steps"
 * builder and the AI review. Every function returns a new graph (inputs are never mutated) or a
 * typed refusal; none touches the DOM, the editor or the network.
 *
 * Phase 7.5b contract, written by the lead: extend, do not rename.
 */
import {
  CELL_H, CELL_W, COLUMNS, MAX_EDGES, MAX_NODE_LABEL, MAX_NODES, NODE_KINDS, ROWS,
  cellOf, centreOf, codePoints, edgeKey, parse, validate,
  type FlowEdge, type FlowGraph, type FlowNode, type NodeKind, type ParseResult,
} from './model';
import { wrap } from './text';
import { NODE_LABEL_SIZE, NODE_LABEL_WEIGHT, NODE_LABEL_WIDTH } from './types';

export type EditResult = { ok: true; graph: FlowGraph } | { ok: false; reason: EditRefusal; message: string };
export type EditRefusal =
  | 'occupied' | 'off-sheet' | 'full' | 'unknown-node' | 'unknown-edge' | 'duplicate-edge' | 'self-edge'
  | 'too-many-edges' | 'bad-label' | 'last-node';

const refuse = (reason: EditRefusal, message: string): EditResult => ({ ok: false, reason, message });
const clone = (g: FlowGraph): FlowGraph => ({
  v: 1,
  nodes: g.nodes.map((n) => ({ ...n })),
  edges: g.edges.map((e) => ({ ...e })),
});

/** True when a node label wraps into at most two lines of the node box (bundled Inter). */
export function labelFits(label: string): boolean {
  return wrap(label, NODE_LABEL_WIDTH, NODE_LABEL_SIZE, NODE_LABEL_WEIGHT, 2).fits;
}

/** Errors for a node label, empty when valid and it fits the box. */
export function nodeLabelErrors(label: string): string[] {
  const probe = validate({ v: 1, nodes: [{ id: 'a', kind: 'step', label, x: 100, y: 80 }], edges: [] });
  if (!probe.ok) return probe.errors.map((e) => e.replace(/^node 1: /, ''));
  return labelFits(label) ? [] : ['label does not fit on two lines'];
}

/** Errors for an edge label, empty when valid. */
export function edgeLabelErrors(label: string): string[] {
  const probe = validate({
    v: 1,
    nodes: [{ id: 'a', kind: 'step', label: 'a', x: 100, y: 80 }, { id: 'b', kind: 'step', label: 'b', x: 300, y: 80 }],
    edges: [{ from: 'a', to: 'b', label }],
  });
  return probe.ok ? [] : probe.errors.map((e) => e.replace(/^edge 1: /, ''));
}

/**
 * What Source "Apply" accepts: a valid version-1 diagram whose every node label fits two lines.
 * Same result shape as `parse`; overflow is reported as reason `invalid`.
 */
export function checkApply(source: string): ParseResult {
  const result = parse(source);
  if (!result.ok) return result;
  const errors = result.graph.nodes.flatMap((n, i) => (labelFits(n.label) ? [] : [`node ${i + 1}: label does not fit on two lines`]));
  return errors.length ? { ok: false, reason: 'invalid', errors } : result;
}

/** Cells in reading order (row by row, left to right). */
export function allCells(): { x: number; y: number }[] {
  const cells: { x: number; y: number }[] = [];
  for (let row = 0; row < ROWS; row++) for (let col = 0; col < COLUMNS; col++) cells.push(centreOf(col, row));
  return cells;
}

/** First vacant cell in reading order, or null when all twelve are used. */
export function firstVacantCell(graph: FlowGraph): { x: number; y: number } | null {
  const used = new Set(graph.nodes.map((n) => `${n.x},${n.y}`));
  return allCells().find((c) => !used.has(`${c.x},${c.y}`)) ?? null;
}

/** The node at a cell centre, if any. */
export const nodeAt = (graph: FlowGraph, x: number, y: number): FlowNode | undefined =>
  graph.nodes.find((n) => n.x === x && n.y === y);

/** Nearest cell centre to a sheet point, clamped onto the sheet. */
export function snapToCell(x: number, y: number): { x: number; y: number } {
  const col = Math.min(COLUMNS - 1, Math.max(0, Math.floor(x / CELL_W)));
  const row = Math.min(ROWS - 1, Math.max(0, Math.floor(y / CELL_H)));
  return centreOf(col, row);
}

/** A fresh id not used in the graph: `base`, then `base_2`, `base_3`... (always contract-valid). */
export function freshId(graph: FlowGraph, base = 'node'): string {
  const stem = (base.toLowerCase().replace(/[^a-z0-9_]/g, '_').replace(/^[^a-z]+/, '') || 'node').slice(0, 18);
  const used = new Set(graph.nodes.map((n) => n.id));
  if (!used.has(stem)) return stem;
  for (let i = 2; ; i++) if (!used.has(`${stem}_${i}`)) return `${stem}_${i}`;
}

/** Move a node to a cell. Refuses an occupied or off-sheet cell (the caller shows feedback). */
export function moveNode(graph: FlowGraph, id: string, x: number, y: number): EditResult {
  const node = graph.nodes.find((n) => n.id === id);
  if (!node) return refuse('unknown-node', `No node "${id}"`);
  if (!cellOf(x, y)) return refuse('off-sheet', 'That cell is outside the map');
  const other = nodeAt(graph, x, y);
  if (other && other.id !== id) return refuse('occupied', `Cell taken by ${other.label}`);
  const next = clone(graph);
  Object.assign(next.nodes.find((n) => n.id === id)!, { x, y });
  return { ok: true, graph: next };
}

/** Add a node at the first vacant cell (or the given one). New nodes are steps unless told otherwise. */
export function addNode(
  graph: FlowGraph,
  options: { label?: string; kind?: NodeKind; id?: string; at?: { x: number; y: number } } = {},
): EditResult & { id?: string } {
  if (graph.nodes.length >= MAX_NODES) return refuse('full', `A map has at most ${MAX_NODES} nodes`);
  const at = options.at ?? firstVacantCell(graph);
  if (!at) return refuse('full', 'All cells are used');
  if (!cellOf(at.x, at.y)) return refuse('off-sheet', 'That cell is outside the map');
  if (nodeAt(graph, at.x, at.y)) return refuse('occupied', 'That cell is taken');
  const label = options.label ?? 'New step';
  if (nodeLabelErrors(label).length) return refuse('bad-label', nodeLabelErrors(label)[0]!);
  if (options.id !== undefined && (!/^[a-z][a-z0-9_]{0,23}$/.test(options.id) || graph.nodes.some((n) => n.id === options.id))) {
    return refuse('bad-label', `Id "${options.id}" is invalid or already used`);
  }
  const id = options.id ?? freshId(graph, 'step');
  const next = clone(graph);
  next.nodes.push({ id, kind: options.kind ?? 'step', label, x: at.x, y: at.y });
  return { ok: true, graph: next, id };
}

export function renameNode(graph: FlowGraph, id: string, label: string): EditResult {
  if (!graph.nodes.some((n) => n.id === id)) return refuse('unknown-node', `No node "${id}"`);
  const errors = nodeLabelErrors(label);
  if (errors.length) return refuse('bad-label', errors[0]!);
  const next = clone(graph);
  next.nodes.find((n) => n.id === id)!.label = label;
  return { ok: true, graph: next };
}

export function setKind(graph: FlowGraph, id: string, kind: NodeKind): EditResult {
  if (!NODE_KINDS.includes(kind)) return refuse('bad-label', 'Unknown kind');
  if (!graph.nodes.some((n) => n.id === id)) return refuse('unknown-node', `No node "${id}"`);
  const next = clone(graph);
  next.nodes.find((n) => n.id === id)!.kind = kind;
  return { ok: true, graph: next };
}

/** Edges that touch a node (what deleting it would also remove). */
export const incidentEdges = (graph: FlowGraph, id: string): FlowEdge[] =>
  graph.edges.filter((e) => e.from === id || e.to === id);

/** Delete a node and every incident edge. Refuses the last node (a map has at least one). */
export function deleteNode(graph: FlowGraph, id: string): EditResult {
  if (!graph.nodes.some((n) => n.id === id)) return refuse('unknown-node', `No node "${id}"`);
  if (graph.nodes.length === 1) return refuse('last-node', 'A map needs at least one node');
  const next = clone(graph);
  next.nodes = next.nodes.filter((n) => n.id !== id);
  next.edges = next.edges.filter((e) => e.from !== id && e.to !== id);
  return { ok: true, graph: next };
}

/** Add a directed link `from -> to` at the end of the edge list. */
export function connect(graph: FlowGraph, from: string, to: string, label?: string): EditResult {
  const ids = new Set(graph.nodes.map((n) => n.id));
  if (!ids.has(from) || !ids.has(to)) return refuse('unknown-node', 'Both ends must be nodes');
  if (from === to) return refuse('self-edge', 'A node cannot link to itself');
  if (graph.edges.some((e) => e.from === from && e.to === to)) return refuse('duplicate-edge', 'Those nodes are already linked');
  if (graph.edges.length >= MAX_EDGES) return refuse('too-many-edges', `A map has at most ${MAX_EDGES} links`);
  if (label !== undefined && edgeLabelErrors(label).length) return refuse('bad-label', edgeLabelErrors(label)[0]!);
  const next = clone(graph);
  next.edges.push(label === undefined ? { from, to } : { from, to, label });
  return { ok: true, graph: next };
}

/** Set or clear (empty string / undefined) the label of the edge with directed key `from>to`. */
export function labelEdge(graph: FlowGraph, key: string, label: string | undefined): EditResult {
  const index = graph.edges.findIndex((e) => edgeKey(e) === key);
  if (index < 0) return refuse('unknown-edge', 'No such link');
  const text = label?.trim() ? label : undefined;
  if (text !== undefined && edgeLabelErrors(text).length) return refuse('bad-label', edgeLabelErrors(text)[0]!);
  const next = clone(graph);
  const { from, to } = next.edges[index]!;
  next.edges[index] = text === undefined ? { from, to } : { from, to, label: text };
  return { ok: true, graph: next };
}

export function deleteEdge(graph: FlowGraph, key: string): EditResult {
  if (!graph.edges.some((e) => edgeKey(e) === key)) return refuse('unknown-edge', 'No such link');
  const next = clone(graph);
  next.edges = next.edges.filter((e) => edgeKey(e) !== key);
  return { ok: true, graph: next };
}

/** A blank map: one start node in the first cell. */
export function blankGraph(): FlowGraph {
  return { v: 1, nodes: [{ id: 'start', kind: 'start', label: 'Start', x: 100, y: 80 }], edges: [] };
}

// --- Offline "From steps" -------------------------------------------------------------------

/** Numbering prefixes stripped from step headings: `Step 1:`, `1.`, `1)`, `2 -`, `Step 3 –`. */
const STEP_PREFIX = /^\s*(?:step\s*)?(\d{1,3})\s*[.):\-–—]?\s+/i;

/** True for a numbered heading ("Step 1: ...", "1. ...", "2) ..."). */
export const isNumberedHeading = (text: string): boolean => STEP_PREFIX.test(text) && text.replace(STEP_PREFIX, '').trim() !== '';

/** Heading text without its numbering, whitespace collapsed. */
export const stripStepPrefix = (text: string): string => text.replace(STEP_PREFIX, '').replace(/\s+/g, ' ').trim();

/** Shorten a label at a word boundary (ellipsis) until it is contract-valid and fits two lines. */
export function fitLabel(text: string): string {
  // Controls and separators become spaces; the contract allows neither.
  let label = text.replace(/[\p{Cc}\u2028\u2029]/gu, ' ').replace(/\s+/g, ' ').trim() || 'Step';
  if (codePoints(label) <= MAX_NODE_LABEL && labelFits(label)) return label;
  const words = label.split(' ');
  while (words.length > 1) {
    words.pop();
    label = `${words.join(' ')}…`;
    if (codePoints(label) <= MAX_NODE_LABEL && labelFits(label)) return label;
  }
  let chars = [...words[0]!];
  while (chars.length > 1) {
    chars = chars.slice(0, -1);
    label = `${chars.join('')}…`;
    if (codePoints(label) <= MAX_NODE_LABEL && labelFits(label)) return label;
  }
  return 'Step';
}

export const MAX_STEPS = MAX_NODES;

/**
 * The deterministic offline map: one node per step title, in order, start / step... / end,
 * filled row by row, each linked to the next. Titles beyond twelve are dropped (the UI states the
 * limit before submit). Returns null for no titles.
 */
export function graphFromSteps(titles: readonly string[]): FlowGraph | null {
  const kept = titles.slice(0, MAX_STEPS).map(fitLabel);
  if (kept.length === 0) return null;
  const cells = allCells();
  const nodes: FlowNode[] = kept.map((label, i) => ({
    id: `s${i + 1}`,
    kind: kept.length === 1 ? 'step' : i === 0 ? 'start' : i === kept.length - 1 ? 'end' : 'step',
    label,
    ...cells[i]!,
  }));
  const edges: FlowEdge[] = nodes.slice(1).map((n, i) => ({ from: nodes[i]!.id, to: n.id }));
  return { v: 1, nodes, edges };
}

// --- AI: logical graphs (no coordinates) ------------------------------------------------------

export interface LogicalNode {
  id: string;
  kind: NodeKind;
  label: string;
}
export interface LogicalGraph {
  nodes: LogicalNode[];
  edges: FlowEdge[];
}

export type LogicalResult = { ok: true; graph: LogicalGraph } | { ok: false; errors: string[] };

/**
 * Check what an AI returns: `{ "nodes": [{id, kind, label}], "edges": [{from, to, label?}] }`,
 * closed objects, same id/kind/label/edge rules as the file contract, no coordinates.
 */
export function validateLogical(value: unknown): LogicalResult {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return { ok: false, errors: ['answer must be a JSON object'] };
  const raw = value as Record<string, unknown>;
  const extra = Object.keys(raw).filter((k) => k !== 'nodes' && k !== 'edges');
  if (extra.length) return { ok: false, errors: [`unknown field "${extra[0]}"`] };
  if (!Array.isArray(raw.nodes)) return { ok: false, errors: ['"nodes" must be an array'] };
  // Borrow the file contract's checks by placing nodes on distinct cells.
  const cells = allCells();
  const probe = validate({
    v: 1,
    nodes: (raw.nodes as unknown[]).map((n, i) =>
      typeof n === 'object' && n !== null && !Array.isArray(n) ? { ...(n as object), ...(cells[i] ?? { x: -1, y: -1 }) } : n),
    edges: raw.edges ?? [],
  });
  if (!probe.ok) return { ok: false, errors: probe.errors.map((e) => e.replace(/x, y must be a cell centre.*$/, 'too many nodes')) };
  const coordinateKeys = (raw.nodes as Record<string, unknown>[]).some((n) => 'x' in n || 'y' in n);
  if (coordinateKeys) return { ok: false, errors: ['nodes must not carry coordinates'] };
  return {
    ok: true,
    graph: {
      nodes: probe.graph.nodes.map(({ id, kind, label }) => ({ id, kind, label })),
      edges: probe.graph.edges,
    },
  };
}

/** Parse an AI's final answer text (JSON, optionally wrapped in whitespace) as a logical graph. */
export function parseLogical(text: string): LogicalResult {
  let value: unknown;
  try {
    value = JSON.parse(text.trim());
  } catch {
    return { ok: false, errors: ['answer is not JSON'] };
  }
  return validateLogical(value);
}

/**
 * Place a logical graph: ids that survive from `current` keep their cell; new ids take the first
 * vacant cells in reading order, in array order. Labels that overflow two lines are shortened.
 */
export function placeLogical(logical: LogicalGraph, current: FlowGraph | null): EditResult {
  if (logical.nodes.length > MAX_NODES) return refuse('full', `A map has at most ${MAX_NODES} nodes`);
  const kept = new Map((current?.nodes ?? []).map((n) => [n.id, n]));
  const used = new Set<string>();
  for (const n of logical.nodes) {
    const old = kept.get(n.id);
    if (old) used.add(`${old.x},${old.y}`);
  }
  const free = allCells().filter((c) => !used.has(`${c.x},${c.y}`));
  const nodes: FlowNode[] = logical.nodes.map((n) => {
    const old = kept.get(n.id);
    const at = old ? { x: old.x, y: old.y } : free.shift()!;
    return { id: n.id, kind: n.kind, label: labelFits(n.label) ? n.label : fitLabel(n.label), x: at.x, y: at.y };
  });
  const graph: FlowGraph = { v: 1, nodes, edges: logical.edges.map((e) => ({ ...e })) };
  const check = validate(graph);
  return check.ok ? { ok: true, graph: check.graph } : refuse('bad-label', check.errors[0]!);
}

/** The logical part of a graph, for the AI envelope (coordinates removed). */
export const toLogical = (graph: FlowGraph): LogicalGraph => ({
  nodes: graph.nodes.map(({ id, kind, label }) => ({ id, kind, label })),
  edges: graph.edges.map((e) => ({ ...e })),
});

// --- Review diff ------------------------------------------------------------------------------

export interface GraphDiff {
  addedNodes: string[];
  removedNodes: string[];
  /** Same id, different label or kind. Moves are not changes (AI never moves surviving nodes). */
  changedNodes: string[];
  addedEdges: string[];
  removedEdges: string[];
  /** Same pair, different label. */
  changedEdges: string[];
}

/** Compare by stable keys: node ids and directed edge pairs. `before` may be null (generate). */
export function diffGraphs(before: FlowGraph | null, after: FlowGraph): GraphDiff {
  const oldNodes = new Map((before?.nodes ?? []).map((n) => [n.id, n]));
  const newNodes = new Map(after.nodes.map((n) => [n.id, n]));
  const oldEdges = new Map((before?.edges ?? []).map((e) => [edgeKey(e), e]));
  const newEdges = new Map(after.edges.map((e) => [edgeKey(e), e]));
  return {
    addedNodes: after.nodes.filter((n) => !oldNodes.has(n.id)).map((n) => n.id),
    removedNodes: (before?.nodes ?? []).filter((n) => !newNodes.has(n.id)).map((n) => n.id),
    changedNodes: after.nodes.filter((n) => {
      const o = oldNodes.get(n.id);
      return o !== undefined && (o.label !== n.label || o.kind !== n.kind);
    }).map((n) => n.id),
    addedEdges: after.edges.filter((e) => !oldEdges.has(edgeKey(e))).map(edgeKey),
    removedEdges: (before?.edges ?? []).filter((e) => !newEdges.has(edgeKey(e))).map(edgeKey),
    changedEdges: after.edges.filter((e) => {
      const o = oldEdges.get(edgeKey(e));
      return o !== undefined && o.label !== e.label;
    }).map(edgeKey),
  };
}

/** "2 steps added, 1 removed, 3 links added" style summary with explicit counts (never empty). */
export function describeDiff(diff: GraphDiff): string {
  const parts: string[] = [];
  const count = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;
  if (diff.addedNodes.length) parts.push(`${count(diff.addedNodes.length, 'step', 'steps')} added`);
  if (diff.removedNodes.length) parts.push(`${count(diff.removedNodes.length, 'step', 'steps')} removed`);
  if (diff.changedNodes.length) parts.push(`${count(diff.changedNodes.length, 'step', 'steps')} renamed`);
  if (diff.addedEdges.length) parts.push(`${count(diff.addedEdges.length, 'link', 'links')} added`);
  if (diff.removedEdges.length) parts.push(`${count(diff.removedEdges.length, 'link', 'links')} removed`);
  if (diff.changedEdges.length) parts.push(`${count(diff.changedEdges.length, 'link', 'links')} relabelled`);
  return parts.length ? parts.join(', ') : 'No changes';
}

