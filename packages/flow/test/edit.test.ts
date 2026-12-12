import { describe, expect, it } from 'vitest';
import {
  MAX_EDGES,
  MAX_NODES,
  codePoints,
  edgeKey,
  parse,
  serialize,
  validate,
} from '../src/model';
import type { FlowGraph, NodeKind } from '../src/model';
import {
  MAX_STEPS,
  addNode,
  allCells,
  blankGraph,
  checkApply,
  connect,
  deleteEdge,
  deleteNode,
  describeDiff,
  diffGraphs,
  edgeLabelErrors,
  firstVacantCell,
  fitLabel,
  freshId,
  graphFromSteps,
  incidentEdges,
  isNumberedHeading,
  labelEdge,
  labelFits,
  moveNode,
  nodeAt,
  nodeLabelErrors,
  parseLogical,
  placeLogical,
  renameNode,
  setKind,
  snapToCell,
  stripStepPrefix,
  toLogical,
  validateLogical,
} from '../src/edit';
import type { EditResult, GraphDiff, LogicalGraph } from '../src/edit';

/** The example diagram from the plan's file contract. */
const sso = (): FlowGraph => ({
  v: 1,
  nodes: [
    { id: 'join', kind: 'start', label: 'Configure IdP', x: 100, y: 80 },
    { id: 'mail', kind: 'step', label: 'Map claims', x: 300, y: 80 },
    { id: 'ok', kind: 'decision', label: 'Pilot passed?', x: 500, y: 80 },
    { id: 'home', kind: 'end', label: 'Enforce SSO', x: 700, y: 80 },
    { id: 'retry', kind: 'step', label: 'Review claims', x: 500, y: 240 },
  ],
  edges: [
    { from: 'join', to: 'mail' },
    { from: 'mail', to: 'ok' },
    { from: 'ok', to: 'home', label: 'Yes' },
    { from: 'ok', to: 'retry', label: 'No' },
    { from: 'retry', to: 'mail' },
  ],
});

const snapshot = (g: FlowGraph): string => JSON.stringify(g);

function good(result: EditResult): FlowGraph {
  if (!result.ok) throw new Error(`expected ok, got ${result.reason}: ${result.message}`);
  return result.graph;
}

function bad(result: EditResult): { reason: string; message: string } {
  if (result.ok) throw new Error('expected a refusal, got ok');
  return { reason: result.reason, message: result.message };
}

/** Twelve nodes, eleven edges. */
const full = (): FlowGraph => {
  const g = graphFromSteps(Array.from({ length: MAX_NODES }, (_, i) => `Step ${i + 1} title`));
  if (!g) throw new Error('no graph');
  return g;
};

const LS = String.fromCharCode(0x2028);
const PS = String.fromCharCode(0x2029);
const WIDE = 'W'.repeat(32); // 32 code points, valid by the file contract, far too wide for two lines

const logical = (): LogicalGraph => ({
  nodes: [
    { id: 'a', kind: 'start', label: 'Begin' },
    { id: 'b', kind: 'step', label: 'Work' },
    { id: 'c', kind: 'end', label: 'Done' },
  ],
  edges: [{ from: 'a', to: 'b' }, { from: 'b', to: 'c', label: 'ok' }],
});

describe('allCells, firstVacantCell, nodeAt', () => {
  it('lists the twelve cells in reading order', () => {
    const cells = allCells();
    expect(cells).toHaveLength(12);
    expect(cells[0]).toEqual({ x: 100, y: 80 });
    expect(cells[1]).toEqual({ x: 300, y: 80 });
    expect(cells[3]).toEqual({ x: 700, y: 80 });
    expect(cells[4]).toEqual({ x: 100, y: 240 });
    expect(cells[11]).toEqual({ x: 700, y: 400 });
    for (let i = 1; i < cells.length; i++) {
      const a = cells[i - 1]!;
      const b = cells[i]!;
      expect(b.y > a.y || (b.y === a.y && b.x > a.x)).toBe(true);
    }
    expect(new Set(cells.map((c) => `${c.x},${c.y}`)).size).toBe(12);
  });

  it('finds the first vacant cell in reading order, holes included', () => {
    expect(firstVacantCell(blankGraph())).toEqual({ x: 300, y: 80 });
    const g = full();
    expect(firstVacantCell(g)).toBeNull();
    const hole = good(deleteNode(g, 's6'));
    expect(firstVacantCell(hole)).toEqual({ x: 300, y: 240 });
    expect(firstVacantCell(sso())).toEqual({ x: 100, y: 240 });
  });

  it('finds the node at a cell centre, or nothing', () => {
    const g = sso();
    expect(nodeAt(g, 500, 240)?.id).toBe('retry');
    expect(nodeAt(g, 100, 80)?.id).toBe('join');
    expect(nodeAt(g, 700, 400)).toBeUndefined();
    expect(nodeAt(g, 101, 80)).toBeUndefined();
  });
});

describe('snapToCell', () => {
  it('snaps interior points to the centre of the cell they are in', () => {
    expect(snapToCell(0, 0)).toEqual({ x: 100, y: 80 });
    expect(snapToCell(199.9, 159.9)).toEqual({ x: 100, y: 80 });
    expect(snapToCell(200, 160)).toEqual({ x: 300, y: 240 });
    expect(snapToCell(399, 479)).toEqual({ x: 300, y: 400 });
    expect(snapToCell(590, 250)).toEqual({ x: 500, y: 240 });
    expect(snapToCell(799, 479)).toEqual({ x: 700, y: 400 });
  });

  it('clamps points off the sheet onto the nearest edge cell', () => {
    expect(snapToCell(-50, -50)).toEqual({ x: 100, y: 80 });
    expect(snapToCell(5000, 5000)).toEqual({ x: 700, y: 400 });
    expect(snapToCell(900, 100)).toEqual({ x: 700, y: 80 });
    expect(snapToCell(100, -1000)).toEqual({ x: 100, y: 80 });
    expect(snapToCell(-1, 1000)).toEqual({ x: 100, y: 400 });
    expect(snapToCell(Infinity, -Infinity)).toEqual({ x: 700, y: 80 });
  });

  it('always lands on a vacant-checkable cell centre', () => {
    const centres = new Set(allCells().map((c) => `${c.x},${c.y}`));
    for (let x = -100; x <= 900; x += 37) for (let y = -100; y <= 580; y += 41) {
      const c = snapToCell(x, y);
      expect(centres.has(`${c.x},${c.y}`)).toBe(true);
    }
  });
});

