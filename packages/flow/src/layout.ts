/**
 * `place`: nodes already sit on grid cells, so layout is a lookup; the work is routing links. Neighbours get one straight run; everything else runs
 * through the gutters between cells (never through a box), one lane per link per gutter, handed
 * out in edge order so the result is deterministic.
 */
import { CELL_H, CELL_W, COLUMNS, cellOf, edgeKey } from './model';
import type { FlowGraph } from './model';
import { measure, wrap } from './text';
import {
  EDGE_LABEL_PAD_X,
  EDGE_LABEL_SIZE,
  EDGE_LABEL_WEIGHT,
  NODE_H,
  NODE_LABEL_SIZE,
  NODE_LABEL_WEIGHT,
  NODE_LABEL_WIDTH,
  NODE_W,
} from './types';
import type { Layout, PlacedEdge, PlacedNode, Point, Run } from './types';

const HALF_W = NODE_W / 2;
const HALF_H = NODE_H / 2;
/** Outer gutters sit this far inside the sheet edge so lines stay inside the viewBox. */
const INSET = 14;
/** Perpendicular offset of each arrow of a two-way direct pair. */
const PAIR_OFFSET = 8;

/**
 * Lane offsets by gutter kind. Interior lanes alternate around the gutter centre; outer lanes
 * step inward. Past the last lane, routes share it (the lists stop before a line would touch a
 * box: interior vertical gutters have 24 px to a box side, the left/right outer ones only 24 px
 * from the sheet edge to a box side).
 */
const INTERIOR_H = [0, -8, 8, -16, 16, -24, 24];
const INTERIOR_V = [0, -8, 8, -16, 16];
const OUTER_H = [0, 8, 16, 24];
const OUTER_V = [0, 8];

type Side = -1 | 1;

const pick = (list: number[], lane: number): number => list[Math.min(lane, list.length - 1)]!;
const half = (value: number): number => Math.round(value * 2) / 2;
const length = (run: Run): number => Math.abs(run.x2 - run.x1) + Math.abs(run.y2 - run.y1);

/** Consecutive duplicate points dropped, then runs are the point pairs. */
function runsOf(points: Point[]): { points: Point[]; runs: Run[] } {
  const kept: Point[] = [];
  for (const point of points) {
    const last = kept.at(-1);
    if (!last || last.x !== point.x || last.y !== point.y) kept.push(point);
  }
  const runs: Run[] = [];
  for (let i = 1; i < kept.length; i++) {
    const a = kept[i - 1]!;
    const b = kept[i]!;
    runs.push({ x1: a.x, y1: a.y, x2: b.x, y2: b.y });
  }
  return { points: kept, runs };
}

