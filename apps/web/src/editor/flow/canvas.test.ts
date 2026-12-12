// @vitest-environment node
import { describe, expect, it } from 'vitest';
import {
  addNode,
  connect,
  deleteNode,
  labelEdge,
  parse,
  renameNode,
  type EditRefusal,
  type FlowGraph,
} from '@snapdoc/flow';
import {
  DONE,
  DRAG_THRESHOLD,
  IDLE,
  anchorPercent,
  arrowTarget,
  clientToSheet,
  deleteLinkCount,
  deletePrompt,
  dragPosition,
  exceedsDragThreshold,
  isArrowKey,
  pathOfPoints,
  planMove,
  polylineMidpoint,
  selectionAfterDelete,
  statusFor,
  transition,
  type Gesture,
  type GestureEvent,
} from './canvas';

function graphOf(): FlowGraph {
  const result = parse(JSON.stringify({
    v: 1,
    nodes: [
      { id: 'a', kind: 'start', label: 'Start', x: 100, y: 80 },
      { id: 'b', kind: 'step', label: 'Map claims', x: 300, y: 80 },
      { id: 'c', kind: 'decision', label: 'Ready?', x: 500, y: 80 },
      { id: 'd', kind: 'end', label: 'Done', x: 700, y: 400 },
    ],
    edges: [{ from: 'a', to: 'b' }, { from: 'b', to: 'c', label: 'yes' }, { from: 'c', to: 'd' }],
  }));
  if (!result.ok) throw new Error(result.errors.join('; '));
  return result.graph;
}

describe('clientToSheet', () => {
  it('applies the inverse CTM: scale then translate', () => {
    // sheet = client * 2 + (10, -20)
    expect(clientToSheet({ a: 2, b: 0, c: 0, d: 2, e: 10, f: -20 }, 100, 50)).toEqual({ x: 210, y: 80 });
  });

  it('is the identity for the identity matrix', () => {
    expect(clientToSheet({ a: 1, b: 0, c: 0, d: 1, e: 0, f: 0 }, 33.5, 12)).toEqual({ x: 33.5, y: 12 });
  });

  it('handles a scaled-down SVG (390 px wide for an 800 unit sheet)', () => {
    const k = 800 / 390;
    const sheet = clientToSheet({ a: k, b: 0, c: 0, d: k, e: -k * 20, f: -k * 100 }, 20 + 195, 100 + 117);
    expect(sheet.x).toBeCloseTo(400, 6);
    expect(sheet.y).toBeCloseTo(240, 6);
  });

  it('uses the off-diagonal terms', () => {
    expect(clientToSheet({ a: 0, b: 1, c: -1, d: 0, e: 0, f: 0 }, 3, 4)).toEqual({ x: -4, y: 3 });
  });
});

describe('drag threshold', () => {
  it('treats under 4 px as a click', () => {
    expect(DRAG_THRESHOLD).toBe(4);
    expect(exceedsDragThreshold({ x: 10, y: 10 }, { x: 10, y: 10 })).toBe(false);
    expect(exceedsDragThreshold({ x: 10, y: 10 }, { x: 12, y: 12 })).toBe(false);
    expect(exceedsDragThreshold({ x: 10, y: 10 }, { x: 13, y: 10 })).toBe(false);
  });

  it('starts a drag at 4 px and beyond, in any direction', () => {
    expect(exceedsDragThreshold({ x: 10, y: 10 }, { x: 14, y: 10 })).toBe(true);
    expect(exceedsDragThreshold({ x: 10, y: 10 }, { x: 10, y: 6 })).toBe(true);
    expect(exceedsDragThreshold({ x: 0, y: 0 }, { x: 3, y: 3 })).toBe(true); // hypot 4.24
  });

  it('takes a custom threshold', () => {
    expect(exceedsDragThreshold({ x: 0, y: 0 }, { x: 6, y: 0 }, 8)).toBe(false);
  });
});

