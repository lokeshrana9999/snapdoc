/**
 * The `snapdoc-flow` file contract: one strict, closed JSON object per fenced block.
 *
 * Pure: no DOM, no Node, no React. The editor, the print adapter and (later) the AI service all
 * go through `parse` / `validate` / `serialize`, so they can never disagree about what a valid
 * diagram is.
 */

export const FLOW_LANG = 'snapdoc-flow';
export const FLOW_VERSION = 1;
export const MAX_SOURCE_BYTES = 8 * 1024;
export const MAX_NODES = 12;
export const MAX_EDGES = 18;
export const MAX_NODE_LABEL = 32;
export const MAX_EDGE_LABEL = 12;

/** Sheet: 4 columns x 3 rows of 200 x 160 cells; node centres at 100 + 200c, 80 + 160r. */
export const COLUMNS = 4;
export const ROWS = 3;
export const CELL_W = 200;
export const CELL_H = 160;
export const SHEET_W = COLUMNS * CELL_W;
export const SHEET_H = ROWS * CELL_H;

export const NODE_KINDS = ['start', 'step', 'decision', 'end'] as const;
export type NodeKind = (typeof NODE_KINDS)[number];

export interface FlowNode {
  id: string;
  kind: NodeKind;
  label: string;
  x: number;
  y: number;
}

export interface FlowEdge {
  from: string;
  to: string;
  label?: string;
}

export interface FlowGraph {
  v: 1;
  nodes: FlowNode[];
  edges: FlowEdge[];
}

export type ParseResult =
  | { ok: true; graph: FlowGraph }
  /**
   * `too-large`: over 8 KiB of UTF-8. `syntax`: not JSON. `version`: a `v` this build does not
   * know (kept as raw source, never rewritten). `invalid`: breaks the contract.
   */
  | { ok: false; reason: 'too-large' | 'syntax' | 'version' | 'invalid'; errors: string[] };

const ID = /^[a-z][a-z0-9_]{0,23}$/;
// C0/C1 controls, DEL, and the line/paragraph separators: labels are one plain line.
const CONTROL = new RegExp(`[\\p{Cc}${String.fromCharCode(0x2028, 0x2029)}]`, 'u');
const NODE_KEYS = ['id', 'kind', 'label', 'x', 'y'];
const EDGE_KEYS = ['from', 'to', 'label'];
const ROOT_KEYS = ['v', 'nodes', 'edges'];

/** Bytes of `text` as UTF-8, without TextEncoder (not in every runtime's type libs). */
export function utf8Length(text: string): number {
  let bytes = 0;
  for (const ch of text) {
    const code = ch.codePointAt(0)!;
    bytes += code < 0x80 ? 1 : code < 0x800 ? 2 : code < 0x10000 ? 3 : 4;
  }
  return bytes;
}

export const codePoints = (text: string): number => [...text].length;

/** Column and row of a centre, or null when it is not on the grid. */
export function cellOf(x: number, y: number): { col: number; row: number } | null {
  const col = (x - CELL_W / 2) / CELL_W;
  const row = (y - CELL_H / 2) / CELL_H;
  if (!Number.isInteger(col) || !Number.isInteger(row)) return null;
  if (col < 0 || col >= COLUMNS || row < 0 || row >= ROWS) return null;
  return { col, row };
}

export const centreOf = (col: number, row: number) => ({ x: CELL_W / 2 + CELL_W * col, y: CELL_H / 2 + CELL_H * row });

/** Directed pair key, the edge's identity: `from>to`. */
export const edgeKey = (edge: { from: string; to: string }): string => `${edge.from}>${edge.to}`;

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

function label(value: unknown, max: number, where: string, errors: string[]): value is string {
  if (typeof value !== 'string') {
    errors.push(`${where}: label must be a string`);
    return false;
  }
  const length = codePoints(value);
  if (length < 1 || length > max) errors.push(`${where}: label must be 1-${max} characters`);
  else if (CONTROL.test(value)) errors.push(`${where}: label must be one line with no control characters`);
  else if (value.trim() !== value || value.trim() === '') errors.push(`${where}: label must not start or end with spaces`);
  else return true;
  return false;
}

function closed(value: Record<string, unknown>, allowed: string[], where: string, errors: string[]): void {
  for (const key of Object.keys(value)) {
    if (!allowed.includes(key)) errors.push(`${where}: unknown field "${key}"`);
  }
}