describe('freshId', () => {
  it('returns the base when free, then base_2, base_3', () => {
    const g = blankGraph();
    expect(freshId(g, 'step')).toBe('step');
    const g2 = good(addNode(g, { id: 'step' }));
    expect(freshId(g2, 'step')).toBe('step_2');
    const g3 = good(addNode(g2, { id: 'step_2' }));
    expect(freshId(g3, 'step')).toBe('step_3');
  });

  it('defaults to "node" and sanitises to the contract id pattern', () => {
    const g = blankGraph();
    expect(freshId(g)).toBe('node');
    expect(freshId(g, 'Hello World!')).toBe('hello_world_');
    expect(freshId(g, '123abc')).toBe('abc');
    expect(freshId(g, '!!!')).toBe('node');
    expect(freshId(g, '')).toBe('node');
    const long = freshId(g, 'x'.repeat(60));
    expect(long).toHaveLength(18);
  });

  it('stays contract-valid when suffixed and unique across many additions', () => {
    let g = blankGraph();
    const ids = new Set(g.nodes.map((n) => n.id));
    for (let i = 0; i < MAX_NODES - 1; i++) {
      const r = addNode(g, { label: `n${i}` });
      g = good(r);
      expect(ids.has(r.id!)).toBe(false);
      ids.add(r.id!);
    }
    expect(validate(g).ok).toBe(true);
    expect(g.nodes.map((n) => n.id).slice(1, 4)).toEqual(['step', 'step_2', 'step_3']);
    // A maximal stem plus a suffix still fits the 24-character id limit.
    const stem = 'a'.repeat(18);
    let g2 = blankGraph();
    g2 = good(addNode(g2, { id: stem }));
    const next = freshId(g2, stem);
    expect(next).toBe(`${stem}_2`);
    expect(validate({ ...g2, nodes: [...g2.nodes, { id: next, kind: 'step', label: 'x', x: 500, y: 80 }] }).ok).toBe(true);
  });
});

describe('moveNode', () => {
  it('moves a node to a free cell, keeping order and edges', () => {
    const g = sso();
    const next = good(moveNode(g, 'retry', 700, 400));
    expect(nodeAt(next, 700, 400)?.id).toBe('retry');
    expect(nodeAt(next, 500, 240)).toBeUndefined();
    expect(next.nodes.map((n) => n.id)).toEqual(g.nodes.map((n) => n.id));
    expect(next.edges).toEqual(g.edges);
    expect(validate(next).ok).toBe(true);
  });

  it('refuses an occupied cell and names the node in the way', () => {
    const r = bad(moveNode(sso(), 'retry', 300, 80));
    expect(r.reason).toBe('occupied');
    expect(r.message).toMatch(/^Cell taken by /);
    expect(r.message).toContain('Map claims');
  });

  it('refuses a cell outside the map and a point that is not a cell centre', () => {
    expect(bad(moveNode(sso(), 'retry', 900, 80)).reason).toBe('off-sheet');
    expect(bad(moveNode(sso(), 'retry', 100, 560)).reason).toBe('off-sheet');
    expect(bad(moveNode(sso(), 'retry', -100, 80)).reason).toBe('off-sheet');
    expect(bad(moveNode(sso(), 'retry', 150, 80)).reason).toBe('off-sheet');
  });

  it('refuses an unknown node', () => {
    expect(bad(moveNode(sso(), 'nope', 100, 240)).reason).toBe('unknown-node');
  });

  it('allows moving a node onto its own cell', () => {
    const g = sso();
    const next = good(moveNode(g, 'mail', 300, 80));
    expect(next).toEqual(g);
    expect(next).not.toBe(g);
  });

  it('never mutates its input, on success or refusal', () => {
    const g = sso();
    const before = snapshot(g);
    const nodesRef = g.nodes;
    const first = g.nodes[0];
    moveNode(g, 'retry', 700, 400);
    moveNode(g, 'retry', 300, 80);
    moveNode(g, 'retry', 900, 80);
    expect(snapshot(g)).toBe(before);
    expect(g.nodes).toBe(nodesRef);
    expect(g.nodes[0]).toBe(first);
  });
});

describe('addNode', () => {
  it('adds a step at the first vacant cell in reading order', () => {
    const r = addNode(blankGraph());
    const g = good(r);
    expect(g.nodes).toHaveLength(2);
    const added = g.nodes[1]!;
    expect(added).toMatchObject({ kind: 'step', label: 'New step', x: 300, y: 80 });
    expect(r.id).toBe(added.id);
    expect(validate(g).ok).toBe(true);
  });

  it('fills holes before later cells', () => {
    const hole = good(deleteNode(sso(), 'mail'));
    const g = good(addNode(hole));
    expect(g.nodes.at(-1)).toMatchObject({ x: 300, y: 80 });
  });

  it('fills every cell in reading order and then is full at twelve', () => {
    let g = blankGraph();
    for (let i = 1; i < MAX_NODES; i++) g = good(addNode(g));
    expect(g.nodes).toHaveLength(MAX_NODES);
    expect(g.nodes.map((n) => ({ x: n.x, y: n.y }))).toEqual(allCells());
    expect(validate(g).ok).toBe(true);
    const r = addNode(g);
    expect(bad(r).reason).toBe('full');
    expect(g.nodes).toHaveLength(MAX_NODES);
  });

  it('honours label, kind, id and cell options', () => {
    const r = addNode(blankGraph(), { label: 'Approve?', kind: 'decision', id: 'approve', at: { x: 700, y: 400 } });
    const g = good(r);
    expect(r.id).toBe('approve');
    expect(g.nodes.at(-1)).toEqual({ id: 'approve', kind: 'decision', label: 'Approve?', x: 700, y: 400 });
  });

  it('refuses an occupied or off-sheet explicit cell', () => {
    expect(bad(addNode(blankGraph(), { at: { x: 100, y: 80 } })).reason).toBe('occupied');
    expect(bad(addNode(blankGraph(), { at: { x: 900, y: 80 } })).reason).toBe('off-sheet');
  });

  it('refuses a label that is invalid or does not fit two lines', () => {
    expect(bad(addNode(blankGraph(), { label: WIDE })).reason).toBe('bad-label');
    expect(bad(addNode(blankGraph(), { label: '' })).reason).toBe('bad-label');
    expect(bad(addNode(blankGraph(), { label: 'x'.repeat(33) })).reason).toBe('bad-label');
  });

  it('generates unique contract-valid ids and does not mutate the input', () => {
    const g = blankGraph();
    const before = snapshot(g);
    const a = addNode(g);
    const b = addNode(g);
    expect(snapshot(g)).toBe(before);
    expect(a.id).toBe(b.id);
    const two = good(addNode(good(a)));
    expect(new Set(two.nodes.map((n) => n.id)).size).toBe(3);
    expect(validate(two).ok).toBe(true);
  });
});

