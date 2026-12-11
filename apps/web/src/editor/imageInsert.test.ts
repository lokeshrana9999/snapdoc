// @vitest-environment node
import { getSchema } from '@tiptap/core';
import { Node as PMNode } from '@tiptap/pm/model';
import { describe, expect, it } from 'vitest';
import { extensions, markdownToPM } from '@snapdoc/markdown';
import { imageInsertRange } from './imageInsert';

const schema = getSchema(extensions);
const docOf = (md: string): PMNode => PMNode.fromJSON(schema, markdownToPM(md));

/** Position `offset` characters into the first text block whose text contains `needle`. */
function posIn(doc: PMNode, needle: string, offset: number): number {
  let found = -1;
  doc.descendants((node, pos) => {
    if (found < 0 && node.isTextblock && node.textContent.includes(needle)) found = pos + 1 + offset;
    return found < 0;
  });
  if (found < 0) throw new Error(`no block with ${needle}`);
  return found;
}

describe('imageInsertRange', () => {
  it('goes after the paragraph when the caret is mid sentence, without splitting it', () => {
    const doc = docOf('first sentence here\n\nsecond\n');
    const { from, to } = imageInsertRange(doc, posIn(doc, 'first', 6));
    expect(from).toBe(to);
    expect(from).toBe(doc.child(0).nodeSize);
  });

  it('goes after a heading or code block rather than inside it', () => {
    const doc = docOf('# Title\n\n```js\nlet a = 1;\n```\n');
    expect(imageInsertRange(doc, posIn(doc, 'Title', 2)).from).toBe(doc.child(0).nodeSize);
    expect(imageInsertRange(doc, posIn(doc, 'let', 3)).from).toBe(doc.child(0).nodeSize + doc.child(1).nodeSize);
  });

  it('replaces an empty paragraph in place', () => {
    const doc = PMNode.fromJSON(schema, {
      type: 'doc',
      content: [{ type: 'paragraph', content: [{ type: 'text', text: 'a' }] }, { type: 'paragraph' }],
    });
    const { from, to } = imageInsertRange(doc, doc.child(0).nodeSize + 1);
    expect([from, to]).toEqual([doc.child(0).nodeSize, doc.content.size]);
  });

  it('stays inside a list item (after its paragraph), and skip steps over earlier images', () => {
    const doc = docOf('- one item\n\n  continued\n- two\n');
    const pos = posIn(doc, 'one', 1);
    const first = imageInsertRange(doc, pos);
    expect(doc.resolve(first.from).parent.type.name).toBe('listItem');
    const second = imageInsertRange(doc, pos, 1);
    expect(second.from).toBeGreaterThan(first.from);
  });

  it('inserts at a block boundary as given', () => {
    const doc = docOf('a\n\nb\n');
    expect(imageInsertRange(doc, doc.child(0).nodeSize)).toEqual({ from: doc.child(0).nodeSize, to: doc.child(0).nodeSize });
  });
});
