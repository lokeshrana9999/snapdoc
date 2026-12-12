import { describe, expect, it } from 'vitest';
import {
  CELL_H,
  CELL_W,
  COLUMNS,
  MAX_EDGES,
  MAX_NODES,
  MAX_SOURCE_BYTES,
  NODE_KINDS,
  ROWS,
  cellOf,
  centreOf,
  codePoints,
  edgeKey,
  isCanonical,
  parse,
  serialize,
  utf8Length,
  validate,
} from '../src/model';
import type { FlowGraph, ParseResult } from '../src/model';

/** The example block from plans/astra/phase75-plan.md, body only (no fence, no trailing newline). */
const SSO = `{
  "v": 1,
  "nodes": [
    {"id":"join","kind":"start","label":"Configure IdP","x":100,"y":80},
    {"id":"mail","kind":"step","label":"Map claims","x":300,"y":80},
    {"id":"ok","kind":"decision","label":"Pilot passed?","x":500,"y":80},
    {"id":"home","kind":"end","label":"Enforce SSO","x":700,"y":80},
    {"id":"retry","kind":"step","label":"Review claims","x":500,"y":240}
  ],
  "edges": [
    {"from":"join","to":"mail"},
    {"from":"mail","to":"ok"},
    {"from":"ok","to":"home","label":"Yes"},
    {"from":"ok","to":"retry","label":"No"},
    {"from":"retry","to":"mail"}
  ]
}`;

function good(result: ParseResult): FlowGraph {
  if (!result.ok) throw new Error(`expected ok, got ${result.reason}: ${result.errors.join('; ')}`);
  return result.graph;
}

function bad(result: ParseResult, reason: 'too-large' | 'syntax' | 'version' | 'invalid' = 'invalid'): string[] {
  if (result.ok) throw new Error('expected a failure, got ok');
  expect(result.reason).toBe(reason);
  expect(result.errors.length).toBeGreaterThan(0);
  return result.errors;
}

/** A valid node at grid cell (col, row); `extra` overrides or adds fields. */
const n = (id: string, col = 0, row = 0, extra: Record<string, unknown> = {}) => ({
  id,
  kind: 'step',
  label: `Node ${id}`,
  x: 100 + 200 * col,
  y: 80 + 160 * row,
  ...extra,
});
const doc = (nodes: unknown[], edges: unknown[] = [], extra: Record<string, unknown> = {}) => ({ v: 1, nodes, edges, ...extra });
const one = (extra: Record<string, unknown>) => doc([n('a', 0, 0, extra)]);
const oneEdge = (edge: Record<string, unknown>) => doc([n('a', 0, 0), n('b', 1, 0)], [edge]);

/** `count` nodes filling the grid row by row. */
const grid = (count: number) => Array.from({ length: count }, (_, i) => n(`n${i}`, i % COLUMNS, Math.floor(i / COLUMNS)));
/** Distinct directed pairs over n0..n11, in a fixed order. */
const pairs = (count: number) => {
  const all: { from: string; to: string }[] = [];
  for (let i = 0; i < MAX_NODES; i++) for (let j = 0; j < MAX_NODES; j++) if (i !== j) all.push({ from: `n${i}`, to: `n${j}` });
  return all.slice(0, count);
};

/** `graph` as JSON text padded with trailing spaces to exactly `bytes` UTF-8 bytes. */
const padded = (graph: FlowGraph, bytes: number): string => {
  const body = serialize(graph);
  return body + ' '.repeat(bytes - utf8Length(body));
};

describe('SSO example', () => {
  it('parses ok', () => {
    const graph = good(parse(SSO));
    expect(graph.v).toBe(1);
    expect(graph.nodes.map((node) => node.id)).toEqual(['join', 'mail', 'ok', 'home', 'retry']);
    expect(graph.nodes.map((node) => node.kind)).toEqual(['start', 'step', 'decision', 'end', 'step']);
    expect(graph.edges).toHaveLength(5);
    expect(graph.edges[2]).toEqual({ from: 'ok', to: 'home', label: 'Yes' });
    expect(graph.edges[0]).toEqual({ from: 'join', to: 'mail' });
  });

  it('serializes to the example body byte for byte, with no trailing newline', () => {
    const out = serialize(good(parse(SSO)));
    expect(out).toBe(SSO);
    expect(out.endsWith('\n')).toBe(false);
    expect(out.includes('\r')).toBe(false);
  });

  it('round-trips: parse(serialize(g)) deep-equals g', () => {
    const graph = good(parse(SSO));
    expect(good(parse(serialize(graph)))).toEqual(graph);
  });

  it('is canonical', () => {
    expect(isCanonical(SSO)).toBe(true);
  });
});