describe('renameNode', () => {
  it('renames a node and leaves everything else alone', () => {
    const g = sso();
    const next = good(renameNode(g, 'mail', 'Map the claims'));
    expect(next.nodes.find((n) => n.id === 'mail')!.label).toBe('Map the claims');
    expect(next.nodes.filter((n) => n.id !== 'mail')).toEqual(g.nodes.filter((n) => n.id !== 'mail'));
    expect(next.edges).toEqual(g.edges);
    expect(g.nodes[1]!.label).toBe('Map claims');
  });

  it('accepts a label of exactly 32 code points and refuses 33', () => {
    expect(good(renameNode(sso(), 'mail', 'i'.repeat(32))).nodes[1]!.label).toHaveLength(32);
    const r = bad(renameNode(sso(), 'mail', 'i'.repeat(33)));
    expect(r.reason).toBe('bad-label');
    expect(r.message).toBe('label must be 1-32 characters');
  });

  it('refuses an empty label and one with outer spaces', () => {
    const empty = bad(renameNode(sso(), 'mail', ''));
    expect(empty.reason).toBe('bad-label');
    expect(empty.message).toBe('label must be 1-32 characters');
    expect(bad(renameNode(sso(), 'mail', ' pad')).message).toBe('label must not start or end with spaces');
    expect(bad(renameNode(sso(), 'mail', 'pad ')).reason).toBe('bad-label');
    expect(bad(renameNode(sso(), 'mail', '   ')).reason).toBe('bad-label');
  });

  it('refuses control characters and line separators', () => {
    for (const label of ['a\nb', 'a\tb', `a${String.fromCharCode(7)}b`, `a${LS}b`, `a${PS}b`, `a${String.fromCharCode(0x7f)}b`]) {
      const r = bad(renameNode(sso(), 'mail', label));
      expect(r.reason).toBe('bad-label');
      expect(r.message).toBe('label must be one line with no control characters');
    }
  });

  it('refuses a label that wraps past two lines (wide letters, wide scripts)', () => {
    expect(labelFits(WIDE)).toBe(false);
    const r = bad(renameNode(sso(), 'mail', WIDE));
    expect(r.reason).toBe('bad-label');
    expect(r.message).toBe('label does not fit on two lines');
    expect(bad(renameNode(sso(), 'mail', '漢'.repeat(32))).message).toBe('label does not fit on two lines');
  });

  it('refuses an unknown node and never mutates the input', () => {
    const g = sso();
    const before = snapshot(g);
    expect(bad(renameNode(g, 'nope', 'x')).reason).toBe('unknown-node');
    renameNode(g, 'mail', 'Changed');
    renameNode(g, 'mail', WIDE);
    expect(snapshot(g)).toBe(before);
  });
});

describe('setKind', () => {
  it('changes only the kind', () => {
    const g = sso();
    const next = good(setKind(g, 'mail', 'decision'));
    expect(next.nodes[1]).toEqual({ ...g.nodes[1]!, kind: 'decision' });
    expect(next.nodes.filter((n) => n.id !== 'mail')).toEqual(g.nodes.filter((n) => n.id !== 'mail'));
    expect(g.nodes[1]!.kind).toBe('step');
  });

  it('refuses an unknown node and an unknown kind', () => {
    expect(bad(setKind(sso(), 'nope', 'end')).reason).toBe('unknown-node');
    const r = bad(setKind(sso(), 'mail', 'banana' as NodeKind));
    expect(r.reason).toBe('bad-label');
    expect(r.message).toBe('Unknown kind');
  });
});

describe('deleteNode and incidentEdges', () => {
  it('lists the edges that touch a node, in graph order', () => {
    expect(incidentEdges(sso(), 'ok').map(edgeKey)).toEqual(['mail>ok', 'ok>home', 'ok>retry']);
    expect(incidentEdges(sso(), 'mail').map(edgeKey)).toEqual(['join>mail', 'mail>ok', 'retry>mail']);
    expect(incidentEdges(sso(), 'nope')).toEqual([]);
  });

  it('removes the node and its incident edges, keeping other edges in order', () => {
    const g = sso();
    const next = good(deleteNode(g, 'ok'));
    expect(next.nodes.map((n) => n.id)).toEqual(['join', 'mail', 'home', 'retry']);
    expect(next.edges.map(edgeKey)).toEqual(['join>mail', 'retry>mail']);
    expect(validate(next).ok).toBe(true);
    expect(g.nodes).toHaveLength(5);
    expect(g.edges).toHaveLength(5);
  });

  it('keeps edge labels of surviving edges', () => {
    const next = good(deleteNode(sso(), 'retry'));
    expect(next.edges).toContainEqual({ from: 'ok', to: 'home', label: 'Yes' });
    expect(next.edges).toHaveLength(3);
  });

  it('refuses the last node and an unknown node', () => {
    const r = bad(deleteNode(blankGraph(), 'start'));
    expect(r.reason).toBe('last-node');
    expect(bad(deleteNode(sso(), 'nope')).reason).toBe('unknown-node');
    const two = good(deleteNode(good(addNode(blankGraph(), { id: 'b' })), 'b'));
    expect(two.nodes).toHaveLength(1);
  });
});

describe('connect', () => {
  it('appends a link at the end of the list', () => {
    const g = sso();
    const next = good(connect(g, 'join', 'home'));
    expect(next.edges).toHaveLength(6);
    expect(next.edges.at(-1)).toEqual({ from: 'join', to: 'home' });
    expect('label' in next.edges.at(-1)!).toBe(false);
    expect(g.edges).toHaveLength(5);
    expect(validate(next).ok).toBe(true);
  });

  it('adds an optional label', () => {
    const next = good(connect(sso(), 'join', 'home', 'Skip'));
    expect(next.edges.at(-1)).toEqual({ from: 'join', to: 'home', label: 'Skip' });
  });

  it('refuses a self link, a duplicate and an unknown node', () => {
    expect(bad(connect(sso(), 'mail', 'mail')).reason).toBe('self-edge');
    expect(bad(connect(sso(), 'join', 'mail')).reason).toBe('duplicate-edge');
    expect(bad(connect(sso(), 'join', 'nope')).reason).toBe('unknown-node');
    expect(bad(connect(sso(), 'nope', 'join')).reason).toBe('unknown-node');
  });

  it('allows the reverse of an existing pair', () => {
    const next = good(connect(sso(), 'mail', 'join'));
    expect(next.edges.at(-1)).toEqual({ from: 'mail', to: 'join' });
    expect(validate(next).ok).toBe(true);
  });

  it('refuses a 19th link', () => {
    let g = full();
    for (let i = 1; i <= 7; i++) g = good(connect(g, `s${i}`, `s${i + 2}`));
    expect(g.edges).toHaveLength(MAX_EDGES);
    expect(validate(g).ok).toBe(true);
    const r = bad(connect(g, 's1', 's12'));
    expect(r.reason).toBe('too-many-edges');
    expect(g.edges).toHaveLength(MAX_EDGES);
  });

  it('refuses a label that breaks the edge contract', () => {
    expect(bad(connect(sso(), 'join', 'home', 'x'.repeat(13))).reason).toBe('bad-label');
    expect(bad(connect(sso(), 'join', 'home', ' x')).reason).toBe('bad-label');
    expect(bad(connect(sso(), 'join', 'home', 'a\nb')).reason).toBe('bad-label');
  });
});

