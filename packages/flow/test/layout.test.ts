import { describe, expect, it } from 'vitest';
import { centreOf, validate } from '../src/model';
import type { FlowEdge, FlowGraph, FlowNode } from '../src/model';
import { place } from '../src/layout';
import { measure, wrap } from '../src/text';
import { NODE_H, NODE_LABEL_SIZE, NODE_LABEL_WEIGHT, NODE_LABEL_WIDTH, NODE_W } from '../src/types';
import type { Layout, PlacedEdge, PlacedNode, Run } from '../src/types';

const node = (id: string, col: number, row: number, label = id, kind: FlowNode['kind'] = 'step'): FlowNode => ({
  id,
  kind,
  label,
  ...centreOf(col, row),
});
const graph = (nodes: FlowNode[], edges: FlowEdge[] = []): FlowGraph => ({ v: 1, nodes, edges });

/** The example block of plans/astra/phase75-plan.md (File contract). */
const SSO: FlowGraph = {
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
};

const edgeOf = (layout: Layout, key: string): PlacedEdge => {
  const found = layout.edges.find((edge) => edge.key === key);
  if (!found) throw new Error(`no edge ${key}`);
  return found;
};

const runCount = (edge: PlacedEdge): number => edge.runs.length;
const horizontal = (run: Run): boolean => run.y1 === run.y2;
const vertical = (run: Run): boolean => run.x1 === run.x2;

/** True when the segment overlaps the box (open interior unless `closed`, then touching counts). */
function hits(run: Run, n: PlacedNode, closed: boolean): boolean {
  const left = n.x - NODE_W / 2;
  const right = n.x + NODE_W / 2;
  const top = n.y - NODE_H / 2;
  const bottom = n.y + NODE_H / 2;
  const lessThan = closed ? (a: number, b: number) => a <= b : (a: number, b: number) => a < b;
  const x0 = Math.min(run.x1, run.x2);
  const x1 = Math.max(run.x1, run.x2);
  const y0 = Math.min(run.y1, run.y2);
  const y1 = Math.max(run.y1, run.y2);
  return lessThan(left, x1) && lessThan(x0, right) && lessThan(top, y1) && lessThan(y0, bottom);
}

/** Every run against every box: other nodes' boxes may not even be touched, own boxes not entered. */
function expectNoBoxCrossing(layout: Layout): void {
  for (const edge of layout.edges) {
    for (const run of edge.runs) {
      for (const n of layout.nodes) {
        const own = n.id === edge.from || n.id === edge.to;
        expect(hits(run, n, !own), `${edge.key} run ${JSON.stringify(run)} vs ${n.id}`).toBe(false);
      }
    }
  }
}