describe('dragPosition', () => {
  it('moves the node by the pointer travel in sheet units', () => {
    expect(dragPosition({ x: 100, y: 80 }, { x: 110, y: 90 }, { x: 310, y: 250 })).toEqual({ x: 300, y: 240 });
  });
});

describe('arrowTarget', () => {
  it('steps one cell in each direction', () => {
    expect(arrowTarget({ x: 300, y: 240 }, 'ArrowLeft')).toEqual({ x: 100, y: 240 });
    expect(arrowTarget({ x: 300, y: 240 }, 'ArrowRight')).toEqual({ x: 500, y: 240 });
    expect(arrowTarget({ x: 300, y: 240 }, 'ArrowUp')).toEqual({ x: 300, y: 80 });
    expect(arrowTarget({ x: 300, y: 240 }, 'ArrowDown')).toEqual({ x: 300, y: 400 });
  });

  it('returns null off the sheet', () => {
    expect(arrowTarget({ x: 100, y: 80 }, 'ArrowLeft')).toBeNull();
    expect(arrowTarget({ x: 100, y: 80 }, 'ArrowUp')).toBeNull();
    expect(arrowTarget({ x: 700, y: 400 }, 'ArrowRight')).toBeNull();
    expect(arrowTarget({ x: 700, y: 400 }, 'ArrowDown')).toBeNull();
  });

  it('returns null for other keys', () => {
    expect(arrowTarget({ x: 300, y: 240 }, 'Enter')).toBeNull();
    expect(arrowTarget({ x: 300, y: 240 }, 'a')).toBeNull();
    expect(isArrowKey('ArrowDown')).toBe(true);
    expect(isArrowKey('Enter')).toBe(false);
  });
});

describe('polyline helpers', () => {
  it('builds a path from points', () => {
    expect(pathOfPoints([{ x: 1, y: 2 }, { x: 5, y: 2 }, { x: 5, y: 9 }])).toBe('M1 2L5 2L5 9');
    expect(pathOfPoints([])).toBe('');
  });

  it('finds the midpoint of a straight run', () => {
    expect(polylineMidpoint([{ x: 0, y: 10 }, { x: 100, y: 10 }])).toEqual({ x: 50, y: 10 });
  });

  it('finds the midpoint by length across bends', () => {
    // runs of 40 + 20 + 40 = 100: halfway is 10 into the middle run
    expect(polylineMidpoint([{ x: 0, y: 0 }, { x: 0, y: 40 }, { x: 20, y: 40 }, { x: 20, y: 0 }])).toEqual({ x: 10, y: 40 });
  });

  it('copes with empty, single-point and zero-length routes', () => {
    expect(polylineMidpoint([])).toBeNull();
    expect(polylineMidpoint([{ x: 3, y: 4 }])).toEqual({ x: 3, y: 4 });
    expect(polylineMidpoint([{ x: 3, y: 4 }, { x: 3, y: 4 }])).toEqual({ x: 3, y: 4 });
  });
});

describe('anchorPercent', () => {
  it('maps a sheet point into the visible viewBox', () => {
    const viewBox = { x: 0, y: 160, width: 800, height: 160 };
    expect(anchorPercent({ x: 200, y: 240 }, viewBox)).toEqual({ left: 25, top: 50 });
    expect(anchorPercent({ x: 800, y: 160 }, viewBox)).toEqual({ left: 100, top: 0 });
  });
});