describe('labelEdge and deleteEdge', () => {
  it('sets a label on an unlabelled edge, keeping position', () => {
    const g = sso();
    const next = good(labelEdge(g, 'join>mail', 'Go'));
    expect(next.edges[0]).toEqual({ from: 'join', to: 'mail', label: 'Go' });
    expect(next.edges.slice(1)).toEqual(g.edges.slice(1));
    expect(g.edges[0]).toEqual({ from: 'join', to: 'mail' });
  });

  it('changes an existing label', () => {
    expect(good(labelEdge(sso(), 'ok>home', 'Sure')).edges[2]).toEqual({ from: 'ok', to: 'home', label: 'Sure' });
  });

  it('clears the label for empty, whitespace-only and undefined, leaving no label key', () => {
    for (const value of ['', '   ', undefined]) {
      const next = good(labelEdge(sso(), 'ok>home', value));
      expect(next.edges[2]).toEqual({ from: 'ok', to: 'home' });
      expect('label' in next.edges[2]!).toBe(false);
      expect(serialize(next)).not.toContain('"Yes"');
    }
  });

  it('refuses a label that is too long or padded, and an unknown link', () => {
    const long = bad(labelEdge(sso(), 'ok>home', 'x'.repeat(13)));
    expect(long.reason).toBe('bad-label');
    expect(long.message).toBe('label must be 1-12 characters');
    expect(bad(labelEdge(sso(), 'ok>home', ' pad')).reason).toBe('bad-label');
    expect(bad(labelEdge(sso(), 'home>ok', 'x')).reason).toBe('unknown-edge');
    expect(good(labelEdge(sso(), 'ok>home', 'x'.repeat(12))).edges[2]!.label).toHaveLength(12);
  });

  it('deletes one edge by directed key and refuses an unknown key', () => {
    const g = sso();
    const next = good(deleteEdge(g, 'mail>ok'));
    expect(next.edges.map(edgeKey)).toEqual(['join>mail', 'ok>home', 'ok>retry', 'retry>mail']);
    expect(next.nodes).toEqual(g.nodes);
    expect(g.edges).toHaveLength(5);
    expect(bad(deleteEdge(g, 'ok>mail')).reason).toBe('unknown-edge');
  });
});

describe('blankGraph', () => {
  it('is one valid start node in the first cell', () => {
    const g = blankGraph();
    expect(g.nodes).toEqual([{ id: 'start', kind: 'start', label: 'Start', x: 100, y: 80 }]);
    expect(g.edges).toEqual([]);
    expect(validate(g).ok).toBe(true);
    expect(blankGraph()).not.toBe(g);
  });
});

describe('label checks', () => {
  it('labelFits: true for short labels, false for wide ones, true for empty', () => {
    expect(labelFits('Map claims')).toBe(true);
    expect(labelFits('i'.repeat(32))).toBe(true);
    expect(labelFits(WIDE)).toBe(false);
    expect(labelFits('漢'.repeat(32))).toBe(false);
    expect(labelFits('Configure Identity Provider')).toBe(true);
  });

  it('nodeLabelErrors: empty array when valid, one message per failing rule otherwise', () => {
    expect(nodeLabelErrors('Map claims')).toEqual([]);
    expect(nodeLabelErrors('')).toEqual(['label must be 1-32 characters']);
    expect(nodeLabelErrors('x'.repeat(33))).toEqual(['label must be 1-32 characters']);
    expect(nodeLabelErrors('a\nb')).toEqual(['label must be one line with no control characters']);
    expect(nodeLabelErrors(' a')).toEqual(['label must not start or end with spaces']);
    expect(nodeLabelErrors(WIDE)).toEqual(['label does not fit on two lines']);
  });

  it('nodeLabelErrors strips the "node 1: " prefix', () => {
    for (const label of ['', 'x'.repeat(40), 'a\nb', ' a']) {
      for (const message of nodeLabelErrors(label)) expect(message).not.toMatch(/^node \d+:/);
    }
  });

  it('edgeLabelErrors: empty array when valid, messages without the "edge 1: " prefix', () => {
    expect(edgeLabelErrors('Yes')).toEqual([]);
    expect(edgeLabelErrors('x'.repeat(12))).toEqual([]);
    expect(edgeLabelErrors('x'.repeat(13))).toEqual(['label must be 1-12 characters']);
    expect(edgeLabelErrors('')).toEqual(['label must be 1-12 characters']);
    expect(edgeLabelErrors('a\nb')).toEqual(['label must be one line with no control characters']);
    expect(edgeLabelErrors(' a')).toEqual(['label must not start or end with spaces']);
  });
});

describe('checkApply', () => {
  it('accepts a valid diagram and returns the parsed graph', () => {
    const r = checkApply(serialize(sso()));
    expect(r.ok).toBe(true);
    if (r.ok) expect(r.graph).toEqual(sso());
  });

  it('reports label overflow as reason "invalid", naming the node', () => {
    const g = sso();
    g.nodes[1]!.label = WIDE;
    expect(parse(serialize(g)).ok).toBe(true);
    const r = checkApply(serialize(g));
    expect(r.ok).toBe(false);
    if (!r.ok) {
      expect(r.reason).toBe('invalid');
      expect(r.errors).toEqual(['node 2: label does not fit on two lines']);
    }
  });

  it('lists every overflowing node', () => {
    const g = sso();
    g.nodes[0]!.label = WIDE;
    g.nodes[3]!.label = '漢'.repeat(32);
    const r = checkApply(serialize(g));
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.errors).toEqual(['node 1: label does not fit on two lines', 'node 4: label does not fit on two lines']);
  });

  it('passes every other parse failure through unchanged', () => {
    const syntax = checkApply('not json');
    expect(syntax).toEqual(parse('not json'));
    expect(!syntax.ok && syntax.reason).toBe('syntax');

    const version = checkApply('{"v":2,"nodes":[],"edges":[]}');
    expect(version).toEqual(parse('{"v":2,"nodes":[],"edges":[]}'));
    expect(!version.ok && version.reason).toBe('version');

    const big = ' '.repeat(9000);
    expect(checkApply(big)).toEqual(parse(big));
    expect(!checkApply(big).ok && (checkApply(big) as { reason: string }).reason).toBe('too-large');

    const dup = sso();
    dup.nodes[1]!.id = 'join';
    const invalid = checkApply(JSON.stringify(dup));
    expect(invalid).toEqual(parse(JSON.stringify(dup)));
    expect(!invalid.ok && invalid.reason).toBe('invalid');
  });
});