function expectWellFormed(layout: Layout): void {
  const { viewBox } = layout;
  const byId = new Map(layout.nodes.map((n) => [n.id, n]));
  for (const edge of layout.edges) {
    expect(edge.points.length).toBeGreaterThanOrEqual(2);
    expect(edge.runs.length).toBe(edge.points.length - 1);
    edge.runs.forEach((run, i) => {
      expect(horizontal(run) !== vertical(run), `${edge.key} run ${i} is axis-aligned and not empty`).toBe(true);
      expect(run).toEqual({ x1: edge.points[i]!.x, y1: edge.points[i]!.y, x2: edge.points[i + 1]!.x, y2: edge.points[i + 1]!.y });
      if (i > 0) {
        const prev = edge.runs[i - 1]!;
        expect([run.x1, run.y1]).toEqual([prev.x2, prev.y2]);
        expect(horizontal(prev) !== horizontal(run), `${edge.key} turns at every vertex`).toBe(true);
      }
    });
    for (const p of edge.points) {
      expect(p.x).toBeGreaterThanOrEqual(viewBox.x);
      expect(p.x).toBeLessThanOrEqual(viewBox.x + viewBox.width);
      expect(p.y).toBeGreaterThanOrEqual(viewBox.y);
      expect(p.y).toBeLessThanOrEqual(viewBox.y + viewBox.height);
      expect(Number.isInteger(p.x * 2) && Number.isInteger(p.y * 2)).toBe(true);
    }
    // First run leaves the source box, last run enters the target box, perpendicular to the side.
    const first = edge.runs[0]!;
    const last = edge.runs.at(-1)!;
    const source = byId.get(edge.from)!;
    const target = byId.get(edge.to)!;
    const side = (n: PlacedNode, x: number, y: number): 'lr' | 'tb' | null => {
      const dx = Math.abs(x - n.x);
      const dy = Math.abs(y - n.y);
      if (dx === NODE_W / 2 && dy <= NODE_H / 2) return 'lr';
      if (dy === NODE_H / 2 && dx <= NODE_W / 2) return 'tb';
      return null;
    };
    const s = side(source, first.x1, first.y1);
    const t = side(target, last.x2, last.y2);
    expect(s, `${edge.key} starts on the source boundary`).not.toBeNull();
    expect(t, `${edge.key} ends on the target boundary`).not.toBeNull();
    expect(s === 'lr' ? horizontal(first) : vertical(first)).toBe(true);
    expect(t === 'lr' ? horizontal(last) : vertical(last)).toBe(true);
  }
  expectNoBoxCrossing(layout);
}

describe('place: SSO example', () => {
  it('is deterministic: the same graph placed twice is deep-equal', () => {
    expect(place(SSO)).toEqual(place(SSO));
    expect(place(structuredClone(SSO))).toEqual(place(SSO));
  });

  it('keeps node and edge order and places every node in its cell', () => {
    const layout = place(SSO);
    expect(layout.nodes.map((n) => n.id)).toEqual(['join', 'mail', 'ok', 'home', 'retry']);
    expect(layout.edges.map((e) => e.key)).toEqual(['join>mail', 'mail>ok', 'ok>home', 'ok>retry', 'retry>mail']);
    expect(layout.edges.map((e) => e.index)).toEqual([0, 1, 2, 3, 4]);
    expect(layout.nodes[4]).toMatchObject({ id: 'retry', kind: 'step', label: 'Review claims', x: 500, y: 240, col: 2, row: 1 });
    expect(layout.viewBox).toEqual({ x: 0, y: 0, width: 800, height: 320 });
  });

  it('is well formed (axis-aligned, contiguous, inside the viewBox, no box crossings)', () => {
    expectWellFormed(place(SSO));
  });

  it('draws horizontal and vertical direct links box edge to box edge', () => {
    const layout = place(SSO);
    const h = edgeOf(layout, 'join>mail');
    expect(h.route).toBe('direct');
    expect(h.points).toEqual([{ x: 176, y: 80 }, { x: 224, y: 80 }]);
    expect(h.runs).toEqual([{ x1: 176, y1: 80, x2: 224, y2: 80 }]);
    expect(h.labelAt).toBeUndefined();
    expect(h.labelWidth).toBeUndefined();
    const v = edgeOf(layout, 'ok>retry');
    expect(v.route).toBe('direct');
    expect(v.points).toEqual([{ x: 500, y: 114 }, { x: 500, y: 206 }]);
    expect(v.label).toBe('No');
    expect(v.labelAt).toEqual({ x: 500, y: 160 });
  });

  it('routes the return link retry -> mail with 3 runs through the gutter between the rows', () => {
    const retry = edgeOf(place(SSO), 'retry>mail');
    expect(retry.route).toBe('routed');
    expect(retry.points).toEqual([{ x: 500, y: 206 }, { x: 500, y: 160 }, { x: 300, y: 160 }, { x: 300, y: 114 }]);
    expect(runCount(retry)).toBe(3);
  });

  it('sizes the label pill from measured text and centres it on the run', () => {
    const yes = edgeOf(place(SSO), 'ok>home');
    expect(yes.labelWidth).toBe(Math.ceil(measure('Yes', 12, 400) + 12));
    expect(Number.isInteger(yes.labelWidth)).toBe(true);
    expect(yes.labelAt).toEqual({ x: 600, y: 80 });
  });
});

