import { describe, expect, it } from 'vitest';
import { Node } from '@tiptap/pm/model';
import { markdownToPM, pmToMarkdown } from '../src';
import type { PMDoc, PMNode } from '../src';
import { loadSamples, schema, throughSchema } from './helpers';

const sample = (n: number) => loadSamples()[n - 1]!.md;

function find(node: PMNode, type: string, out: PMNode[] = []): PMNode[] {
  if (node.type === type) out.push(node);
  for (const child of node.content ?? []) find(child, type, out);
  return out;
}

const doc = (...content: PMNode[]): PMDoc => ({ type: 'doc', content });
const p = (...content: PMNode[]): PMNode => ({ type: 'paragraph', content });
const t = (text: string, ...marks: string[]): PMNode => ({
  type: 'text',
  text,
  ...(marks.length ? { marks: marks.map((type) => ({ type })) } : {}),
});

describe('what the samples become in the editor', () => {
  it('sample 02: the split ordered list keeps start 1, 2, 3, 4', () => {
    const lists = find(markdownToPM(sample(2)), 'orderedList');
    // the architecture list (1..5) comes first, then the four replay steps
    expect(lists.map((l) => l.attrs?.start)).toEqual([1, 1, 2, 3, 4]);
  });

  it('sample 03: the task list keeps checked state', () => {
    const items = find(markdownToPM(sample(3)), 'taskItem');
    expect(items.map((i) => i.attrs?.checked)).toEqual([true, false, false]);
    expect(find(markdownToPM(sample(3)), 'taskList')).toHaveLength(1);
  });

  it('images are inline nodes inside paragraphs, with the path untouched', () => {
    const pm = markdownToPM(sample(1));
    const images = find(pm, 'image');
    expect(images).toHaveLength(3);
    expect(images[0]?.attrs?.src).toBe('./images/workspace-security-settings.png');
    for (const para of find(pm, 'paragraph')) {
      if ((para.content ?? []).some((c) => c.type === 'image')) expect(para.content).toHaveLength(1);
    }
    expect(pm.content.some((b) => b.type === 'image')).toBe(false);
  });

  it('code blocks keep their language', () => {
    expect(find(markdownToPM(sample(2)), 'codeBlock').map((c) => c.attrs?.language)).toEqual([
      'json',
      'go',
      'sql',
      'bash',
      'bash',
      'bash',
    ]);
  });

  it('tables are header row plus body rows', () => {
    const table = find(markdownToPM(sample(2)), 'table')[0]!;
    expect(table.content?.[0]?.content?.every((c) => c.type === 'tableHeader')).toBe(true);
    expect(table.content?.[1]?.content?.every((c) => c.type === 'tableCell')).toBe(true);
    expect(table.content).toHaveLength(8);
  });

  it('keeps column alignment', () => {
    const pm = markdownToPM('| a | b | c | d |\n| :-- | :-: | --: | --- |\n| 1 | 2 | 3 | 4 |\n');
    const head = find(pm, 'table')[0]!.content![0]!.content!;
    expect(head.map((c) => c.attrs?.align)).toEqual(['left', 'center', 'right', null]);
    const body = find(pm, 'table')[0]!.content![1]!.content!;
    expect(body.map((c) => c.attrs?.align)).toEqual(['left', 'center', 'right', null]);
  });

  it('raw html and definitions become rawMarkdown atoms carrying the source', () => {
    const pm = markdownToPM('<div>x</div>\n\n[a]: https://a.test\n\nsome <kbd>k</kbd> text\n');
    expect(find(pm, 'rawMarkdown').map((n) => n.attrs?.source)).toEqual(['<div>x</div>', '[a]: https://a.test']);
    expect(find(pm, 'rawInline').map((n) => n.attrs?.source)).toEqual(['<kbd>', '</kbd>']);
  });

  it('flat marks: bold code is one text node with two marks, in schema order', () => {
    const pm = markdownToPM('**bold `code`**\n');
    const nodes = pm.content[0]!.content!;
    expect(nodes.map((n) => [n.text, (n.marks ?? []).map((m) => m.type)])).toEqual([
      ['bold ', ['bold']],
      ['code', ['bold', 'code']],
    ]);
  });
});