describe('isNumberedHeading and stripStepPrefix', () => {
  const cases: [string, boolean, string][] = [
    ['Step 1: Configure Identity Provider Metadata', true, 'Configure Identity Provider Metadata'],
    ['1. Foo', true, 'Foo'],
    ['2) Bar', true, 'Bar'],
    ['Step 3 – Baz', true, 'Baz'],
    ['Step 4 - Qux', true, 'Qux'],
    ['step 5: lower case', true, 'lower case'],
    ['12.   Spaced   out', true, 'Spaced out'],
    ['7 Seven', true, 'Seven'],
    ['Prerequisites', false, 'Prerequisites'],
    ['Step: no number', false, 'Step: no number'],
    ['2024 roadmap', false, '2024 roadmap'],
    ['1.', false, '1.'],
    ['', false, ''],
  ];
  for (const [text, numbered, stripped] of cases) {
    it(`${JSON.stringify(text)} -> numbered ${numbered}`, () => {
      expect(isNumberedHeading(text)).toBe(numbered);
      expect(stripStepPrefix(text)).toBe(stripped);
    });
  }

  it('a prefix with no text after it is not numbered', () => {
    expect(isNumberedHeading('1. ')).toBe(false);
    expect(isNumberedHeading('Step 2:   ')).toBe(false);
  });

  it('collapses inner whitespace and trims', () => {
    expect(stripStepPrefix('  Step 1:   a \t b  ')).toBe('a b');
  });
});

describe('fitLabel', () => {
  const invariants = (label: string) => {
    expect(codePoints(label)).toBeLessThanOrEqual(32);
    expect(labelFits(label)).toBe(true);
    expect(nodeLabelErrors(label)).toEqual([]);
    expect(() => encodeURIComponent(label)).not.toThrow(); // no lone surrogates
  };

  it('returns a label that already fits unchanged', () => {
    expect(fitLabel('Map claims')).toBe('Map claims');
    expect(fitLabel('i'.repeat(32))).toBe('i'.repeat(32));
  });

  it('shortens at a word boundary with an ellipsis', () => {
    const text = 'Configure Identity Provider Metadata';
    expect(codePoints(text)).toBeGreaterThan(32);
    const out = fitLabel(text);
    invariants(out);
    expect(out.endsWith('…')).toBe(true);
    const stem = out.slice(0, -1);
    expect(text.startsWith(stem)).toBe(true);
    expect(text[stem.length]).toBe(' ');
    // It keeps as much as fits: adding the next word would not.
    const longer = `${text.slice(0, text.indexOf(' ', stem.length + 1) === -1 ? text.length : text.indexOf(' ', stem.length + 1))}…`;
    expect(codePoints(longer) > 32 || !labelFits(longer)).toBe(true);
  });

  it('shortens a label that has few characters but too much width', () => {
    const text = 'WWWW WWWW WWWW WWWW WWWW WWWW';
    expect(codePoints(text)).toBeLessThanOrEqual(32);
    expect(labelFits(text)).toBe(false);
    const out = fitLabel(text);
    invariants(out);
    expect(out.endsWith('…')).toBe(true);
    expect(out.length).toBeLessThan(text.length);
  });

  it('cuts a single huge word by characters', () => {
    for (const word of ['A'.repeat(100), 'W'.repeat(40), '漢'.repeat(50), '😀'.repeat(40)]) {
      const out = fitLabel(word);
      invariants(out);
      expect(out.endsWith('…')).toBe(true);
      expect(word.startsWith(out.slice(0, -1))).toBe(true);
      expect(out.length).toBeGreaterThan(1);
    }
  });

  it('turns controls and separators into spaces and collapses whitespace', () => {
    expect(fitLabel(`Line1\nLine2${String.fromCharCode(7)}x`)).toBe('Line1 Line2 x');
    expect(fitLabel(`a${LS}b${PS}c`)).toBe('a b c');
    expect(fitLabel('  tabs\tand   spaces  ')).toBe('tabs and spaces');
    invariants(fitLabel(`${'long word '.repeat(10)}\n${'x'.repeat(50)}`));
  });

  it('falls back to "Step" for empty or control-only input', () => {
    expect(fitLabel('')).toBe('Step');
    expect(fitLabel('   ')).toBe('Step');
    expect(fitLabel('\n\t')).toBe('Step');
  });

  it('is deterministic and always passes the contract', () => {
    const samples = ['Hello', 'x'.repeat(33), 'a b c d e f g h i j k l m n o p q r s t', 'ÀÉÎÕÜ '.repeat(8), '1234567890'.repeat(5)];
    for (const s of samples) {
      expect(fitLabel(s)).toBe(fitLabel(s));
      invariants(fitLabel(s));
    }
  });
});

describe('graphFromSteps', () => {
  const titles = (n: number) => Array.from({ length: n }, (_, i) => `Step number ${i + 1}`);

  it('returns null for no steps', () => {
    expect(graphFromSteps([])).toBeNull();
  });

  it('makes one plain step for a single title', () => {
    const g = graphFromSteps(['Only']);
    expect(g).toEqual({ v: 1, nodes: [{ id: 's1', kind: 'step', label: 'Only', x: 100, y: 80 }], edges: [] });
  });

  it('makes start / step / end for three titles, linked in sequence along row one', () => {
    const g = graphFromSteps(['Configure IdP', 'Map claims', 'Enforce SSO'])!;
    expect(g.nodes.map((n) => [n.id, n.kind, n.label, n.x, n.y])).toEqual([
      ['s1', 'start', 'Configure IdP', 100, 80],
      ['s2', 'step', 'Map claims', 300, 80],
      ['s3', 'end', 'Enforce SSO', 500, 80],
    ]);
    expect(g.edges).toEqual([{ from: 's1', to: 's2' }, { from: 's2', to: 's3' }]);
  });

  it('two titles are start and end', () => {
    expect(graphFromSteps(['a', 'b'])!.nodes.map((n) => n.kind)).toEqual(['start', 'end']);
  });

  it('fills the sheet row by row', () => {
    const g = graphFromSteps(titles(6))!;
    expect(g.nodes.map((n) => ({ x: n.x, y: n.y }))).toEqual(allCells().slice(0, 6));
    expect(g.nodes[4]).toMatchObject({ x: 100, y: 240 });
    expect(g.edges).toHaveLength(5);
  });

  it('keeps only the first twelve of fifteen titles', () => {
    expect(MAX_STEPS).toBe(12);
    const g = graphFromSteps(titles(15))!;
    expect(g.nodes).toHaveLength(12);
    expect(g.edges).toHaveLength(11);
    expect(g.nodes.at(-1)).toMatchObject({ id: 's12', kind: 'end', label: 'Step number 12', x: 700, y: 400 });
    expect(g.nodes.map((n) => n.kind).filter((k) => k === 'start')).toHaveLength(1);
  });

  it('shortens labels that do not fit', () => {
    const g = graphFromSteps(['Configure Identity Provider Metadata', WIDE, '', 'ok'])!;
    expect(g.nodes[0]!.label.endsWith('…')).toBe(true);
    expect(g.nodes[2]!.label).toBe('Step');
    for (const n of g.nodes) expect(nodeLabelErrors(n.label)).toEqual([]);
  });

  it('is deterministic', () => {
    const t = titles(9);
    expect(graphFromSteps(t)).toEqual(graphFromSteps(t));
    expect(serialize(graphFromSteps(t)!)).toBe(serialize(graphFromSteps(t)!));
  });

  it('passes validate, checkApply and round-trips through serialize', () => {
    for (const n of [1, 2, 3, 7, 12, 15]) {
      const g = graphFromSteps(titles(n))!;
      expect(validate(g).ok).toBe(true);
      const source = serialize(g);
      expect(checkApply(source).ok).toBe(true);
      const parsed = parse(source);
      expect(parsed.ok && parsed.graph).toEqual(g);
      expect(serialize((parsed as { graph: FlowGraph }).graph)).toBe(source);
    }
  });

  it('does not mutate the titles', () => {
    const t = Object.freeze(titles(4));
    expect(() => graphFromSteps(t)).not.toThrow();
  });
});