describe('statusFor', () => {
  const g = graphOf();

  it('words an occupied drop as "Cell taken by <label>" without edit.ts quotes', () => {
    const result = planMove(g, 'a', { x: 300, y: 80 });
    expect(result).toEqual({ kind: 'refused', status: 'Cell taken by Map claims' });
  });

  it('keeps quotes that belong to the label', () => {
    const quoted = renameNode(g, 'b', 'Say "hi"');
    if (!quoted.ok) throw new Error('setup');
    expect(planMove(quoted.graph, 'a', { x: 300, y: 80 })).toEqual({ kind: 'refused', status: 'Cell taken by Say "hi"' });
  });

  it('maps every edit refusal reason to text', () => {
    const reasons: Record<EditRefusal, string> = {
      occupied: 'Cell taken by "Map claims"',
      'off-sheet': 'That cell is outside the map',
      full: 'A map has at most 12 nodes',
      'unknown-node': 'That node no longer exists',
      'unknown-edge': 'That link no longer exists',
      'duplicate-edge': 'Those nodes are already linked',
      'self-edge': 'A node cannot link to itself',
      'too-many-edges': 'A map has at most 18 links',
      'bad-label': 'label must be 1-32 characters',
      'last-node': 'A map needs at least one node',
    };
    const expected: Record<EditRefusal, string> = {
      occupied: 'Cell taken by Map claims',
      'off-sheet': 'That cell is outside the map',
      full: 'A map has at most 12 nodes',
      'unknown-node': 'That node no longer exists',
      'unknown-edge': 'That link no longer exists',
      'duplicate-edge': 'Those nodes are already linked',
      'self-edge': 'A node cannot link to itself',
      'too-many-edges': 'A map has at most 18 links',
      'bad-label': 'Label must be 1-32 characters',
      'last-node': 'A map needs at least one node',
    };
    for (const reason of Object.keys(reasons) as EditRefusal[]) {
      expect(statusFor({ reason, message: reasons[reason] })).toBe(expected[reason]);
    }
  });

  it('maps the real refusals the canvas hits', () => {
    const own = graphOf();
    const refused = (result: { ok: boolean; reason?: EditRefusal; message?: string }) => {
      if (result.ok) throw new Error('expected a refusal');
      return statusFor({ reason: result.reason!, message: result.message! });
    };
    expect(refused(connect(own, 'a', 'a'))).toBe('A node cannot link to itself');
    expect(refused(connect(own, 'a', 'b'))).toBe('Those nodes are already linked');
    expect(refused(connect(own, 'a', 'zz'))).toBe('That node no longer exists');
    expect(refused(renameNode(own, 'a', ' padded '))).toMatch(/^Label must not start or end with spaces/);
    expect(refused(renameNode(own, 'a', ''))).toMatch(/^Label must be 1-32 characters/);
    expect(refused(labelEdge(own, 'a>b', 'a label that is far too long'))).toMatch(/^Label must be 1-12 characters/);
    expect(refused(deleteNode({ ...own, nodes: [own.nodes[0]!], edges: [] }, 'a'))).toBe('A map needs at least one node');
  });

  it('refuses add when the sheet is full', () => {
    let full = graphOf();
    for (let i = 0; full.nodes.length < 12; i++) {
      const added = addNode(full);
      if (!added.ok) throw new Error('setup');
      full = added.graph;
    }
    const result = addNode(full);
    if (result.ok) throw new Error('expected a refusal');
    expect(statusFor(result)).toBe('A map has at most 12 nodes');
  });
});

describe('planMove', () => {
  const g = graphOf();

  it('commits a move to a vacant cell', () => {
    const plan = planMove(g, 'a', { x: 100, y: 240 });
    if (plan.kind !== 'commit') throw new Error(`expected commit, got ${plan.kind}`);
    expect(plan.graph.nodes.find((n) => n.id === 'a')).toMatchObject({ x: 100, y: 240 });
    expect(g.nodes[0]).toMatchObject({ x: 100, y: 80 });
  });

  it('commits nothing for a drop on its own cell', () => {
    expect(planMove(g, 'a', { x: 100, y: 80 })).toEqual({ kind: 'none' });
  });

  it('refuses an occupied cell', () => {
    expect(planMove(g, 'c', { x: 700, y: 400 })).toEqual({ kind: 'refused', status: 'Cell taken by Done' });
  });

  it('refuses a point that is not a cell centre', () => {
    expect(planMove(g, 'a', { x: 120, y: 80 })).toEqual({ kind: 'refused', status: 'That cell is outside the map' });
  });

  it('refuses an unknown node', () => {
    expect(planMove(g, 'zz', { x: 100, y: 240 })).toEqual({ kind: 'refused', status: 'That node no longer exists' });
  });
});