describe('place: direct links', () => {
  it('runs right-to-left and bottom-to-top links from the near side', () => {
    const layout = place(graph([node('a', 1, 0), node('b', 0, 0), node('c', 1, 1)], [{ from: 'a', to: 'b' }, { from: 'c', to: 'a' }]));
    expect(edgeOf(layout, 'a>b').points).toEqual([{ x: 224, y: 80 }, { x: 176, y: 80 }]);
    expect(edgeOf(layout, 'c>a').points).toEqual([{ x: 300, y: 206 }, { x: 300, y: 114 }]);
  });

  it('offsets a two-way horizontal pair by 8 px: earlier edge up, later down', () => {
    const layout = place(graph([node('a', 0, 0), node('b', 1, 0)], [{ from: 'a', to: 'b' }, { from: 'b', to: 'a' }]));
    expect(edgeOf(layout, 'a>b').points).toEqual([{ x: 176, y: 72 }, { x: 224, y: 72 }]);
    expect(edgeOf(layout, 'b>a').points).toEqual([{ x: 224, y: 88 }, { x: 176, y: 88 }]);
    expectWellFormed(layout);
  });

  it('offsets a two-way vertical pair by 8 px: earlier edge left, later right', () => {
    const layout = place(graph([node('a', 0, 0), node('b', 0, 1)], [{ from: 'b', to: 'a' }, { from: 'a', to: 'b' }]));
    expect(edgeOf(layout, 'b>a').points).toEqual([{ x: 92, y: 206 }, { x: 92, y: 114 }]);
    expect(edgeOf(layout, 'a>b').points).toEqual([{ x: 108, y: 114 }, { x: 108, y: 206 }]);
    expectWellFormed(layout);
  });

  it('does not offset a one-way link whose reverse is routed elsewhere', () => {
    const layout = place(graph([node('a', 0, 0), node('b', 1, 0)], [{ from: 'a', to: 'b' }]));
    expect(edgeOf(layout, 'a>b').points[0]!.y).toBe(80);
  });
});

