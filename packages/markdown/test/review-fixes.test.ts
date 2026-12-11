/** Regression tests for the review findings S1-S7, N1, N7, N12 (one describe per finding). */
import { describe, expect, it } from 'vitest';
import { getSchema } from '@tiptap/core';
import { blocks, extensions, marks, markdownToPM, mdastToPM, parseMarkdown, pmToMarkdown } from '../src';
import type { PMDoc, PMNode } from '../src';
import { isPhrasingBlock } from '../src/blocks/phrasing';
import { roundtrip, schema, throughSchema } from './helpers';

const BOM = String.fromCharCode(0xfeff);
const PUA0 = String.fromCharCode(0xe000);
const PUA1 = String.fromCharCode(0xe001);

const doc = (...content: PMNode[]): PMDoc => ({ type: 'doc', content });
const p = (...content: PMNode[]): PMNode => ({ type: 'paragraph', content });
const t = (text: string, ...marks: string[]): PMNode => ({
  type: 'text',
  text,
  ...(marks.length ? { marks: marks.map((type) => ({ type })) } : {}),
});
const br: PMNode = { type: 'hardBreak' };
const li = (...content: PMNode[]): PMNode => ({ type: 'listItem', content });
const ul = (...items: PMNode[]): PMNode => ({ type: 'bulletList', content: items });

/** The markdown is a fixed point and the second parse is valid for the schema. */
function stable(d: PMDoc): string {
  const out = pmToMarkdown(d);
  const again = markdownToPM(out);
  throughSchema(again);
  expect(pmToMarkdown(again)).toBe(out);
  return out;
}

describe('S1: trailing and leading hard breaks are dropped', () => {
  it('paragraph ending in Shift+Enter', () => {
    expect(stable(doc(p(t('hello'), br)))).toBe('hello\n');
  });

  it('does not double a backslash on every save', () => {
    let md = pmToMarkdown(doc(p(t('hello'), br)));
    for (let i = 0; i < 3; i++) md = pmToMarkdown(markdownToPM(md));
    expect(md).toBe('hello\n');
  });

  it('several trailing breaks, a heading, a list item', () => {
    expect(stable(doc(p(t('a'), br, br, br)))).toBe('a\n');
    expect(stable(doc({ type: 'heading', attrs: { level: 2 }, content: [t('Title'), br] }))).toBe('## Title\n');
    expect(stable(doc(ul(li(p(t('item'), br)))))).toBe('- item\n');
  });

  it('leading breaks, and a block that is only breaks', () => {
    expect(stable(doc(p(br, t('x'))))).toBe('x\n');
    expect(pmToMarkdown(doc(p(br, br), p(t('after'))))).toBe('after\n');
  });

  it('a break between words is kept', () => {
    expect(stable(doc(p(t('a'), br, t('b'))))).toBe('a\\\nb\n');
  });

  it('a break inside a trailing mark is dropped as well', () => {
    expect(stable(doc(p(t('bold', 'bold'), { ...br, marks: [{ type: 'bold' }] })))).toBe('**bold**\n');
  });
});

describe('S2: tildes at the edge of text and of strikethrough', () => {
  it('strike text starting with ~ does not write a code fence', () => {
    const out = stable(doc(p(t('~a', 'strike')), p(t('next paragraph'))));
    expect(out).not.toMatch(/^~~~/m);
    expect(markdownToPM(out).content.map((n) => n.type)).toEqual(['paragraph', 'paragraph']);
  });

  it('strike text ending with ~ keeps the strike', () => {
    const pm2 = markdownToPM(stable(doc(p(t('go~', 'strike')))));
    expect(pm2.content[0]?.content).toEqual([expect.objectContaining({ text: 'go~', marks: [{ type: 'strike' }] })]);
  });

  it('strike of only tildes, and a tilde next to a strike', () => {
    stable(doc(p(t('~', 'strike'))));
    stable(doc(p(t('~~', 'strike'))));
    stable(doc(p(t('~'), t('x', 'strike'))));
    stable(doc(p(t('x', 'strike'), t('~'))));
  });

  it('prose tildes are still written as typed', () => {
    expect(pmToMarkdown(doc(p(t('about ~3 h and ~5 min'))))).toBe('about ~3 h and ~5 min\n');
  });

  it('fuzz: no random tilde / strike / emphasis mix swallows the document or loses a strike', () => {
    let seed = 20241211;
    const rnd = (n: number): number => {
      seed = (seed * 1664525 + 1013904223) % 4294967296;
      return Math.floor((seed / 4294967296) * n);
    };
    const alphabet = ['~', '~', 'a', 'b', ' ', '*', '_', '[', '!'];
    const kinds: string[][] = [[], ['strike'], ['bold'], ['italic'], ['strike', 'bold']];
    for (let i = 0; i < 400; i++) {
      const parts: PMNode[] = [];
      for (let n = 1 + rnd(4); n > 0; n--) {
        let s = '';
        for (let c = 1 + rnd(4); c > 0; c--) s += alphabet[rnd(alphabet.length)];
        parts.push(t(s, ...kinds[rnd(kinds.length)]!));
      }
      const input = doc(p(...parts), p(t('tail')));
      const label = JSON.stringify(parts.map((x) => [x.text, (x.marks ?? []).map((m) => m.type)]));
      const out = pmToMarkdown(input);
      const back = markdownToPM(out);
      // the second paragraph survives: nothing was swallowed by a fence or merged
      // (a first paragraph of only spaces is empty and is not written at all)
      const blank = parts.every((x) => (x.text ?? '').trim() === '');
      expect(back.content.map((n) => n.type), label).toEqual(blank ? ['paragraph'] : ['paragraph', 'paragraph']);
      expect(back.content.some((n) => n.type === 'codeBlock'), label).toBe(false);
      // every non-space character keeps its strike flag
      const flags = (d: PMDoc): string[] =>
        (d.content[0]?.content ?? []).flatMap((n) =>
          [...(n.text ?? '')].filter((ch) => ch.trim() !== '').map((ch) => `${ch}${n.marks?.some((m) => m.type === 'strike') ? '~' : '-'}`),
        );
      const original = flags(input);
      if (original.length > 0) expect(flags(back), `${label} -> ${JSON.stringify(out)}`).toEqual(original);
      expect(pmToMarkdown(back), label).toBe(out);
    }
  });
});