describe('delete wording and selection', () => {
  const g = graphOf();

  it('names the label and the number of links that go too', () => {
    expect(deletePrompt('Map claims', 2)).toBe('Delete Map claims and 2 links?');
    expect(deletePrompt('Start', 1)).toBe('Delete Start and 1 link?');
    expect(deletePrompt('Done', 0)).toBe('Delete Done and 0 links?');
  });

  it('counts incident links', () => {
    expect(deleteLinkCount(g, 'b')).toBe(2);
    expect(deleteLinkCount(g, 'a')).toBe(1);
    expect(deleteLinkCount(g, 'zz')).toBe(0);
  });

  it('picks the node that takes the deleted one\'s place', () => {
    expect(selectionAfterDelete(g, 'b')).toBe('c');
    expect(selectionAfterDelete(g, 'd')).toBe('c');
    expect(selectionAfterDelete(g, 'a')).toBe('b');
    expect(selectionAfterDelete({ ...g, nodes: [g.nodes[0]!] }, 'a')).toBeNull();
    expect(selectionAfterDelete(g, 'zz')).toBeNull();
  });

  it('has fixed wording for done actions', () => {
    expect(DONE.moved('A')).toBe('Moved A');
    expect(DONE.linked('A', 'B')).toBe('Linked A to B');
  });
});