describe('place: routed links', () => {
  it('same-row skip leaves the top and uses the outer gutter inset 14 px on the first visible row', () => {
    const layout = place(graph([node('a', 0, 0), node('b', 1, 0), node('c', 2, 0)], [{ from: 'a', to: 'c' }]));
    const edge = edgeOf(layout, 'a>c');
    expect(edge.route).toBe('routed');
    expect(edge.points).toEqual([{ x: 100, y: 46 }, { x: 100, y: 14 }, { x: 500, y: 14 }, { x: 500, y: 46 }]);
    expect(runCount(edge)).toBe(3);
    expect(edge.labelAt).toBeUndefined();
    expectWellFormed(layout);
  });

  it('same-row skip picks the emptier gutter (tie goes above), and later edges take later lanes', () => {
    const nodes = [node('a', 0, 0), node('b', 1, 0), node('c', 2, 0), node('d', 3, 0)];
    const layout = place(graph(nodes, [{ from: 'a', to: 'c' }, { from: 'b', to: 'd' }, { from: 'a', to: 'd' }]));
    const ys = (key: string) => edgeOf(layout, key).points[1]!.y;
    expect(ys('a>c')).toBe(14); // above, outer lane 0
    expect(ys('b>d')).toBe(146); // below is emptier: bottom outer gutter, inset 14 from y 160
    expect(ys('a>d')).toBe(22); // tie, above again, outer lane 1 steps inward by 8
    expect(edgeOf(layout, 'b>d').points[0]!.y).toBe(114); // left the bottom of the source
    expect(edgeOf(layout, 'b>d').points.at(-1)!.y).toBe(114);
    expectWellFormed(layout);
  });

  it('interior gutters alternate lanes around the centre: 0, -8, +8', () => {
    // Rows 0 and 1 are visible, so row 1 skip edges share the interior gutter y 160 above them.
    const nodes = [node('top', 0, 0), node('a', 0, 1), node('b', 1, 1), node('c', 2, 1), node('d', 3, 1)];
    const layout = place(graph(nodes, [{ from: 'a', to: 'c' }, { from: 'b', to: 'd' }, { from: 'd', to: 'b' }]));
    const ys = (key: string) => edgeOf(layout, key).points[1]!.y;
    // a>c: above 0 vs below 0 -> above (gutter 1, y 160, lane 0). b>d: above 1 vs below 0 -> below
    // (bottom outer gutter of the two visible rows, y 320 - 14). d>b: above 1 vs below 1 -> above,
    // lane 1 (-8).
    expect(ys('a>c')).toBe(160);
    expect(ys('b>d')).toBe(306);
    expect(ys('d>b')).toBe(152);
    expectWellFormed(layout);
  });

  it('same-column skip runs down the gutter right of the column, then left once that is busier', () => {
    const layout = place(
      graph([node('a', 0, 0), node('b', 0, 2)], [{ from: 'a', to: 'b' }, { from: 'b', to: 'a' }]),
    );
    expect(edgeOf(layout, 'a>b').points).toEqual([{ x: 176, y: 80 }, { x: 200, y: 80 }, { x: 200, y: 400 }, { x: 176, y: 400 }]);
    expect(edgeOf(layout, 'b>a').points).toEqual([{ x: 24, y: 400 }, { x: 14, y: 400 }, { x: 14, y: 80 }, { x: 24, y: 80 }]);
    expect(runCount(edgeOf(layout, 'a>b'))).toBe(3);
    expectWellFormed(layout);
  });

  it('same-column skip in the last column uses the outer right gutter inset 14 px', () => {
    const layout = place(graph([node('a', 3, 0), node('b', 3, 2)], [{ from: 'a', to: 'b' }]));
    expect(edgeOf(layout, 'a>b').points).toEqual([{ x: 776, y: 80 }, { x: 786, y: 80 }, { x: 786, y: 400 }, { x: 776, y: 400 }]);
    expectWellFormed(layout);
  });

  it('one row apart in another column: 3 runs through the gutter between the rows', () => {
    const layout = place(graph([node('a', 0, 0), node('b', 2, 1)], [{ from: 'a', to: 'b' }]));
    const edge = edgeOf(layout, 'a>b');
    expect(edge.points).toEqual([{ x: 100, y: 114 }, { x: 100, y: 160 }, { x: 500, y: 160 }, { x: 500, y: 206 }]);
    expect(edge.route).toBe('routed');
    expectWellFormed(layout);
  });

  it('two rows apart in another column: 5 runs via the vertical gutter facing the source', () => {
    const layout = place(graph([node('a', 0, 0), node('d', 3, 2)], [{ from: 'a', to: 'd' }]));
    const edge = edgeOf(layout, 'a>d');
    expect(runCount(edge)).toBe(5);
    expect(edge.points).toEqual([
      { x: 100, y: 114 },
      { x: 100, y: 160 },
      { x: 600, y: 160 },
      { x: 600, y: 320 },
      { x: 700, y: 320 },
      { x: 700, y: 366 },
    ]);
    expectWellFormed(layout);
  });

  it('two rows apart going up and to the left mirrors it, on the target column right side', () => {
    const layout = place(graph([node('a', 3, 2), node('d', 0, 0)], [{ from: 'a', to: 'd' }]));
    const edge = edgeOf(layout, 'a>d');
    expect(runCount(edge)).toBe(5);
    expect(edge.points).toEqual([
      { x: 700, y: 366 },
      { x: 700, y: 320 },
      { x: 200, y: 320 },
      { x: 200, y: 160 },
      { x: 100, y: 160 },
      { x: 100, y: 114 },
    ]);
    expectWellFormed(layout);
  });

  it('puts the label pill on the longest run, earliest on a tie', () => {
    const layout = place(graph([node('a', 0, 0), node('b', 2, 1)], [{ from: 'a', to: 'b', label: 'Retry' }]));
    const edge = edgeOf(layout, 'a>b');
    expect(edge.labelAt).toEqual({ x: 300, y: 160 });
    expect(edge.labelWidth).toBe(Math.ceil(measure('Retry', 12, 400) + 12));
    // Runs 46 down, 200 across, 46 down: the middle one is longest.
    const mid = place(graph([node('a', 0, 0), node('b', 1, 1)], [{ from: 'a', to: 'b', label: 'X' }]));
    expect(edgeOf(mid, 'a>b').labelAt).toEqual({ x: 200, y: 160 });
    // A direct link has one run: its midpoint.
    const direct = place(graph([node('a', 0, 0), node('b', 1, 0)], [{ from: 'a', to: 'b', label: 'X' }]));
    expect(edgeOf(direct, 'a>b').labelAt).toEqual({ x: 200, y: 80 });
  });
});