describe('S3: line endings and BOM', () => {
  const lf = 'one\n\n- a\n- b\n\n```ts\ncode\n```\n';
  it('CRLF, lone CR and a leading BOM give the same document as LF', () => {
    const want = markdownToPM(lf);
    expect(markdownToPM(lf.replaceAll('\n', '\r\n'))).toEqual(want);
    expect(markdownToPM(lf.replaceAll('\n', '\r'))).toEqual(want);
    expect(markdownToPM(`${BOM}${lf}`)).toEqual(want);
  });

  it('is written back with LF only', () => {
    expect(pmToMarkdown(markdownToPM(`${BOM}${lf.replaceAll('\n', '\r\n')}`))).toBe(lf);
  });

  it('parseMarkdown normalises too', () => {
    const tree = parseMarkdown('a\r\nb');
    expect(JSON.stringify(tree)).not.toContain('\\r');
  });
});

describe('S4: front matter', () => {
  const fm = '---\ntitle: Hello\ntags: [a, b]\n---\n\n# Heading\n\nBody.\n';

  it('is kept byte for byte and is the first, raw block', () => {
    const pm = markdownToPM(fm);
    expect(pm.content[0]).toMatchObject({ type: 'rawMarkdown', attrs: { kind: 'frontmatter' } });
    expect(pm.content[0]?.attrs?.source).toBe('---\ntitle: Hello\ntags: [a, b]\n---');
    expect(pm.content.slice(1).map((n) => n.type)).toEqual(['heading', 'paragraph']);
    throughSchema(pm);
    expect(pmToMarkdown(pm)).toBe(fm);
  });

  it('survives editing the body', () => {
    const pm = markdownToPM(fm);
    pm.content.push(p(t('added')));
    expect(pmToMarkdown(pm)).toBe(`${fm}\nadded\n`);
  });

  it('a document that is only front matter', () => {
    const only = '---\ntitle: x\n---\n';
    expect(pmToMarkdown(markdownToPM(only))).toBe(only);
  });

  it('keeps the gap and handles CRLF', () => {
    const tight = '---\na: 1\n---\n# H\n';
    expect(pmToMarkdown(markdownToPM(tight))).toBe(tight);
    expect(pmToMarkdown(markdownToPM(fm.replaceAll('\n', '\r\n')))).toBe(fm);
  });

  it('a rule at the top of a document is not front matter', () => {
    for (const md of ['---\n\ntext\n', '---\nfoo\n---\n', 'text\n\n---\n\nmore: x\n\n---\n']) {
      const pm = markdownToPM(md);
      expect(pm.content.some((n) => n.attrs?.kind === 'frontmatter'), md).toBe(false);
    }
  });

  it('the dead `yaml` mdast type is no longer claimed by rawMarkdown', () => {
    expect(blocks.find((b) => b.name === 'rawMarkdown')?.mdast).not.toContain('yaml');
  });
});