describe('canonical form', () => {
  const graph = good(parse(SSO));
  const raw = JSON.parse(SSO) as { v: number; nodes: Record<string, unknown>[]; edges: Record<string, unknown>[] };
  const reversed = (o: Record<string, unknown>) => Object.fromEntries(Object.entries(o).reverse());
  const variants: [string, string][] = [
    ['minified JSON', JSON.stringify(raw)],
    ['4-space pretty JSON', JSON.stringify(raw, null, 4)],
    ['tab-indented JSON', JSON.stringify(raw, null, '\t')],
    ['CRLF line endings', SSO.replace(/\n/g, '\r\n')],
    ['extra whitespace around tokens', SSO.replace(/:/g, ' :  ').replace(/,/g, ' ,  ')],
    ['leading and trailing blank lines', `\n\n  ${SSO}\n\n`],
    ['trailing newline', `${SSO}\n`],
    [
      'reordered keys at every level',
      JSON.stringify(reversed({ ...raw, nodes: raw.nodes.map(reversed), edges: raw.edges.map(reversed) })),
    ],
  ];

  it.each(variants)('%s parses to the same graph', (_name, source) => {
    expect(good(parse(source))).toEqual(graph);
  });

  it.each(variants)('%s serializes to the canonical bytes, which are a fixed point', (_name, source) => {
    const out = serialize(good(parse(source)));
    expect(out).toBe(SSO);
    expect(serialize(good(parse(out)))).toBe(out);
  });

  it.each(variants.filter(([, source]) => source !== SSO))('isCanonical is false for %s', (_name, source) => {
    expect(isCanonical(source)).toBe(false);
  });

  it('reordered node keys come out in contract order (id, kind, label, x, y)', () => {
    const result = good(validate({ v: 1, edges: [], nodes: [{ y: 80, x: 100, label: 'A', kind: 'step', id: 'a' }] }));
    expect(Object.keys(result)).toEqual(['v', 'nodes', 'edges']);
    expect(Object.keys(result.nodes[0]!)).toEqual(['id', 'kind', 'label', 'x', 'y']);
  });

  it('isCanonical is false for invalid, future, non-JSON and oversize source', () => {
    expect(isCanonical('')).toBe(false);
    expect(isCanonical('{')).toBe(false);
    expect(isCanonical('{"v":2,"nodes":[],"edges":[]}')).toBe(false);
    expect(isCanonical('{"v":1,"nodes":[],"edges":[]}')).toBe(false);
    expect(isCanonical('x'.repeat(MAX_SOURCE_BYTES + 1))).toBe(false);
  });

  it('isCanonical is true for the serialized form of other graphs', () => {
    const tiny = good(validate(doc([n('a')])));
    expect(isCanonical(serialize(tiny))).toBe(true);
    const full = good(validate(doc(grid(12), pairs(18))));
    expect(isCanonical(serialize(full))).toBe(true);
  });

  it('is deterministic', () => {
    expect(serialize(graph)).toBe(serialize(graph));
  });
});