describe('place: viewBox trimming', () => {
  it('trims empty rows above and below', () => {
    const layout = place(graph([node('a', 0, 1), node('b', 3, 1)], [{ from: 'a', to: 'b' }]));
    expect(layout.viewBox).toEqual({ x: 0, y: 160, width: 800, height: 160 });
    expectWellFormed(layout);
  });

  it('keeps rows 0 and 2 plus the gap between them', () => {
    const layout = place(graph([node('a', 0, 0), node('b', 3, 2)]));
    expect(layout.viewBox).toEqual({ x: 0, y: 0, width: 800, height: 480 });
  });

  it('trims only the top, or only the bottom', () => {
    expect(place(graph([node('a', 0, 1), node('b', 1, 2)])).viewBox).toEqual({ x: 0, y: 160, width: 800, height: 320 });
    expect(place(graph([node('a', 0, 0), node('b', 1, 1)])).viewBox).toEqual({ x: 0, y: 0, width: 800, height: 320 });
  });

  it('never trims columns', () => {
    expect(place(graph([node('a', 1, 0)])).viewBox).toMatchObject({ x: 0, width: 800 });
  });

  it('insets the outer gutters of a trimmed sheet: skip edges stay inside the viewBox', () => {
    const layout = place(graph([node('a', 0, 1), node('b', 2, 1), node('c', 3, 1)], [{ from: 'a', to: 'b' }, { from: 'a', to: 'c' }, { from: 'c', to: 'a' }]));
    expect(layout.viewBox).toEqual({ x: 0, y: 160, width: 800, height: 160 });
    // First visible row: above is outer top (160 + 14), below is outer bottom (320 - 14).
    expect(edgeOf(layout, 'a>b').points[1]!.y).toBe(174);
    expect(edgeOf(layout, 'a>c').points[1]!.y).toBe(306);
    expect(edgeOf(layout, 'c>a').points[1]!.y).toBe(182); // tie above, outer lane 1
    expectWellFormed(layout);
  });
});

