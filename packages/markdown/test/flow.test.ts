import { describe, expect, it } from 'vitest';
import { Node } from '@tiptap/pm/model';
import { FLOW_LANG } from '@snapdoc/flow';
import { blocks, markdownToPM, pmToMarkdown } from '../src';
import type { PMDoc, PMNode } from '../src';
import { roundtrip, schema, throughSchema } from './helpers';

const fence = (body: string, info = FLOW_LANG) => `\`\`\`${info}\n${body}\n\`\`\`\n`;

const CANONICAL = `{
  "v": 1,
  "nodes": [
    {"id":"a","kind":"start","label":"Draft","x":100,"y":80},
    {"id":"b","kind":"end","label":"Publish","x":300,"y":80}
  ],
  "edges": [
    {"from":"a","to":"b"}
  ]
}`;
const MINIFIED = '{"v":1,"nodes":[{"id":"a","kind":"start","label":"Draft","x":100,"y":80}],"edges":[]}';

const types = (pm: PMDoc) => pm.content.map((n) => n.type);
const flowNodes = (pm: PMDoc): PMNode[] => pm.content.filter((n) => n.type === 'flow');

/** md -> PM -> md must give the same bytes, also through the editor schema shape. */
function expectStable(md: string): void {
  const { pm, out, pm2, out2 } = roundtrip(md);
  expect(out).toBe(md);
  expect(out2).toBe(md);
  expect(pm2).toEqual(pm);
  expect(() => Node.fromJSON(schema, pm).check()).not.toThrow();
  expect(pmToMarkdown(throughSchema(pm))).toBe(md);
}

describe('flow block: what becomes a flow node', () => {
  it('turns the reserved fence into a flow node holding the exact source', () => {
    const pm = markdownToPM(fence(CANONICAL));
    expect(pm.content).toEqual([{ type: 'flow', attrs: { source: CANONICAL } }]);
  });

  it('keeps the body bytes with no canonicalisation (minified, odd spacing, trailing spaces)', () => {
    for (const body of [MINIFIED, `  ${MINIFIED}  `, '{\n\t"v" : 1,\n\n"nodes":[],"edges":[]}  ']) {
      const pm = markdownToPM(fence(body));
      expect(flowNodes(pm)[0]?.attrs?.source).toBe(body);
      expectStable(fence(body));
    }
  });

  it('leaves a fence with metadata as an ordinary code block', () => {
    const md = fence(MINIFIED, `${FLOW_LANG} title="x"`);
    const pm = markdownToPM(md);
    expect(types(pm)).toEqual(['codeBlock']);
    expect(pm.content[0]?.attrs).toMatchObject({ language: FLOW_LANG, meta: 'title="x"' });
    expectStable(md);
  });

  it('leaves other languages and look-alike info strings as ordinary code', () => {
    for (const info of ['json', 'snapdoc-flow2', 'snapdoc', 'SNAPDOC-FLOW', 'flow']) {
      const md = fence(MINIFIED, info);
      expect(types(markdownToPM(md)), info).toEqual(['codeBlock']);
      expectStable(md);
    }
    expect(types(markdownToPM('```\n{}\n```\n'))).toEqual(['codeBlock']);
    expect(types(markdownToPM('    {"v":1}\n'))).toEqual(['codeBlock']);
  });

  it('accepts a tilde fence and a longer fence for the reserved info string', () => {
    expect(types(markdownToPM(`~~~${FLOW_LANG}\n${MINIFIED}\n~~~\n`))).toEqual(['flow']);
    expect(types(markdownToPM(`\`\`\`\`${FLOW_LANG}\n${MINIFIED}\n\`\`\`\`\n`))).toEqual(['flow']);
  });

  it('has an empty body as a flow node with empty source', () => {
    const md = `\`\`\`${FLOW_LANG}\n\`\`\`\n`;
    expect(markdownToPM(md).content).toEqual([{ type: 'flow', attrs: { source: '' } }]);
    expectStable(md);
  });
});