describe('serialize', () => {
  it('writes empty edges as "edges": []', () => {
    const out = serialize(good(validate(doc([n('a')], []))));
    expect(out).toBe(
      ['{', '  "v": 1,', '  "nodes": [', '    {"id":"a","kind":"step","label":"Node a","x":100,"y":80}', '  ],', '  "edges": []', '}'].join('\n'),
    );
    expect(out).toContain('"edges": []');
  });

  it('keeps edge labels and omits missing ones', () => {
    const graph = good(validate(doc([n('a'), n('b', 1)], [{ from: 'a', to: 'b', label: 'Go' }, { from: 'b', to: 'a' }])));
    expect(Object.keys(graph.edges[1]!)).toEqual(['from', 'to']);
    const out = serialize(graph);
    expect(out).toContain('{"from":"a","to":"b","label":"Go"}');
    expect(out).toContain('{"from":"b","to":"a"}');
    expect(out).not.toContain('undefined');
    expect(out.match(/"label"/g)).toHaveLength(3); // two node labels + one edge label
  });

  it('preserves array order for nodes and edges', () => {
    const nodes = [n('c', 2), n('a', 0), n('b', 1)];
    const edges = [
      { from: 'c', to: 'a' },
      { from: 'b', to: 'c' },
      { from: 'a', to: 'b' },
    ];
    const graph = good(parse(JSON.stringify(doc(nodes, edges))));
    expect(graph.nodes.map((node) => node.id)).toEqual(['c', 'a', 'b']);
    expect(graph.edges.map(edgeKey)).toEqual(['c>a', 'b>c', 'a>b']);
    const again = good(parse(serialize(graph)));
    expect(again.nodes.map((node) => node.id)).toEqual(['c', 'a', 'b']);
    expect(again.edges.map(edgeKey)).toEqual(['c>a', 'b>c', 'a>b']);
  });

  it('uses LF, two indent levels, and one record per line', () => {
    const lines = SSO.split('\n');
    expect(lines).toHaveLength(17);
    expect(lines.every((line) => !line.includes('\r'))).toBe(true);
    expect(serialize(good(parse(SSO))).split('\n')).toEqual(lines);
  });

  it('escapes quotes and backslashes in labels and round-trips them', () => {
    const graph = good(validate(doc([n('a', 0, 0, { label: 'say "hi" \\ bye' })])));
    const out = serialize(graph);
    expect(out).toContain('"label":"say \\"hi\\" \\\\ bye"');
    expect(good(parse(out))).toEqual(graph);
  });

  it('round-trips unicode labels', () => {
    const graph = good(validate(doc([n('a', 0, 0, { label: '日本語 😀 café' }), n('b', 1)], [{ from: 'a', to: 'b', label: '→ ok' }])));
    expect(good(parse(serialize(graph)))).toEqual(graph);
    expect(isCanonical(serialize(graph))).toBe(true);
  });
});

describe('size cap (UTF-8 bytes, before parse)', () => {
  const graph = good(parse(SSO));

  it('exposes the cap as 8 KiB', () => {
    expect(MAX_SOURCE_BYTES).toBe(8192);
  });

  it('accepts exactly 8192 bytes', () => {
    const source = padded(graph, 8192);
    expect(utf8Length(source)).toBe(8192);
    expect(good(parse(source))).toEqual(graph);
  });

  it('rejects 8193 bytes with reason too-large', () => {
    const source = padded(graph, 8193);
    expect(utf8Length(source)).toBe(8193);
    const errors = bad(parse(source), 'too-large');
    expect(errors[0]).toContain('8192');
  });

  it('counts multi-byte characters as bytes, not characters', () => {
    const cjk = good(validate(doc([n('a', 0, 0, { label: '日'.repeat(32) })])));
    const at = padded(cjk, 8192);
    expect(at.length).toBeLessThan(8192); // fewer UTF-16 units than bytes
    expect(good(parse(at))).toEqual(cjk);
    bad(parse(padded(cjk, 8193)), 'too-large');
  });

  it.each([
    ['2-byte', 'é', 4096],
    ['3-byte', '€', 2730],
    ['4-byte', '😀', 2048],
  ])('%s characters: the boundary is in bytes', (_name, ch, fit) => {
    // Not JSON, so a body that passes the size check fails as syntax, one that does not fails as too-large.
    const under = ch.repeat(fit);
    expect(utf8Length(under)).toBeLessThanOrEqual(8192);
    bad(parse(under), 'syntax');
    const over = ch.repeat(fit + 1);
    expect(utf8Length(over)).toBeGreaterThan(8192);
    expect(over.length).toBeLessThan(8193);
    bad(parse(over), 'too-large');
  });

  it('returns too-large, not syntax, for a huge non-JSON string', () => {
    bad(parse('not json '.repeat(100_000)), 'too-large');
    bad(parse('x'.repeat(8193)), 'too-large');
  });

  it('checks the cap before JSON.parse, even for valid but huge JSON', () => {
    bad(parse(`[${'1,'.repeat(5000)}1]`), 'too-large');
  });
});