export function place(graph: FlowGraph): Layout {
  const nodes: PlacedNode[] = graph.nodes.map((node) => {
    const cell = cellOf(node.x, node.y);
    if (!cell) throw new Error(`place: node "${node.id}" is not on a grid cell`);
    const { lines, fits } = wrap(node.label, NODE_LABEL_WIDTH, NODE_LABEL_SIZE, NODE_LABEL_WEIGHT, 2);
    return { id: node.id, kind: node.kind, label: node.label, x: node.x, y: node.y, col: cell.col, row: cell.row, lines, fits };
  });
  const byId = new Map(nodes.map((node) => [node.id, node]));

  const rows = nodes.map((node) => node.row);
  const minRow = Math.min(...rows);
  const maxRow = Math.max(...rows);
  const viewBox = { x: 0, y: CELL_H * minRow, width: CELL_W * COLUMNS, height: CELL_H * (maxRow - minRow + 1) };

  // Lanes used so far per gutter, keyed `h<g>` (between rows g-1 and g) or `v<g>` (left of column g).
  const used = new Map<string, number>();
  const usedIn = (key: string): number => used.get(key) ?? 0;
  const take = (key: string): number => {
    const lane = usedIn(key);
    used.set(key, lane + 1);
    return lane;
  };

  /** y of horizontal gutter `g`, taking the next lane in it. */
  const hLine = (g: number): number => {
    const lane = take(`h${g}`);
    if (g === minRow) return CELL_H * g + INSET + pick(OUTER_H, lane);
    if (g === maxRow + 1) return CELL_H * g - INSET - pick(OUTER_H, lane);
    return CELL_H * g + pick(INTERIOR_H, lane);
  };
  /** x of vertical gutter `g`, taking the next lane in it. */
  const vLine = (g: number): number => {
    const lane = take(`v${g}`);
    if (g === 0) return INSET + pick(OUTER_V, lane);
    if (g === COLUMNS) return CELL_W * COLUMNS - INSET - pick(OUTER_V, lane);
    return CELL_W * g + pick(INTERIOR_V, lane);
  };

  const indexOf = new Map(graph.edges.map((edge, index) => [edgeKey(edge), index]));

  const edges: PlacedEdge[] = graph.edges.map((edge, index) => {
    const a = byId.get(edge.from);
    const b = byId.get(edge.to);
    if (!a || !b) throw new Error(`place: edge ${index + 1} has an unknown node`);
    const dc = b.col - a.col;
    const dr = b.row - a.row;
    const key = edgeKey(edge);
    let route: 'direct' | 'routed' = 'routed';
    let path: Point[];

    if ((dr === 0 && Math.abs(dc) === 1) || (dc === 0 && Math.abs(dr) === 1)) {
      route = 'direct';
      // The earlier of a two-way pair shifts up/left, the later down/right.
      const reverse = indexOf.get(edgeKey({ from: edge.to, to: edge.from }));
      const shift = reverse === undefined ? 0 : index < reverse ? -PAIR_OFFSET : PAIR_OFFSET;
      if (dr === 0) {
        const s = Math.sign(dc);
        path = [{ x: a.x + s * HALF_W, y: a.y + shift }, { x: b.x - s * HALF_W, y: b.y + shift }];
      } else {
        const s = Math.sign(dr);
        path = [{ x: a.x + shift, y: a.y + s * HALF_H }, { x: b.x + shift, y: b.y - s * HALF_H }];
      }
    } else if (dr === 0) {
      // Same row, not adjacent: over the top or under the bottom, whichever gutter is emptier.
      const side: Side = usedIn(`h${a.row}`) <= usedIn(`h${a.row + 1}`) ? -1 : 1;
      const gy = hLine(side === -1 ? a.row : a.row + 1);
      path = [
        { x: a.x, y: a.y + side * HALF_H },
        { x: a.x, y: gy },
        { x: b.x, y: gy },
        { x: b.x, y: b.y + side * HALF_H },
      ];
    } else if (dc === 0) {
      // Same column, not adjacent: down the gutter left or right of the column.
      const side: Side = usedIn(`v${a.col}`) < usedIn(`v${a.col + 1}`) ? -1 : 1;
      const gx = vLine(side === -1 ? a.col : a.col + 1);
      path = [
        { x: a.x + side * HALF_W, y: a.y },
        { x: gx, y: a.y },
        { x: gx, y: b.y },
        { x: b.x + side * HALF_W, y: b.y },
      ];
    } else if (Math.abs(dr) === 1) {
      const s = Math.sign(dr);
      const gy = hLine(Math.max(a.row, b.row));
      path = [
        { x: a.x, y: a.y + s * HALF_H },
        { x: a.x, y: gy },
        { x: b.x, y: gy },
        { x: b.x, y: b.y - s * HALF_H },
      ];
    } else {
      // Two rows apart: out of the source, along its adjacent gutter, down the vertical gutter on
      // the target column's near side, along the target's adjacent gutter, in.
      const s = Math.sign(dr);
      const sourceGutter = s === 1 ? a.row + 1 : a.row;
      const targetGutter = s === 1 ? b.row : b.row + 1;
      const y1 = hLine(sourceGutter);
      const gx = vLine(dc > 0 ? b.col : b.col + 1);
      const y2 = hLine(targetGutter);
      path = [
        { x: a.x, y: a.y + s * HALF_H },
        { x: a.x, y: y1 },
        { x: gx, y: y1 },
        { x: gx, y: y2 },
        { x: b.x, y: y2 },
        { x: b.x, y: b.y - s * HALF_H },
      ];
    }

    const { points, runs } = runsOf(path);
    const placed: PlacedEdge = { key, from: edge.from, to: edge.to, index, route, points, runs };
    if (edge.label !== undefined) {
      placed.label = edge.label;
      placed.labelWidth = Math.ceil(measure(edge.label, EDGE_LABEL_SIZE, EDGE_LABEL_WEIGHT) + 2 * EDGE_LABEL_PAD_X);
      let longest = runs[0]!;
      for (const run of runs) if (length(run) > length(longest)) longest = run;
      placed.labelAt = { x: half((longest.x1 + longest.x2) / 2), y: half((longest.y1 + longest.y2) / 2) };
    }
    return placed;
  });

  return { viewBox, nodes, edges };
}