describe('validateLogical and parseLogical', () => {
  it('accepts a valid logical graph and returns only id, kind, label', () => {
    const r = validateLogical(logical());
    expect(r).toEqual({ ok: true, graph: logical() });
    expect(Object.keys((r as { graph: LogicalGraph }).graph.nodes[0]!)).toEqual(['id', 'kind', 'label']);
  });

  it('accepts a graph with no edges and one with all twelve nodes', () => {
    expect(validateLogical({ nodes: [{ id: 'a', kind: 'step', label: 'A' }], edges: [] }).ok).toBe(true);
    const twelve = { nodes: Array.from({ length: 12 }, (_, i) => ({ id: `n${i}`, kind: 'step', label: `N${i}` })), edges: [] };
    expect(validateLogical(twelve).ok).toBe(true);
  });

  it('refuses coordinates on nodes', () => {
    const withXY = { ...logical(), nodes: logical().nodes.map((n, i) => ({ ...n, x: 100 + 200 * i, y: 80 })) };
    const r = validateLogical(withXY);
    expect(r.ok).toBe(false);
    expect(!r.ok && r.errors).toEqual(['nodes must not carry coordinates']);
    const onlyY = { ...logical(), nodes: logical().nodes.map((n) => ({ ...n, y: 80 })) };
    expect(validateLogical(onlyY).ok).toBe(false);
    const junk = { ...logical(), nodes: logical().nodes.map((n) => ({ ...n, x: 'left' })) };
    expect(validateLogical(junk).ok).toBe(false);
  });

  it('refuses unknown fields at the top, on nodes and on edges', () => {
    const top = validateLogical({ ...logical(), v: 1 });
    expect(!top.ok && top.errors).toEqual(['unknown field "v"']);
    const node = validateLogical({ ...logical(), nodes: logical().nodes.map((n) => ({ ...n, colour: 'red' })) });
    expect(node.ok).toBe(false);
    expect(!node.ok && node.errors[0]).toContain('unknown field "colour"');
    const edge = validateLogical({ ...logical(), edges: [{ from: 'a', to: 'b', weight: 2 }] });
    expect(edge.ok).toBe(false);
    expect(!edge.ok && edge.errors[0]).toContain('unknown field "weight"');
  });

  it('refuses a dangling edge', () => {
    const r = validateLogical({ ...logical(), edges: [{ from: 'a', to: 'zzz' }] });
    expect(r.ok).toBe(false);
    expect(!r.ok && r.errors).toEqual(['edge 1: unknown node "zzz"']);
  });

  it('refuses duplicate, self and over-long edges, and too many edges', () => {
    expect(validateLogical({ ...logical(), edges: [{ from: 'a', to: 'b' }, { from: 'a', to: 'b' }] }).ok).toBe(false);
    expect(validateLogical({ ...logical(), edges: [{ from: 'a', to: 'a' }] }).ok).toBe(false);
    expect(validateLogical({ ...logical(), edges: [{ from: 'a', to: 'b', label: 'x'.repeat(13) }] }).ok).toBe(false);
  });

  it('refuses thirteen nodes and no nodes', () => {
    const thirteen = { nodes: Array.from({ length: 13 }, (_, i) => ({ id: `n${i}`, kind: 'step', label: `N${i}` })), edges: [] };
    const r = validateLogical(thirteen);
    expect(r.ok).toBe(false);
    expect(!r.ok && r.errors).toEqual(['a diagram has 1-12 nodes']);
    expect(validateLogical({ nodes: [], edges: [] }).ok).toBe(false);
  });

  it('refuses bad ids, kinds, labels and duplicate ids', () => {
    const one = (patch: object) => validateLogical({ nodes: [{ id: 'a', kind: 'step', label: 'A', ...patch }], edges: [] });
    expect(one({ id: 'Bad Id' }).ok).toBe(false);
    expect(one({ kind: 'banana' }).ok).toBe(false);
    expect(one({ label: '' }).ok).toBe(false);
    expect(one({ label: 'x'.repeat(33) }).ok).toBe(false);
    expect(one({ label: 'a\nb' }).ok).toBe(false);
    const dup = validateLogical({ nodes: [{ id: 'a', kind: 'step', label: 'A' }, { id: 'a', kind: 'step', label: 'B' }], edges: [] });
    expect(dup.ok).toBe(false);
  });

  it('refuses values that are not a closed object with a nodes array, without throwing', () => {
    for (const value of [null, undefined, 5, 'text', [], true]) {
      expect(validateLogical(value).ok).toBe(false);
    }
    expect(validateLogical({ edges: [] }).ok).toBe(false);
    expect(validateLogical({ nodes: 'no', edges: [] }).ok).toBe(false);
    for (const nodes of [[null], [5], ['a'], [[]]]) expect(validateLogical({ nodes, edges: [] }).ok).toBe(false);
  });

  it('parseLogical accepts JSON text, with surrounding whitespace', () => {
    const text = `\n  ${JSON.stringify(logical())}\n\n`;
    expect(parseLogical(text)).toEqual({ ok: true, graph: logical() });
  });

  it('parseLogical refuses non-JSON and a fenced answer (the server strips fences, not this)', () => {
    expect(parseLogical('not json at all')).toEqual({ ok: false, errors: ['answer is not JSON'] });
    expect(parseLogical('')).toEqual({ ok: false, errors: ['answer is not JSON'] });
    const fenced = `\`\`\`json\n${JSON.stringify(logical())}\n\`\`\``;
    expect(parseLogical(fenced)).toEqual({ ok: false, errors: ['answer is not JSON'] });
    expect(parseLogical(`Here you go: ${JSON.stringify(logical())}`).ok).toBe(false);
  });

  it('parseLogical passes JSON that is not a valid logical graph on to validation', () => {
    expect(parseLogical('[]').ok).toBe(false);
    expect(parseLogical('null').ok).toBe(false);
    expect(parseLogical('{"nodes":[],"edges":[]}').ok).toBe(false);
    const withXY = JSON.stringify({ nodes: [{ id: 'a', kind: 'step', label: 'A', x: 100, y: 80 }], edges: [] });
    expect(parseLogical(withXY).ok).toBe(false);
  });
});