describe('utf8Length', () => {
  it.each([
    ['empty', '', 0],
    ['ASCII', 'abc', 3],
    ['2-byte (é)', 'é', 2],
    ['2-byte upper bound (U+07FF)', '߿', 2],
    ['3-byte lower bound (U+0800)', 'ࠀ', 3],
    ['3-byte (€)', '€', 3],
    ['3-byte (CJK)', '日本', 6],
    ['4-byte (emoji)', '😀', 4],
    ['mixed', 'a é € 😀', 1 + 1 + 2 + 1 + 3 + 1 + 4],
  ])('%s', (_name, text, bytes) => {
    expect(utf8Length(text)).toBe(bytes);
  });

  it('agrees with TextEncoder', () => {
    const { TextEncoder } = globalThis as unknown as { TextEncoder: new () => { encode(text: string): { length: number } } };
    const encoder = new TextEncoder();
    for (const text of ['', 'plain', 'naïve café', '日本語のテキスト', 'mixed 😀 €5 é', '\ud800 lone']) {
      expect(utf8Length(text)).toBe(encoder.encode(text).length);
    }
  });

  it('codePoints counts code points, not UTF-16 units', () => {
    expect(codePoints('abc')).toBe(3);
    expect(codePoints('😀')).toBe(1);
    expect(codePoints('日本語')).toBe(3);
  });
});

describe('failure reasons', () => {
  it.each([
    ['empty string', ''],
    ['truncated', '{"v":1,"nodes":['],
    ['trailing comma', '{"v":1,"nodes":[],}'],
    ['single quotes', "{'v':1}"],
    ['plain text', 'hello'],
    ['comment', '{"v":1} // x'],
  ])('syntax: %s', (_name, source) => {
    const errors = bad(parse(source), 'syntax');
    expect(errors[0]).toMatch(/not valid JSON/);
  });

  it.each([
    ['v 2', '{"v":2,"nodes":[],"edges":[]}'],
    ['v 3 with unknown fields', '{"v":3,"anything":true}'],
    ['v 99 with a future shape', '{"v":99,"graph":{"cells":[]}}'],
  ])('version: %s (future, kept raw)', (_name, source) => {
    const errors = bad(parse(source), 'version');
    expect(errors[0]).toMatch(/newer Snapdoc/);
  });

  it.each([
    ['v 0', '{"v":0,"nodes":[],"edges":[]}'],
    ['v "1"', '{"v":"1","nodes":[],"edges":[]}'],
    ['v "2"', '{"v":"2","nodes":[],"edges":[]}'],
    ['v 1.5', '{"v":1.5,"nodes":[],"edges":[]}'],
    ['v 2.5', '{"v":2.5,"nodes":[],"edges":[]}'],
    ['v -1', '{"v":-1,"nodes":[],"edges":[]}'],
    ['v null', '{"v":null,"nodes":[],"edges":[]}'],
    ['v true', '{"v":true,"nodes":[],"edges":[]}'],
    ['v missing', '{"nodes":[],"edges":[]}'],
    ['root is an array', '[]'],
    ['root is null', 'null'],
    ['root is a number', '5'],
    ['root is a string', '"x"'],
  ])('invalid: %s', (_name, source) => {
    bad(parse(source), 'invalid');
  });

  it('invalid: "v" must be 1 is the message for a bad version', () => {
    expect(bad(parse('{"v":0}'), 'invalid')).toEqual(['"v" must be 1']);
  });

  it('a valid graph never reports a failure', () => {
    expect(parse(SSO).ok).toBe(true);
  });
});