describe('PM JSON written by the editor', () => {
  it('moves whitespace out of bold so the markup stays valid', () => {
    expect(pmToMarkdown(doc(p(t('bold ', 'bold'), t('x'))))).toBe('**bold** x\n');
    expect(pmToMarkdown(doc(p(t('x'), t(' bold', 'bold'))))).toBe('x **bold**\n');
    // a bold run that is only whitespace carries no markup at all
    expect(pmToMarkdown(doc(p(t('x'), t(' ', 'bold'), t('y'))))).toBe('x y\n');
  });

  it('nests marks: link outside, code inside, shared runs merged', () => {
    const link = { type: 'link', attrs: { href: 'https://x.test' } };
    const out = pmToMarkdown(
      doc(
        p(
          { type: 'text', text: 'a ', marks: [link] },
          { type: 'text', text: 'b', marks: [link, { type: 'bold' }] },
          { type: 'text', text: 'c', marks: [link, { type: 'bold' }, { type: 'code' }] },
          { type: 'text', text: ' d', marks: [link] },
        ),
      ),
    );
    expect(out).toBe('[a **b`c`** d](https://x.test)\n');
  });

  it('writes overlapping marks so that every character keeps its marks', () => {
    const original = doc(p(t('aa ', 'bold'), t('bb', 'bold', 'italic'), t(' cc', 'italic')));
    const back = markdownToPM(pmToMarkdown(original));
    // whitespace may lose its marks (it is moved out of the markup on purpose); letters may not
    const chars = (d: PMDoc) =>
      (d.content[0]!.content ?? []).flatMap((n) =>
        [...(n.text ?? '')]
          .filter((c) => c.trim() !== '')
          .map((c) => `${c}:${(n.marks ?? []).map((m) => m.type).sort().join('+')}`),
      );
    expect(chars(back)).toEqual(chars(original));
  });

  it('drops empty paragraphs and writes an empty document as nothing', () => {
    expect(pmToMarkdown(doc(p(), p(t('a')), p()))).toBe('a\n');
    expect(pmToMarkdown(doc(p()))).toBe('');
  });

  it('writes a hard break inside a table cell as <br>', () => {
    const cell = (type: string, ...blocks: PMNode[]): PMNode => ({ type, content: blocks });
    const table: PMNode = {
      type: 'table',
      content: [
        { type: 'tableRow', content: [cell('tableHeader', p(t('h')))] },
        {
          type: 'tableRow',
          content: [cell('tableCell', p(t('one'), { type: 'hardBreak' }, t('two')), p(t('three')))],
        },
      ],
    };
    expect(pmToMarkdown(doc(table))).toBe('| h |\n| --- |\n| one<br>two<br>three |\n');
  });

  it('falls back to a plain link when the text of an <angle> link is edited', () => {
    const link = { type: 'link', attrs: { href: 'https://x.test', form: 'angle' } };
    expect(pmToMarkdown(doc(p({ type: 'text', text: 'https://x.test', marks: [link] })))).toBe('<https://x.test>\n');
    expect(pmToMarkdown(doc(p({ type: 'text', text: 'click', marks: [link] })))).toBe('[click](https://x.test)\n');
  });

  it('ignores marks and nodes it does not know', () => {
    const out = pmToMarkdown(
      doc(
        { type: 'callout', content: [p({ type: 'text', text: 'kept', marks: [{ type: 'highlight' }] })] },
        p(t('after')),
      ),
    );
    expect(out).toBe('kept\n\nafter\n');
  });

  it('keeps list state typed in the editor: new lists are tight, `-` bullets', () => {
    const list: PMNode = {
      type: 'bulletList',
      content: [
        { type: 'listItem', content: [p(t('a'))] },
        { type: 'listItem', content: [p(t('b'))] },
      ],
    };
    expect(pmToMarkdown(doc(list))).toBe('- a\n- b\n');
    const task: PMNode = {
      type: 'taskList',
      content: [
        { type: 'taskItem', attrs: { checked: true }, content: [p(t('a'))] },
        { type: 'taskItem', attrs: { checked: false }, content: [p(t('b'))] },
      ],
    };
    expect(pmToMarkdown(doc(task))).toBe('- [x] a\n- [ ] b\n');
  });

  it('escapes text typed by the user so it re-parses as text', () => {
    const lines = [
      '# not a heading',
      '1. not a list',
      '* not a bullet',
      'a_b_c *x* <tag> [l](u)',
      '~struck~ and ~~struck~~ but ~3 h is prose',
      '> not a quote',
      '| not | a table |',
      '![not](an-image.png) &amp; &copy; \\ backslash',
    ];
    const out = pmToMarkdown(doc(...lines.map((line) => p(t(line)))));
    const back = markdownToPM(out);
    expect(back.content.map((b) => b.type)).toEqual(lines.map(() => 'paragraph'));
    expect(back.content.map((b) => (b.content ?? []).map((n) => n.text).join(''))).toEqual(lines);
    expect(back.content.every((b) => (b.content ?? []).every((n) => n.type === 'text' && !n.marks))).toBe(true);
  });

  it('accepts JSON in the exact shape editor.getJSON() gives (all attrs present)', () => {
    for (const n of [1, 2, 3]) {
      const full = throughSchema(markdownToPM(sample(n)));
      expect(pmToMarkdown(full)).toBe(sample(n));
      expect(() => Node.fromJSON(schema, full).check()).not.toThrow();
    }
  });
});