describe('flow block: the block never validates', () => {
  const bad: Record<string, string> = {
    'invalid JSON': '{"v":1,"nodes":[',
    'not an object': '[1, 2, 3]',
    'future version': '{"v":2,"nodes":[],"edges":[],"theme":"dark"}',
    'breaks the contract': '{"v":1,"nodes":[],"edges":[],"extra":true}',
    'prose in the fence': 'draw me a diagram of login',
    oversized: JSON.stringify({ v: 1, nodes: [], edges: [], pad: 'x'.repeat(20 * 1024) }),
  };

  for (const [name, body] of Object.entries(bad)) {
    it(`${name}: still a flow node, source untouched, round-trips`, () => {
      const md = fence(body);
      const pm = markdownToPM(md);
      expect(types(pm)).toEqual(['flow']);
      expect(pm.content[0]?.attrs?.source).toBe(body);
      expectStable(md);
    });
  }

  it('keeps a body that holds a fence of backticks (the writer lengthens the fence)', () => {
    const body = 'before\n```\nnot the end\n```\nafter';
    const md = `\`\`\`\`${FLOW_LANG}\n${body}\n\`\`\`\`\n`;
    const pm = markdownToPM(md);
    expect(pm.content[0]?.attrs?.source).toBe(body);
    expectStable(md);
  });
});

describe('flow block: documents', () => {
  it('round-trips two diagrams between prose, lists and a normal fence', () => {
    const md = [
      '# Plan\n',
      'Intro paragraph.\n',
      fence(CANONICAL),
      '- one\n- two\n',
      fence(MINIFIED),
      '```json\n{"v": 1}\n```\n',
      'The end.\n',
    ].join('\n');
    const pm = markdownToPM(md);
    expect(types(pm)).toEqual(['heading', 'paragraph', 'flow', 'bulletList', 'flow', 'codeBlock', 'paragraph']);
    expect(flowNodes(pm).map((n) => n.attrs?.source)).toEqual([CANONICAL, MINIFIED]);
    expectStable(md);
  });

  it('keeps a diagram inside a list item and a blockquote', () => {
    const md = `- item\n\n  ${fence(MINIFIED).trimEnd().replace(/\n/g, '\n  ')}\n\n> ${fence(MINIFIED).trimEnd().replace(/\n/g, '\n> ')}\n`;
    const pm = markdownToPM(md);
    expect(JSON.stringify(pm)).toContain('"type":"flow"');
    expectStable(md);
  });

  it('leaves the flow body bytes alone when a neighbouring paragraph is edited', () => {
    const md = `Before.\n\n${fence(CANONICAL)}\nAfter.\n`;
    const pm = markdownToPM(md);
    const edited = structuredClone(pm);
    const first = edited.content[0]!;
    first.content = [{ type: 'text', text: 'Changed before, with **marks** left plain.' }];
    const last = edited.content[2]!;
    last.content = [{ type: 'text', text: 'Changed after.' }];
    expect(pmToMarkdown(edited)).toBe(
      `Changed before, with \\*\\*marks\\*\\* left plain.\n\n${fence(CANONICAL)}\nChanged after.\n`,
    );
    expect(flowNodes(edited)[0]?.attrs?.source).toBe(CANONICAL);
  });

  it('survives Unicode and markup-looking labels', () => {
    const body = JSON.stringify({
      v: 1,
      nodes: [
        { id: 'a', kind: 'start', label: '登録 \u{1F680} <script>alert(1)</script>', x: 100, y: 80 },
        { id: 'b', kind: 'end', label: 'Zażółć gęślą jaźń & "quotes"', x: 300, y: 80 },
      ],
      edges: [{ from: 'a', to: 'b', label: '</pre>' }],
    });
    const md = fence(body);
    const pm = markdownToPM(md);
    expect(pm.content[0]?.attrs?.source).toBe(body);
    expect(body).toContain('<script>');
    expectStable(md);
  });
});

describe('flow block: registry and schema', () => {
  it('registers flow right before codeBlock', () => {
    const names = blocks.map((b) => b.name);
    const at = names.indexOf('flow');
    expect(at).toBeGreaterThan(-1);
    expect(names[at + 1]).toBe('codeBlock');
    expect(names.filter((n) => n === 'flow')).toHaveLength(1);
  });

  it('adds an atom block node with one source attribute and no content', () => {
    const type = schema.nodes.flow!;
    expect(type).toBeDefined();
    expect(type.isAtom).toBe(true);
    expect(type.isBlock).toBe(true);
    expect(type.isLeaf).toBe(true);
    expect(Object.keys(type.spec.attrs ?? {})).toEqual(['source']);
    expect(schema.nodes.doc!.contentMatch.matchType(type)).toBeTruthy();
  });

  it('fills the default attribute and writes back an empty fence', () => {
    const doc: PMDoc = { type: 'doc', content: [{ type: 'flow' }] };
    expect(throughSchema(doc).content[0]?.attrs).toEqual({ source: '' });
    expect(pmToMarkdown(doc)).toBe(`\`\`\`${FLOW_LANG}\n\`\`\`\n`);
  });
});