describe('closed objects', () => {
  it('rejects an unknown root field', () => {
    const errors = bad(validate(doc([n('a')], [], { extra: 1 })));
    expect(errors.join('\n')).toContain('unknown field "extra"');
  });

  it('rejects an unknown node field', () => {
    const errors = bad(validate(one({ color: 'red' })));
    expect(errors.join('\n')).toContain('unknown field "color"');
  });

  it('rejects an unknown edge field', () => {
    const errors = bad(validate(oneEdge({ from: 'a', to: 'b', style: 'dashed' })));
    expect(errors.join('\n')).toContain('unknown field "style"');
  });

  it.each([
    ['root', () => doc([n('a')], [], { title: 'x' })],
    ['node', () => one({ shape: 'box' })],
    ['edge', () => oneEdge({ from: 'a', to: 'b', weight: 2 })],
  ])('never drops an unknown %s field silently: invalid, not ok', (_name, make) => {
    const result = validate(make());
    expect(result.ok).toBe(false);
    expect(parse(JSON.stringify(make())).ok).toBe(false);
  });

  it('field names are case-sensitive', () => {
    bad(validate(one({ Label: 'x' })));
    bad(validate({ V: 1, nodes: [n('a')], edges: [] }));
  });

  it('rejects non-object nodes and edges', () => {
    bad(validate(doc([null])));
    bad(validate(doc(['a'])));
    bad(validate(doc([[]])));
    bad(validate(doc([n('a'), n('b', 1)], [null])));
    bad(validate(doc([n('a'), n('b', 1)], ['a>b'])));
  });

  it('requires nodes and edges to be arrays', () => {
    bad(validate({ v: 1, edges: [] }));
    bad(validate({ v: 1, nodes: [n('a')] }));
    bad(validate({ v: 1, nodes: {}, edges: [] }));
    bad(validate({ v: 1, nodes: [n('a')], edges: {} }));
  });

  it('requires every node field', () => {
    for (const key of ['id', 'kind', 'label', 'x', 'y']) {
      const node: Record<string, unknown> = n('a');
      delete node[key];
      bad(validate(doc([node])));
    }
  });

  it('requires from and to on edges', () => {
    bad(validate(doc([n('a'), n('b', 1)], [{ from: 'a' }])));
    bad(validate(doc([n('a'), n('b', 1)], [{ to: 'b' }])));
    bad(validate(doc([n('a'), n('b', 1)], [{ from: 1, to: 'b' }])));
  });

  it('reports errors in document order', () => {
    const errors = bad(validate(doc([n('a', 0, 0, { kind: 'nope' }), n('b', 1, 0, { kind: 'nope' })])));
    expect(errors[0]).toMatch(/^node 1:/);
    expect(errors[1]).toMatch(/^node 2:/);
  });
});

describe('counts', () => {
  it('rejects 0 nodes', () => {
    expect(bad(validate(doc([]))).join('\n')).toContain('1-12 nodes');
  });

  it('accepts 1 node', () => {
    expect(good(validate(doc(grid(1)))).nodes).toHaveLength(1);
  });

  it('accepts 12 nodes', () => {
    expect(good(validate(doc(grid(12)))).nodes).toHaveLength(MAX_NODES);
  });

  it('rejects 13 nodes', () => {
    const errors = bad(validate(doc(grid(13))));
    expect(errors.join('\n')).toContain('1-12 nodes');
  });

  it('accepts 0 edges', () => {
    expect(good(validate(doc(grid(2), []))).edges).toEqual([]);
  });

  it('accepts 18 edges', () => {
    expect(good(validate(doc(grid(12), pairs(18)))).edges).toHaveLength(MAX_EDGES);
  });

  it('rejects 19 edges', () => {
    const errors = bad(validate(doc(grid(12), pairs(19))));
    expect(errors.join('\n')).toContain('at most 18 edges');
  });

  it('exposes the contract constants', () => {
    expect([MAX_NODES, MAX_EDGES, COLUMNS, ROWS, CELL_W, CELL_H]).toEqual([12, 18, 4, 3, 200, 160]);
  });
});

describe('ids', () => {
  const tryId = (id: unknown) => validate(doc([n('a', 0, 0, { id })]));

  it.each([['a'], ['a_1'], ['z9_'], ['a'.repeat(24)], ['a0123456789_abcdefghijk']])('accepts %s', (id) => {
    expect(good(tryId(id)).nodes[0]!.id).toBe(id);
  });

  it.each([
    ['uppercase', 'A'],
    ['mixed case', 'aB'],
    ['leading digit', '1a'],
    ['leading underscore', '_a'],
    ['25 characters', 'a'.repeat(25)],
    ['unicode letter', 'é'],
    ['unicode inside', 'aé'],
    ['CJK', '日本'],
    ['hyphen', 'a-b'],
    ['space', 'a b'],
    ['dot', 'a.b'],
    ['empty', ''],
    ['trailing newline', 'a\n'],
    ['number', 1],
    ['null', null],
  ])('rejects %s', (_name, id) => {
    const errors = bad(tryId(id));
    expect(errors.join('\n')).toContain('id must match');
  });

  it('rejects a missing id', () => {
    const node: Record<string, unknown> = n('a');
    delete node.id;
    bad(validate(doc([node])));
  });

  it('rejects a duplicate id', () => {
    const errors = bad(validate(doc([n('a', 0, 0), n('a', 1, 0)])));
    expect(errors.join('\n')).toContain('duplicate id "a"');
  });
});