describe('place: labels', () => {
  it('fills lines and fits from wrap() with the node label box', () => {
    const labels = ['Start', 'Map claims', 'Review claims for the pilot', 'Supercalifragilisticexpialidocious-and-more'];
    const layout = place(graph(labels.map((label, i) => node(`n${i}`, i, 0, label))));
    layout.nodes.forEach((n, i) => {
      const expected = wrap(labels[i]!, NODE_LABEL_WIDTH, NODE_LABEL_SIZE, NODE_LABEL_WEIGHT, 2);
      expect(n.lines).toEqual(expected.lines);
      expect(n.fits).toBe(expected.fits);
      expect(n.lines.length).toBeGreaterThanOrEqual(1);
      expect(n.lines.length).toBeLessThanOrEqual(2);
    });
    expect(layout.nodes[0]).toMatchObject({ lines: ['Start'], fits: true });
    expect(layout.nodes[2]!.lines).toHaveLength(2);
  });

  it('marks a label that overflows two lines as not fitting', () => {
    const layout = place(graph([node('a', 0, 0, 'Wwwwwwwwwwwwwwwwwwwwwwwwwwwwwwww')]));
    expect(layout.nodes[0]!.fits).toBe(false);
    expect(layout.nodes[0]!.lines).toHaveLength(2);
  });
});

describe('place: odd shapes', () => {
  it('accepts cycles and isolated nodes', () => {
    const layout = place(
      graph(
        [node('a', 0, 0), node('b', 1, 0), node('c', 1, 1), node('lonely', 3, 2)],
        [{ from: 'a', to: 'b' }, { from: 'b', to: 'c' }, { from: 'c', to: 'a' }],
      ),
    );
    expect(layout.nodes).toHaveLength(4);
    expect(layout.edges).toHaveLength(3);
    expect(layout.viewBox).toEqual({ x: 0, y: 0, width: 800, height: 480 });
    expectWellFormed(layout);
  });

  it('accepts a graph with no edges', () => {
    const layout = place(graph([node('a', 2, 1)]));
    expect(layout.edges).toEqual([]);
    expect(layout.viewBox).toEqual({ x: 0, y: 160, width: 800, height: 160 });
  });

  it('places a full 12 node, 18 edge graph without throwing, well formed and deterministic', () => {
    const nodes: FlowNode[] = [];
    for (let row = 0; row < 3; row++) for (let col = 0; col < 4; col++) nodes.push(node(`n${row * 4 + col}`, col, row));
    const id = (i: number) => `n${i}`;
    const edges: FlowEdge[] = [];
    for (let i = 0; i < 11; i++) edges.push({ from: id(i), to: id(i + 1) });
    // Seven more: returns, long same-row and same-column skips, diagonals of one and two rows.
    const extra: [number, number][] = [[11, 0], [3, 8], [8, 3], [0, 2], [4, 7], [1, 10], [10, 5]];
    for (const [from, to] of extra) edges.push({ from: id(from), to: id(to), label: 'Go' });
    const full = graph(nodes, edges);
    expect(edges).toHaveLength(18);
    expect(validate(full).ok).toBe(true);
    const layout = place(full);
    expect(layout.nodes).toHaveLength(12);
    expect(layout.edges).toHaveLength(18);
    expect(layout.edges.every((e) => e.labelAt === undefined || e.labelWidth !== undefined)).toBe(true);
    expectWellFormed(layout);
    expect(place(full)).toEqual(layout);
  });

  it('keeps every route clear of every box across all node pairs on the sheet', () => {
    const nodes: FlowNode[] = [];
    for (let row = 0; row < 3; row++) for (let col = 0; col < 4; col++) nodes.push(node(`n${row * 4 + col}`, col, row));
    // Every ordered pair, in chunks of at most 18 edges so each layout is a legal diagram.
    const pairs: FlowEdge[] = [];
    for (const a of nodes) for (const b of nodes) if (a.id !== b.id) pairs.push({ from: a.id, to: b.id });
    for (let start = 0; start < pairs.length; start += 18) {
      expectWellFormed(place(graph(nodes, pairs.slice(start, start + 18))));
    }
  });

  it('does not depend on caller object key order', () => {
    const shuffled: FlowGraph = {
      edges: SSO.edges.map((e) => ({ ...e })),
      nodes: SSO.nodes.map((n) => ({ y: n.y, x: n.x, label: n.label, kind: n.kind, id: n.id })),
      v: 1,
    };
    expect(place(shuffled)).toEqual(place(SSO));
  });
});
