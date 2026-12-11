import { describe, expect, it } from 'vitest';
import { Node } from '@tiptap/pm/model';
import { markdownToPM, pmToMarkdown } from '../src';
import { schema } from './helpers';

/**
 * Source spellings the codec does not keep (mdast has no place for them, or the editor has
 * no node for them). Each row is: what was written, what the first save writes instead.
 * Meaning is unchanged, and the output is a fixed point: writing it again changes nothing.
 * None of this touches an untouched document, because the editor only serializes after an edit.
 */
const cases: { name: string; input: string; expected: string }[] = [
  { name: 'setext headings become ATX', input: 'Title\n=====\n\nSub\n---\n', expected: '# Title\n\n## Sub\n' },
  { name: 'underscore emphasis becomes asterisks', input: '_a_ and __b__\n', expected: '*a* and **b**\n' },
  { name: 'star and underscore rules become ---', input: '***\n\n___\n', expected: '---\n\n---\n' },
  { name: 'indented code becomes a fence', input: '    indented\n', expected: '```\nindented\n```\n' },
  { name: 'tilde fences become backticks', input: '~~~js\nx\n~~~\n', expected: '```js\nx\n```\n' },
  { name: 'all-ones numbering is renumbered', input: '1. a\n1. b\n1. c\n', expected: '1. a\n2. b\n3. c\n' },
  {
    name: 'bold around a link nests the other way round',
    input: '**[bold link](https://x.test)**\n',
    expected: '[**bold link**](https://x.test)\n',
  },
  { name: 'character references become characters', input: 'a &copy; b &lt; c\n', expected: 'a © b < c\n' },
  {
    name: 'a mixed task list gives the plain item a box',
    input: '- [x] a\n- b\n',
    expected: '- [x] a\n- [ ] b\n',
  },
  { name: 'extra blank lines collapse', input: 'a\n\n\n\nb\n', expected: 'a\n\nb\n' },
  { name: 'CRLF becomes LF', input: 'a\r\n\r\nb\r\n', expected: 'a\n\nb\n' },
  { name: 'a missing final newline is added', input: 'a', expected: 'a\n' },
  {
    name: 'adjacent definitions get a blank line between them',
    input: '[a]: https://a.test\n[b]: https://b.test\n',
    expected: '[a]: https://a.test\n\n[b]: https://b.test\n',
  },
  {
    name: 'padded tables are written compact',
    input: '| a   | b   |\n| --- | :-: |\n| 1   | 2   |\n',
    expected: '| a | b |\n| --- | :---: |\n| 1 | 2 |\n',
  },
  {
    name: 'a short table row is padded to the header width',
    input: '| a | b |\n| - | - |\n| 1 |\n',
    expected: '| a | b |\n| --- | --- |\n| 1 | |\n',
  },
];

describe('normalised constructs', () => {
  for (const c of cases) {
    it(`${c.name}`, () => {
      const pm = markdownToPM(c.input);
      expect(() => Node.fromJSON(schema, pm).check()).not.toThrow();
      const out = pmToMarkdown(pm);
      expect(out).toBe(c.expected);
      // fixed point: the normalised form is stable
      expect(pmToMarkdown(markdownToPM(out))).toBe(out);
      expect(markdownToPM(out)).toEqual(pm);
    });
  }
});