describe('kinds', () => {
  it.each([...NODE_KINDS])('accepts %s', (kind) => {
    expect(good(validate(one({ kind }))).nodes[0]!.kind).toBe(kind);
  });

  it('has exactly start, step, decision, end', () => {
    expect([...NODE_KINDS]).toEqual(['start', 'step', 'decision', 'end']);
  });

  it.each([['process'], ['Start'], ['STEP'], [''], [' step'], ['step '], [5], [null], [true], [['step']]])('rejects %j', (kind) => {
    bad(validate(one({ kind })));
  });
});

describe('labels', () => {
  const nodeLabel = (label: unknown) => validate(one({ label }));
  const edgeLabel = (label: unknown) => validate(oneEdge({ from: 'a', to: 'b', label }));

  describe('node (1-32 code points)', () => {
    it.each([
      ['1 character', 'x'],
      ['32 ASCII characters', 'x'.repeat(32)],
      ['32 emoji', '😀'.repeat(32)],
      ['32 CJK characters', '日'.repeat(32)],
      ['32 combining-mark code points', 'é'.repeat(16)],
      ['inner spaces', 'Map  claims here'],
      ['punctuation', 'Pilot passed? (yes/no) & "more"'],
    ])('accepts %s', (_name, label) => {
      expect(good(nodeLabel(label)).nodes[0]!.label).toBe(label);
    });

    it('counts emoji and CJK as code points, not UTF-16 units', () => {
      expect('😀'.repeat(32).length).toBe(64);
      expect(codePoints('😀'.repeat(32))).toBe(32);
      bad(nodeLabel('😀'.repeat(33)));
      bad(nodeLabel('日'.repeat(33)));
    });

    it.each([
      ['empty', ''],
      ['33 characters', 'x'.repeat(33)],
      ['newline', 'a\nb'],
      ['carriage return', 'a\rb'],
      ['tab', 'a\tb'],
      ['NUL', 'a\u0000b'],
      ['U+0001', 'a\u0001b'],
      ['DEL', 'a\u007fb'],
      ['NEL U+0085', 'a\u0085b'],
      ['C1 control U+009F', 'a\u009fb'],
      ['line separator U+2028', 'a b'],
      ['paragraph separator U+2029', 'a b'],
      ['leading space', ' lead'],
      ['trailing space', 'trail '],
      ['only spaces', '   '],
      ['leading NBSP', ' lead'],
      ['number', 5],
      ['null', null],
      ['undefined (missing)', undefined],
      ['array', ['a']],
    ])('rejects %s', (_name, label) => {
      bad(nodeLabel(label));
    });

    it('rejects a lone newline as a control character, not a length error', () => {
      expect(bad(nodeLabel('a\nb')).join('\n')).toContain('one line');
    });

    it('accepts HTML as plain text and serializes it unchanged', () => {
      const html = '<img src=x onerror=alert(1)>';
      const graph = good(nodeLabel(html));
      expect(graph.nodes[0]!.label).toBe(html);
      const out = serialize(graph);
      expect(out).toContain(`"label":${JSON.stringify(html)}`);
      expect(good(parse(out)).nodes[0]!.label).toBe(html);
      expect(isCanonical(out)).toBe(true);
    });

    it.each(['<script>alert(1)</script>', '&lt;b&gt;', '${x}', '{{x}}', "'; DROP TABLE nodes;--"])('keeps %s literal', (text) => {
      const out = serialize(good(nodeLabel(text)));
      expect(good(parse(out)).nodes[0]!.label).toBe(text);
    });
  });

  describe('edge (1-12 code points)', () => {
    it.each([
      ['1 character', 'x'],
      ['12 characters', 'x'.repeat(12)],
      ['12 emoji', '😀'.repeat(12)],
      ['HTML as text', '<b>x</b>'],
    ])('accepts %s', (_name, label) => {
      expect(good(edgeLabel(label)).edges[0]!.label).toBe(label);
    });

    it.each([
      ['empty', ''],
      ['13 characters', 'x'.repeat(13)],
      ['13 emoji', '😀'.repeat(13)],
      ['newline', 'a\nb'],
      ['tab', 'a\tb'],
      ['NUL', 'a\u0000b'],
      ['NEL U+0085', 'a\u0085b'],
      ['line separator U+2028', 'a b'],
      ['leading space', ' x'],
      ['trailing space', 'x '],
      ['number', 5],
      ['null', null],
      ['undefined (present but undefined)', undefined],
    ])('rejects %s', (_name, label) => {
      bad(edgeLabel(label));
    });

    it('allows a node label length on a node but not on an edge', () => {
      const label = 'x'.repeat(20);
      good(nodeLabel(label));
      bad(edgeLabel(label));
    });
  });
});