describe('placeLogical', () => {
  it('with no current graph, fills cells in reading order in array order', () => {
    const g = good(placeLogical(logical(), null));
    expect(g.nodes.map((n) => [n.id, n.x, n.y])).toEqual([['a', 100, 80], ['b', 300, 80], ['c', 500, 80]]);
    expect(g.edges).toEqual(logical().edges);
    expect(validate(g).ok).toBe(true);
    expect(parse(serialize(g)).ok).toBe(true);
  });

  it('wraps onto row two after four nodes', () => {
    const l: LogicalGraph = { nodes: Array.from({ length: 6 }, (_, i) => ({ id: `n${i}`, kind: 'step' as const, label: `N${i}` })), edges: [] };
    const g = good(placeLogical(l, null));
    expect(g.nodes.map((n) => ({ x: n.x, y: n.y }))).toEqual(allCells().slice(0, 6));
  });

  it('keeps the cell of every surviving id', () => {
    const current = sso();
    const l = toLogical(current);
    l.nodes.reverse();
    const g = good(placeLogical(l, current));
    for (const n of current.nodes) expect(g.nodes.find((m) => m.id === n.id)).toMatchObject({ x: n.x, y: n.y });
    expect(g.nodes.map((n) => n.id)).toEqual(['retry', 'home', 'ok', 'mail', 'join']);
  });

  it('puts new nodes in the first vacant cells in reading order, in array order', () => {
    const current = sso(); // occupies (100,80) (300,80) (500,80) (700,80) (500,240)
    const l = toLogical(current);
    l.nodes.splice(1, 0, { id: 'fresh_a', kind: 'step', label: 'Fresh A' });
    l.nodes.push({ id: 'fresh_b', kind: 'step', label: 'Fresh B' });
    const g = good(placeLogical(l, current));
    expect(g.nodes.find((n) => n.id === 'fresh_a')).toMatchObject({ x: 100, y: 240 });
    expect(g.nodes.find((n) => n.id === 'fresh_b')).toMatchObject({ x: 300, y: 240 });
    expect(validate(g).ok).toBe(true);
  });

  it('frees the cell of a removed node for the new ones', () => {
    const current = sso();
    const l: LogicalGraph = {
      nodes: [
        { id: 'join', kind: 'start', label: 'Configure IdP' },
        { id: 'extra', kind: 'step', label: 'Extra' },
      ],
      edges: [{ from: 'join', to: 'extra' }],
    };
    const g = good(placeLogical(l, current));
    expect(g.nodes.find((n) => n.id === 'join')).toMatchObject({ x: 100, y: 80 });
    expect(g.nodes.find((n) => n.id === 'extra')).toMatchObject({ x: 300, y: 80 });
  });

  it('takes label and kind from the logical graph for surviving ids', () => {
    const current = sso();
    const l = toLogical(current);
    l.nodes[1] = { id: 'mail', kind: 'decision', label: 'Renamed' };
    const g = good(placeLogical(l, current));
    expect(g.nodes[1]).toEqual({ id: 'mail', kind: 'decision', label: 'Renamed', x: 300, y: 80 });
  });

  it('shortens labels that overflow two lines and still validates', () => {
    const l: LogicalGraph = { nodes: [{ id: 'a', kind: 'step', label: WIDE }, { id: 'b', kind: 'step', label: 'ok' }], edges: [{ from: 'a', to: 'b' }] };
    const g = good(placeLogical(l, null));
    expect(g.nodes[0]!.label).not.toBe(WIDE);
    expect(g.nodes[0]!.label.endsWith('…')).toBe(true);
    expect(labelFits(g.nodes[0]!.label)).toBe(true);
    expect(g.nodes[1]!.label).toBe('ok');
    expect(validate(g).ok).toBe(true);
    expect(checkApply(serialize(g)).ok).toBe(true);
  });

  it('round-trips an unchanged graph exactly', () => {
    const current = sso();
    expect(good(placeLogical(toLogical(current), current))).toEqual(current);
    expect(good(placeLogical(toLogical(current), null)).nodes.map((n) => n.id)).toEqual(current.nodes.map((n) => n.id));
  });

  it('refuses more than twelve nodes and a graph that fails the contract', () => {
    const many: LogicalGraph = { nodes: Array.from({ length: 13 }, (_, i) => ({ id: `n${i}`, kind: 'step' as const, label: `N${i}` })), edges: [] };
    expect(bad(placeLogical(many, null)).reason).toBe('full');
    const dangling: LogicalGraph = { nodes: [{ id: 'a', kind: 'step', label: 'A' }], edges: [{ from: 'a', to: 'zzz' }] };
    const r = placeLogical(dangling, null);
    expect(r.ok).toBe(false);
    expect(bad(r).message).toContain('unknown node');
  });

  it('does not mutate the logical graph or the current graph, and does not alias edges', () => {
    const current = sso();
    const l = toLogical(current);
    l.nodes.push({ id: 'z', kind: 'step', label: WIDE });
    const beforeCurrent = snapshot(current);
    const beforeLogical = JSON.stringify(l);
    const g = good(placeLogical(l, current));
    expect(snapshot(current)).toBe(beforeCurrent);
    expect(JSON.stringify(l)).toBe(beforeLogical);
    expect(g.edges[0]).not.toBe(l.edges[0]);
  });
});

describe('toLogical', () => {
  it('drops coordinates and keeps ids, kinds, labels and edge labels', () => {
    const l = toLogical(sso());
    expect(l.nodes).toHaveLength(5);
    for (const n of l.nodes) expect(Object.keys(n).sort()).toEqual(['id', 'kind', 'label']);
    expect(l.nodes[2]).toEqual({ id: 'ok', kind: 'decision', label: 'Pilot passed?' });
    expect(l.edges).toEqual(sso().edges);
    expect(JSON.stringify(l)).not.toMatch(/"[xy]"/);
  });

  it('copies edges so the logical graph never aliases the original', () => {
    const g = sso();
    const l = toLogical(g);
    expect(l.edges[0]).not.toBe(g.edges[0]);
    l.edges[0]!.label = 'changed';
    expect(g.edges[0]!.label).toBeUndefined();
  });

  it('is accepted by validateLogical', () => {
    expect(validateLogical(toLogical(sso())).ok).toBe(true);
    expect(validateLogical(JSON.parse(JSON.stringify(toLogical(full())))).ok).toBe(true);
  });
});