describe('gesture machine', () => {
  const at = (x: number, y: number) => ({ x, y });
  const pressing: Gesture = { kind: 'pressing', id: 'a', origin: at(10, 10) };
  const dragging: Gesture = { kind: 'dragging', id: 'a', origin: at(10, 10) };
  const rest: Gesture[] = [
    IDLE,
    { kind: 'renaming', id: 'a' },
    { kind: 'edge-panel', key: 'a>b' },
    { kind: 'confirm-delete', id: 'a' },
  ];

  it('idle: press selects and starts pressing', () => {
    expect(transition(IDLE, { type: 'press', id: 'a', at: at(10, 10) })).toEqual({
      state: pressing,
      effect: { do: 'select', id: 'a' },
    });
  });

  it('idle: other events open one thing each, or change nothing', () => {
    expect(transition(IDLE, { type: 'rename', id: 'b' }).state).toEqual({ kind: 'renaming', id: 'b' });
    expect(transition(IDLE, { type: 'activate', id: 'b' }).state).toEqual({ kind: 'renaming', id: 'b' });
    expect(transition(IDLE, { type: 'connect', selected: 'a' }).state).toEqual({ kind: 'connecting', from: 'a' });
    expect(transition(IDLE, { type: 'connect', selected: null }).state).toEqual({ kind: 'connecting', from: null });
    expect(transition(IDLE, { type: 'edge', key: 'a>b' }).state).toEqual({ kind: 'edge-panel', key: 'a>b' });
    expect(transition(IDLE, { type: 'ask-delete', id: 'c' }).state).toEqual({ kind: 'confirm-delete', id: 'c' });
    for (const type of ['move', 'release', 'cancel', 'escape', 'done'] as const) {
      const event: GestureEvent = type === 'move' ? { type, at: at(5, 5) } : { type };
      const result = transition(IDLE, event);
      expect(result.state).toBe(IDLE);
      expect(result.effect).toBeUndefined();
    }
  });

  it('pressing: a small move stays a press (same object, no effect)', () => {
    const result = transition(pressing, { type: 'move', at: at(12, 11) });
    expect(result.state).toBe(pressing);
    expect(result.effect).toBeUndefined();
  });

  it('pressing: moving 4 px or more starts a drag', () => {
    expect(transition(pressing, { type: 'move', at: at(14, 10) })).toEqual({
      state: dragging,
      effect: { do: 'drag-start', id: 'a' },
    });
  });

  it('pressing: release is a click with no move', () => {
    expect(transition(pressing, { type: 'release' })).toEqual({ state: IDLE, effect: { do: 'click', id: 'a' } });
  });

  it('pressing: cancel and Escape go idle without effects', () => {
    for (const type of ['cancel', 'escape', 'done'] as const) {
      expect(transition(pressing, { type })).toEqual({ state: IDLE });
    }
  });

  it('pressing: unrelated events are ignored', () => {
    for (const event of [
      { type: 'press', id: 'b', at: at(0, 0) },
      { type: 'rename', id: 'b' },
      { type: 'ask-delete', id: 'b' },
      { type: 'edge', key: 'a>b' },
      { type: 'connect', selected: null },
      { type: 'activate', id: 'b' },
    ] as const) {
      expect(transition(pressing, event).state).toBe(pressing);
    }
  });

  it('dragging: further moves change nothing (the frame callback paints them)', () => {
    const result = transition(dragging, { type: 'move', at: at(300, 300) });
    expect(result.state).toBe(dragging);
    expect(result.effect).toBeUndefined();
  });

  it('dragging: release drops', () => {
    expect(transition(dragging, { type: 'release' })).toEqual({ state: IDLE, effect: { do: 'drop', id: 'a' } });
  });

  it('dragging: Escape and pointercancel revert with no commit', () => {
    for (const type of ['escape', 'cancel', 'done'] as const) {
      expect(transition(dragging, { type })).toEqual({ state: IDLE, effect: { do: 'revert', id: 'a' } });
    }
  });

  it('dragging: other events are ignored', () => {
    for (const event of [
      { type: 'press', id: 'b', at: at(0, 0) },
      { type: 'rename', id: 'b' },
      { type: 'ask-delete', id: 'b' },
      { type: 'connect', selected: null },
    ] as const) {
      expect(transition(dragging, event).state).toBe(dragging);
    }
  });

  it('connecting: the first pick is the start, the second connects', () => {
    const first = transition({ kind: 'connecting', from: null }, { type: 'press', id: 'a', at: at(0, 0) });
    expect(first).toEqual({ state: { kind: 'connecting', from: 'a' }, effect: { do: 'link-from', id: 'a' } });
    const second = transition(first.state, { type: 'press', id: 'b', at: at(0, 0) });
    expect(second.state).toBe(first.state);
    expect(second.effect).toEqual({ do: 'connect', from: 'a', to: 'b' });
  });

  it('connecting: Enter on a node picks it too', () => {
    expect(transition({ kind: 'connecting', from: 'a' }, { type: 'activate', id: 'c' }).effect).toEqual({
      do: 'connect',
      from: 'a',
      to: 'c',
    });
  });

  it('connecting: Escape, the tool again, cancel and done end it', () => {
    const state: Gesture = { kind: 'connecting', from: 'a' };
    for (const event of [
      { type: 'escape' },
      { type: 'connect', selected: 'a' },
      { type: 'cancel' },
      { type: 'done' },
    ] as const) {
      expect(transition(state, event)).toEqual({ state: IDLE });
    }
  });

  it('connecting: rename and delete leave connect mode; edge clicks and moves are ignored', () => {
    const state: Gesture = { kind: 'connecting', from: 'a' };
    expect(transition(state, { type: 'rename', id: 'a' }).state).toEqual({ kind: 'renaming', id: 'a' });
    expect(transition(state, { type: 'ask-delete', id: 'a' }).state).toEqual({ kind: 'confirm-delete', id: 'a' });
    expect(transition(state, { type: 'edge', key: 'a>b' }).state).toBe(state);
    expect(transition(state, { type: 'move', at: at(1, 1) }).state).toBe(state);
  });

  it('renaming, edge panel and delete confirmation: Escape returns to idle', () => {
    for (const state of rest.slice(1)) {
      expect(transition(state, { type: 'escape' })).toEqual({ state: IDLE });
      expect(transition(state, { type: 'done' })).toEqual({ state: IDLE });
      expect(transition(state, { type: 'cancel' })).toEqual({ state: IDLE });
    }
  });

  it('renaming, edge panel and delete confirmation: pressing a node starts a press and closes them', () => {
    for (const state of rest.slice(1)) {
      expect(transition(state, { type: 'press', id: 'c', at: at(1, 2) })).toEqual({
        state: { kind: 'pressing', id: 'c', origin: at(1, 2) },
        effect: { do: 'select', id: 'c' },
      });
    }
  });

  it('open things replace each other', () => {
    expect(transition({ kind: 'renaming', id: 'a' }, { type: 'edge', key: 'a>b' }).state).toEqual({ kind: 'edge-panel', key: 'a>b' });
    expect(transition({ kind: 'edge-panel', key: 'a>b' }, { type: 'ask-delete', id: 'b' }).state).toEqual({ kind: 'confirm-delete', id: 'b' });
    expect(transition({ kind: 'confirm-delete', id: 'b' }, { type: 'rename', id: 'c' }).state).toEqual({ kind: 'renaming', id: 'c' });
    expect(transition({ kind: 'renaming', id: 'a' }, { type: 'connect', selected: 'a' }).state).toEqual({ kind: 'connecting', from: 'a' });
  });

  it('Enter inside an open rename, edge panel or dialog does not restart it', () => {
    for (const state of rest.slice(1)) {
      expect(transition(state, { type: 'activate', id: 'a' }).state).toBe(state);
    }
  });

  it('Escape from every state ends in idle', () => {
    const states: Gesture[] = [...rest, pressing, dragging, { kind: 'connecting', from: null }, { kind: 'connecting', from: 'a' }];
    for (const state of states) expect(transition(state, { type: 'escape' }).state).toEqual(IDLE);
  });

  it('only an abandoned drag asks for an undo effect on Escape', () => {
    const states: Gesture[] = [...rest, pressing, { kind: 'connecting', from: 'a' }];
    for (const state of states) expect(transition(state, { type: 'escape' }).effect).toBeUndefined();
    expect(transition(dragging, { type: 'escape' }).effect).toEqual({ do: 'revert', id: 'a' });
  });

  it('a full drag: press, move past the threshold, many moves, release', () => {
    let state: Gesture = IDLE;
    const effects: string[] = [];
    const feed = (event: GestureEvent) => {
      const result = transition(state, event);
      state = result.state;
      if (result.effect) effects.push(result.effect.do);
    };
    feed({ type: 'press', id: 'a', at: at(0, 0) });
    feed({ type: 'move', at: at(1, 1) });
    feed({ type: 'move', at: at(8, 0) });
    feed({ type: 'move', at: at(60, 10) });
    feed({ type: 'move', at: at(120, 30) });
    feed({ type: 'release' });
    expect(effects).toEqual(['select', 'drag-start', 'drop']);
    expect(state).toBe(IDLE);
  });

  it('a click: press, jitter under the threshold, release', () => {
    let state: Gesture = IDLE;
    const effects: string[] = [];
    for (const event of [
      { type: 'press', id: 'a', at: at(0, 0) },
      { type: 'move', at: at(2, 1) },
      { type: 'release' },
    ] as GestureEvent[]) {
      const result = transition(state, event);
      state = result.state;
      if (result.effect) effects.push(result.effect.do);
    }
    expect(effects).toEqual(['select', 'click']);
    expect(state).toBe(IDLE);
  });
});