describe('coordinates', () => {
  const at = (x: unknown, y: unknown) => validate(doc([n('a', 0, 0, { x, y })]));
  const centres = Array.from({ length: COLUMNS * ROWS }, (_, i) => [i % COLUMNS, Math.floor(i / COLUMNS)] as const);

  it.each(centres)('accepts the centre of column %i row %i', (col, row) => {
    const x = 100 + 200 * col;
    const y = 80 + 160 * row;
    const graph = good(at(x, y));
    expect(graph.nodes[0]).toMatchObject({ x, y });
  });

  it.each([
    ['off-grid x', 101, 80],
    ['off-grid y', 100, 81],
    ['cell corner, not centre', 0, 0],
    ['cell edge', 200, 80],
    ['x past the sheet', 900, 80],
    ['x at sheet width', 800, 80],
    ['y past the sheet', 100, 560],
    ['y at sheet height', 100, 480],
    ['negative x', -100, 80],
    ['negative y', 100, -80],
    ['non-integer x', 100.5, 80],
    ['non-integer y', 100, 80.5],
    ['half-cell x', 200.5, 80],
    ['tiny float offset', 100.0000001, 80],
    ['string x', '100', 80],
    ['string y', 100, '80'],
    ['null x', null, 80],
    ['missing y', 100, undefined],
    ['boolean', true, false],
    ['NaN', Number.NaN, 80],
    ['Infinity', Number.POSITIVE_INFINITY, 80],
  ])('rejects %s', (_name, x, y) => {
    const errors = bad(at(x, y));
    expect(errors.join('\n')).toContain('cell centre');
  });

  it('rejects two nodes in one cell', () => {
    const errors = bad(validate(doc([n('a', 1, 1), n('b', 1, 1)])));
    expect(errors.join('\n')).toContain('already used by "a"');
  });

  it('allows nodes in different cells of the same row and column', () => {
    good(validate(doc([n('a', 0, 0), n('b', 1, 0), n('c', 0, 1)])));
  });

  it('rejects a collision only when both column and row match', () => {
    good(validate(doc([n('a', 3, 2), n('b', 2, 2)])));
    bad(validate(doc([n('a', 3, 2), n('b', 3, 2)])));
  });

  describe('cellOf', () => {
    it.each(centres)('maps the centre of column %i row %i back to its cell', (col, row) => {
      expect(cellOf(100 + 200 * col, 80 + 160 * row)).toEqual({ col, row });
    });

    it.each([
      [101, 80],
      [100, 81],
      [0, 0],
      [-100, 80],
      [100, -80],
      [900, 80],
      [100, 560],
      [800 + 100, 80],
      [100.5, 80],
      [Number.NaN, 80],
      [100, Number.NaN],
    ])('returns null for (%s, %s)', (x, y) => {
      expect(cellOf(x, y)).toBeNull();
    });
  });

  describe('centreOf', () => {
    it('gives 100 + 200c and 80 + 160r', () => {
      expect(centreOf(0, 0)).toEqual({ x: 100, y: 80 });
      expect(centreOf(3, 0)).toEqual({ x: 700, y: 80 });
      expect(centreOf(2, 1)).toEqual({ x: 500, y: 240 });
      expect(centreOf(3, 2)).toEqual({ x: 700, y: 400 });
    });

    it('is the inverse of cellOf for every cell', () => {
      for (const [col, row] of centres) {
        const { x, y } = centreOf(col, row);
        expect(cellOf(x, y)).toEqual({ col, row });
      }
    });
  });
});