describe('S5: blocks inside a table cell are separated', () => {
  const cell = (...content: PMNode[]): PMNode => ({ type: 'tableCell', attrs: { align: null }, content });
  const header = (text: string): PMNode => ({ type: 'tableHeader', attrs: { align: null }, content: [p(t(text))] });
  const table = (c: PMNode): PMDoc =>
    doc({
      type: 'table',
      content: [
        { type: 'tableRow', content: [header('h1'), header('h2')] },
        { type: 'tableRow', content: [c, cell(p(t('z')))] },
      ],
    });

  it('list items are joined with <br>', () => {
    const out = stable(table(cell(ul(li(p(t('x'))), li(p(t('y')))))));
    expect(out).toContain('| x<br>y |');
  });

  it('paragraph + code block + quote', () => {
    const out = stable(
      table(
        cell(
          p(t('lead')),
          { type: 'codeBlock', attrs: { language: null }, content: [t('l1\nl2')] },
          { type: 'blockquote', content: [p(t('quoted'))] },
        ),
      ),
    );
    expect(out).toContain('| lead<br>l1<br>l2<br>quoted |');
  });

  it('two paragraphs and a hard break are <br> as before', () => {
    expect(stable(table(cell(p(t('a')), p(t('b'), br, t('c')))))).toContain('| a<br>b<br>c |');
  });
});

describe('S6: edge whitespace and character references', () => {
  it('trailing / leading whitespace of a block is not written as &#x20;', () => {
    expect(stable(doc(p(t('hello  '))))).toBe('hello\n');
    expect(stable(doc(p(t('  hello'))))).toBe('hello\n');
    expect(stable(doc({ type: 'heading', attrs: { level: 1 }, content: [t('T '), t('', 'bold')].slice(0, 1) }))).toBe('# T\n');
    expect(stable(doc(p(t('a '), t('b', 'bold'), t(' ')))).startsWith('a **b**')).toBe(true);
  });

  it('a non-breaking space at the end is content and is kept', () => {
    expect(pmToMarkdown(doc(p(t('a '))))).toContain(' ');
  });

  it('documented library behaviour: a letter next to punctuated emphasis becomes a character reference', () => {
    // CommonMark would not close `*(*` right before a letter, so mdast-util-to-markdown writes
    // the neighbouring letter as a numeric reference. It reads back identically; accepted and
    // listed in spikes/s5-remark/RESULT.md. Only happens for marks the user puts on punctuation.
    const cases: [PMNode[], string][] = [
      [[t('(', 'italic'), t('x')], '*(*&#x78;\n'],
      [[t('x'), t(')', 'italic'), t('y')], '&#x78;*)*&#x79;\n'],
      [[t('("hi")', 'bold'), t('word')], '**("hi")**&#x77;ord\n'],
      [[t('word'), t('"hi"', 'bold')], 'wor&#x64;**"hi"**\n'],
      [[t('a '), t('"b"', 'italic'), t(' c')], 'a *"b"* c\n'],
    ];
    for (const [content, want] of cases) {
      const d = doc(p(...content));
      expect(stable(d)).toBe(want);
      expect(markdownToPM(want).content[0]?.content).toEqual(d.content[0]?.content);
    }
  });
});

describe('S7: the registry drives the phrasing parents', () => {
  it('every inline-content node of the schema except code is a phrasing block (or holds one)', () => {
    const inline = Object.values(schema.nodes)
      .filter((n) => n.inlineContent && n.name !== 'codeBlock')
      .map((n) => n.name)
      .sort();
    const flagged = blocks
      .filter(isPhrasingBlock)
      .map((b) => b.name)
      .filter((n) => inline.includes(n))
      .sort();
    expect(flagged).toEqual(inline);
    expect(
      blocks
        .filter(isPhrasingBlock)
        .map((b) => b.name)
        .sort(),
    ).toEqual(['heading', 'paragraph', 'tableCell', 'tableHeader']);
  });

  it('the mark registry order is the schema mark order (the codec sorts by it)', () => {
    expect(marks.map((m) => m.name)).toEqual(Object.keys(getSchema(extensions).marks));
  });
});

describe('N1: the private-use character', () => {
  it('a literal U+E000 in text survives next to tildes', () => {
    for (const s of [`a${PUA0}~b`, PUA0, `~ ${PUA0} ~`, `x ${PUA1} ~y`]) {
      const { pm, out, pm2, out2 } = roundtrip(`${s}\n`);
      expect(out, JSON.stringify(s)).toBe(`${s}\n`);
      expect(pm2).toEqual(pm);
      expect(out2).toBe(out);
    }
  });
});

describe('N7: mdastToPM leaves the tree alone', () => {
  it('ragged tables, task lists and inline html are not modified', () => {
    const md = '| a | b | c |\n| - | :-: | -: |\n| 1 |\n\n- [x] done\n- [ ] todo\n\nsome <b>html</b> and [ref][1]\n\n[1]: https://example.com\n';
    const tree = parseMarkdown(md);
    const before = JSON.stringify(tree);
    const pm = mdastToPM(tree, md);
    expect(JSON.stringify(tree)).toBe(before);
    expect(mdastToPM(tree, md)).toEqual(pm);
    throughSchema(pm);
  });
});