describe('diffGraphs', () => {
  const empty: GraphDiff = {
    addedNodes: [], removedNodes: [], changedNodes: [], addedEdges: [], removedEdges: [], changedEdges: [],
  };

  it('finds nothing between identical graphs', () => {
    expect(diffGraphs(sso(), sso())).toEqual(empty);
  });

  it('does not count a move as a change', () => {
    const moved = good(moveNode(sso(), 'retry', 700, 400));
    expect(diffGraphs(sso(), moved)).toEqual(empty);
  });

  it('finds added, removed and renamed nodes', () => {
    const before = sso();
    let after = good(renameNode(before, 'mail', 'Map the claims'));
    after = good(deleteNode(after, 'home'));
    after = good(addNode(after, { id: 'audit', label: 'Audit log' }));
    const d = diffGraphs(before, after);
    expect(d.addedNodes).toEqual(['audit']);
    expect(d.removedNodes).toEqual(['home']);
    expect(d.changedNodes).toEqual(['mail']);
  });

  it('counts a kind change as a changed node', () => {
    expect(diffGraphs(sso(), good(setKind(sso(), 'mail', 'end'))).changedNodes).toEqual(['mail']);
  });

  it('finds added, removed and relabelled edges by directed pair', () => {
    const before = sso();
    let after = good(connect(before, 'join', 'home'));
    after = good(deleteEdge(after, 'retry>mail'));
    after = good(labelEdge(after, 'ok>home', 'Passed'));
    after = good(labelEdge(after, 'join>mail', 'Start'));
    after = good(labelEdge(after, 'ok>retry', undefined));
    const d = diffGraphs(before, after);
    expect(d.addedEdges).toEqual(['join>home']);
    expect(d.removedEdges).toEqual(['retry>mail']);
    expect(d.changedEdges).toEqual(['join>mail', 'ok>home', 'ok>retry']);
    expect(d.addedNodes).toEqual([]);
  });

  it('treats a reversed link as one removed and one added', () => {
    const before = sso();
    let after = good(deleteEdge(before, 'join>mail'));
    after = good(connect(after, 'mail', 'join'));
    const d = diffGraphs(before, after);
    expect(d.removedEdges).toEqual(['join>mail']);
    expect(d.addedEdges).toEqual(['mail>join']);
    expect(d.changedEdges).toEqual([]);
  });

  it('with no before graph (generate), everything is added', () => {
    const g = sso();
    const d = diffGraphs(null, g);
    expect(d.addedNodes).toEqual(['join', 'mail', 'ok', 'home', 'retry']);
    expect(d.addedEdges).toEqual(['join>mail', 'mail>ok', 'ok>home', 'ok>retry', 'retry>mail']);
    expect(d.removedNodes).toEqual([]);
    expect(d.removedEdges).toEqual([]);
    expect(d.changedNodes).toEqual([]);
    expect(d.changedEdges).toEqual([]);
  });

  it('follows the AI path: toLogical -> placeLogical -> diff', () => {
    const before = sso();
    const l = toLogical(before);
    l.nodes.push({ id: 'pilot_fail', kind: 'step', label: 'Fix attributes' });
    l.edges.push({ from: 'ok', to: 'pilot_fail', label: 'Fail' });
    const after = good(placeLogical(l, before));
    const d = diffGraphs(before, after);
    expect(d.addedNodes).toEqual(['pilot_fail']);
    expect(d.addedEdges).toEqual(['ok>pilot_fail']);
    expect(describeDiff(d)).toBe('1 step added, 1 link added');
  });

  it('does not mutate its inputs', () => {
    const a = sso();
    const b = good(deleteNode(sso(), 'ok'));
    const sa = snapshot(a);
    const sb = snapshot(b);
    diffGraphs(a, b);
    diffGraphs(null, b);
    expect(snapshot(a)).toBe(sa);
    expect(snapshot(b)).toBe(sb);
  });
});

describe('describeDiff', () => {
  const none: GraphDiff = { addedNodes: [], removedNodes: [], changedNodes: [], addedEdges: [], removedEdges: [], changedEdges: [] };
  const ids = (n: number) => Array.from({ length: n }, (_, i) => `k${i}`);

  it('says "No changes" for an empty diff', () => {
    expect(describeDiff(none)).toBe('No changes');
  });

  it('uses the singular for one and the plural otherwise', () => {
    expect(describeDiff({ ...none, addedNodes: ids(1) })).toBe('1 step added');
    expect(describeDiff({ ...none, addedNodes: ids(2) })).toBe('2 steps added');
    expect(describeDiff({ ...none, removedNodes: ids(1) })).toBe('1 step removed');
    expect(describeDiff({ ...none, removedNodes: ids(3) })).toBe('3 steps removed');
    expect(describeDiff({ ...none, changedNodes: ids(1) })).toBe('1 step renamed');
    expect(describeDiff({ ...none, changedNodes: ids(4) })).toBe('4 steps renamed');
    expect(describeDiff({ ...none, addedEdges: ids(1) })).toBe('1 link added');
    expect(describeDiff({ ...none, addedEdges: ids(5) })).toBe('5 links added');
    expect(describeDiff({ ...none, removedEdges: ids(1) })).toBe('1 link removed');
    expect(describeDiff({ ...none, removedEdges: ids(2) })).toBe('2 links removed');
    expect(describeDiff({ ...none, changedEdges: ids(1) })).toBe('1 link relabelled');
    expect(describeDiff({ ...none, changedEdges: ids(2) })).toBe('2 links relabelled');
  });

  it('joins every non-empty part in a fixed order and omits the empty ones', () => {
    expect(
      describeDiff({
        addedNodes: ids(2),
        removedNodes: ids(1),
        changedNodes: ids(1),
        addedEdges: ids(3),
        removedEdges: ids(1),
        changedEdges: ids(2),
      }),
    ).toBe('2 steps added, 1 step removed, 1 step renamed, 3 links added, 1 link removed, 2 links relabelled');
    expect(describeDiff({ ...none, addedNodes: ids(1), removedEdges: ids(2) })).toBe('1 step added, 2 links removed');
  });

  it('is never empty', () => {
    expect(describeDiff(diffGraphs(sso(), sso())).length).toBeGreaterThan(0);
  });
});