describe('edges', () => {
  const two = (edges: unknown[]) => validate(doc([n('a', 0, 0), n('b', 1, 0)], edges));

  it('rejects a dangling from', () => {
    const errors = bad(two([{ from: 'zz', to: 'b' }]));
    expect(errors.join('\n')).toContain('unknown node "zz"');
  });

  it('rejects a dangling to', () => {
    const errors = bad(two([{ from: 'a', to: 'zz' }]));
    expect(errors.join('\n')).toContain('unknown node "zz"');
  });

  it('rejects an edge whose ends are both unknown', () => {
    bad(two([{ from: 'x', to: 'y' }]));
  });

  it('rejects an edge to a node id differing only by case', () => {
    bad(two([{ from: 'a', to: 'B' }]));
  });

  it('rejects a self edge', () => {
    const errors = bad(two([{ from: 'a', to: 'a' }]));
    expect(errors.join('\n')).toContain('cannot link to itself');
  });

  it('rejects a duplicate directed pair', () => {
    const errors = bad(two([{ from: 'a', to: 'b' }, { from: 'a', to: 'b' }]));
    expect(errors.join('\n')).toContain('duplicate link a -> b');
  });

  it('rejects a duplicate pair even when the labels differ', () => {
    bad(two([{ from: 'a', to: 'b', label: 'x' }, { from: 'a', to: 'b', label: 'y' }]));
  });

  it('allows the reverse pair (a->b and b->a)', () => {
    const graph = good(two([{ from: 'a', to: 'b' }, { from: 'b', to: 'a' }]));
    expect(graph.edges.map(edgeKey)).toEqual(['a>b', 'b>a']);
  });

  it('allows cycles', () => {
    const nodes = [n('a', 0), n('b', 1), n('c', 2)];
    const edges = [{ from: 'a', to: 'b' }, { from: 'b', to: 'c' }, { from: 'c', to: 'a' }];
    expect(good(validate(doc(nodes, edges))).edges).toHaveLength(3);
  });

  it('allows isolated nodes', () => {
    const graph = good(validate(doc([n('a', 0), n('b', 1), n('lonely', 2)], [{ from: 'a', to: 'b' }])));
    expect(graph.nodes).toHaveLength(3);
  });

  it('allows a graph of only isolated nodes and no edges', () => {
    good(validate(doc([n('a', 0), n('b', 1)], [])));
  });

  it('allows two edges leaving the same node', () => {
    good(validate(doc([n('a', 0), n('b', 1), n('c', 2)], [{ from: 'a', to: 'b' }, { from: 'a', to: 'c' }])));
  });

  it('edge references are checked against node ids from the same document, in any node order', () => {
    // The edge refers to a node declared after the edge's own index would matter if ids were collected lazily.
    good(validate(doc([n('z', 3), n('a', 0)], [{ from: 'a', to: 'z' }])));
  });
});

describe('edgeKey', () => {
  it('is from>to', () => {
    expect(edgeKey({ from: 'a', to: 'b' })).toBe('a>b');
  });

  it('is directed: the reverse pair differs', () => {
    expect(edgeKey({ from: 'b', to: 'a' })).toBe('b>a');
    expect(edgeKey({ from: 'a', to: 'b' })).not.toBe(edgeKey({ from: 'b', to: 'a' }));
  });

  it('ignores the label and any extra fields', () => {
    expect(edgeKey({ from: 'a', to: 'b', label: 'x' } as { from: string; to: string })).toBe('a>b');
  });
});

describe('validate', () => {
  it('returns a new graph and leaves its input untouched', () => {
    const input = doc([n('a'), n('b', 1)], [{ from: 'a', to: 'b', label: 'x' }]);
    const before = JSON.stringify(input);
    const graph = good(validate(input));
    expect(JSON.stringify(input)).toBe(before);
    expect(graph.nodes[0]).not.toBe(input.nodes[0]);
    expect(graph).toEqual(input);
  });

  it('agrees with parse on the same value', () => {
    const value = JSON.parse(SSO) as unknown;
    expect(validate(value)).toEqual(parse(SSO));
  });
});