/** Check a parsed value against the contract. Errors are short, human-readable, in order. */
export function validate(value: unknown): ParseResult {
  if (!isRecord(value)) return { ok: false, reason: 'invalid', errors: ['diagram must be a JSON object'] };
  if (value.v !== FLOW_VERSION) {
    const known = typeof value.v === 'number' && Number.isInteger(value.v) && value.v > FLOW_VERSION;
    return {
      ok: false,
      reason: known ? 'version' : 'invalid',
      errors: [known ? `version ${String(value.v)} needs a newer Snapdoc` : '"v" must be 1'],
    };
  }
  const errors: string[] = [];
  closed(value, ROOT_KEYS, 'diagram', errors);
  const { nodes, edges } = value;
  if (!Array.isArray(nodes)) errors.push('"nodes" must be an array');
  else if (nodes.length < 1 || nodes.length > MAX_NODES) errors.push(`a diagram has 1-${MAX_NODES} nodes`);
  if (!Array.isArray(edges)) errors.push('"edges" must be an array');
  else if (edges.length > MAX_EDGES) errors.push(`a diagram has at most ${MAX_EDGES} edges`);
  if (errors.length) return { ok: false, reason: 'invalid', errors };

  const ids = new Set<string>();
  const cells = new Map<string, string>();
  (nodes as unknown[]).forEach((raw, index) => {
    const where = `node ${index + 1}`;
    if (!isRecord(raw)) return void errors.push(`${where}: must be an object`);
    closed(raw, NODE_KEYS, where, errors);
    const { id, kind, x, y } = raw;
    if (typeof id !== 'string' || !ID.test(id)) errors.push(`${where}: id must match [a-z][a-z0-9_]{0,23}`);
    else if (ids.has(id)) errors.push(`${where}: duplicate id "${id}"`);
    else ids.add(id);
    if (!NODE_KINDS.includes(kind as NodeKind)) errors.push(`${where}: kind must be ${NODE_KINDS.join(', ')}`);
    label(raw.label, MAX_NODE_LABEL, where, errors);
    const cell = typeof x === 'number' && typeof y === 'number' ? cellOf(x, y) : null;
    if (!cell) errors.push(`${where}: x, y must be a cell centre (100 + 200c, 80 + 160r)`);
    else {
      const key = `${x},${y}`;
      const other = cells.get(key);
      if (other !== undefined) errors.push(`${where}: cell ${key} is already used by "${other}"`);
      else cells.set(key, typeof id === 'string' ? id : `node ${index + 1}`);
    }
  });

  const pairs = new Set<string>();
  (edges as unknown[]).forEach((raw, index) => {
    const where = `edge ${index + 1}`;
    if (!isRecord(raw)) return void errors.push(`${where}: must be an object`);
    closed(raw, EDGE_KEYS, where, errors);
    const { from, to } = raw;
    if (typeof from !== 'string' || typeof to !== 'string') return void errors.push(`${where}: from and to must be node ids`);
    if (!ids.has(from)) errors.push(`${where}: unknown node "${from}"`);
    if (!ids.has(to)) errors.push(`${where}: unknown node "${to}"`);
    if (from === to) errors.push(`${where}: a node cannot link to itself`);
    const key = edgeKey({ from, to });
    if (pairs.has(key)) errors.push(`${where}: duplicate link ${from} -> ${to}`);
    pairs.add(key);
    if ('label' in raw) label(raw.label, MAX_EDGE_LABEL, where, errors);
  });
  if (errors.length) return { ok: false, reason: 'invalid', errors };

  // Rebuild in contract key order so nothing but contract fields survives.
  const graph: FlowGraph = {
    v: 1,
    nodes: (nodes as FlowNode[]).map(({ id, kind, label, x, y }) => ({ id, kind, label, x, y })),
    edges: (edges as FlowEdge[]).map(({ from, to, label }) => (label === undefined ? { from, to } : { from, to, label })),
  };
  return { ok: true, graph };
}

/** Parse fence body text. The 8 KiB cap is checked on the bytes before JSON.parse runs. */
export function parse(source: string): ParseResult {
  if (utf8Length(source) > MAX_SOURCE_BYTES) {
    return { ok: false, reason: 'too-large', errors: [`a diagram is at most ${MAX_SOURCE_BYTES} bytes`] };
  }
  let value: unknown;
  try {
    value = JSON.parse(source);
  } catch (error) {
    return { ok: false, reason: 'syntax', errors: [`not valid JSON: ${(error as Error).message}`] };
  }
  return validate(value);
}

const record = (entries: [string, string | number][]): string =>
  `{${entries.map(([key, value]) => `${JSON.stringify(key)}:${JSON.stringify(value)}`).join(',')}}`;

/**
 * Canonical bytes: example key order, LF, one record per line, array order preserved, no
 * trailing newline (the fence adds it). Call only on an explicit graph change; unrelated edits
 * keep the source exactly as written.
 */
export function serialize(graph: FlowGraph): string {
  const nodes = graph.nodes.map((n) => record([['id', n.id], ['kind', n.kind], ['label', n.label], ['x', n.x], ['y', n.y]]));
  const edges = graph.edges.map((e) =>
    record(e.label === undefined ? [['from', e.from], ['to', e.to]] : [['from', e.from], ['to', e.to], ['label', e.label]]),
  );
  const list = (items: string[]) => (items.length ? `[\n    ${items.join(',\n    ')}\n  ]` : '[]');
  return `{\n  "v": 1,\n  "nodes": ${list(nodes)},\n  "edges": ${list(edges)}\n}`;
}

/** True when `source` is exactly what `serialize` would write for it. */
export function isCanonical(source: string): boolean {
  const result = parse(source);
  return result.ok && serialize(result.graph) === source;
}
