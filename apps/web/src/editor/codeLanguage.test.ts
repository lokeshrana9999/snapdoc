// @vitest-environment node
/** The code-language label plugin, on a plain EditorState with the real schema (no DOM). */
import { describe, expect, it, vi } from 'vitest';
import { EditorState, TextSelection, type Transaction } from '@tiptap/pm/state';
import { Slice, Fragment } from '@tiptap/pm/model';
import { docOf } from './ai/testing';
import { buildCodeLanguageSet, codeLanguageKey, createCodeLanguagePlugin } from './codeLanguage';

const MD = [
  'Intro paragraph.',
  '',
  '```js',
  'const a = 1;',
  '```',
  '',
  'Middle text.',
  '',
  '- item one',
  '',
  '```py',
  'print(1)',
  '```',
  '',
  '```',
  'no language',
  '```',
  '',
  'Outro.',
  '',
].join('\n');

const stateOf = (md = MD): EditorState => {
  const doc = docOf(md);
  return EditorState.create({ doc, plugins: [createCodeLanguagePlugin()] });
};

/** What the label plugin currently draws, in document order. */
const labels = (state: EditorState) =>
  (codeLanguageKey.getState(state)?.find() ?? [])
    .map((d) => ({ from: d.from, to: d.to, language: (d as unknown as { type: { attrs: Record<string, string> } }).type.attrs['data-language'] }))
    .sort((a, b) => a.from - b.from);

/** What a from-scratch scan of the same document would draw. */
const expected = (state: EditorState) =>
  buildCodeLanguageSet(state.doc)
    .find()
    .map((d) => ({ from: d.from, to: d.to, language: (d as unknown as { type: { attrs: Record<string, string> } }).type.attrs['data-language'] }))
    .sort((a, b) => a.from - b.from);

function codeBlocks(state: EditorState): Array<{ pos: number; size: number; language: unknown }> {
  const found: Array<{ pos: number; size: number; language: unknown }> = [];
  state.doc.descendants((node, pos) => {
    if (node.type.name === 'codeBlock') found.push({ pos, size: node.nodeSize, language: node.attrs.language });
    return true;
  });
  return found;
}

const apply = (state: EditorState, tr: Transaction) => state.apply(tr);

describe('code language labels', () => {
  it('labels every fenced block that has a language, and no other', () => {
    const state = stateOf();
    const blocks = codeBlocks(state);
    expect(blocks).toHaveLength(3);
    expect(labels(state)).toEqual([
      { from: blocks[0]!.pos, to: blocks[0]!.pos + blocks[0]!.size, language: 'js' },
      { from: blocks[1]!.pos, to: blocks[1]!.pos + blocks[1]!.size, language: 'py' },
    ]);
  });

  it('keeps the data-language attribute the CSS reads', () => {
    const state = stateOf();
    const [first] = codeLanguageKey.getState(state)!.find();
    expect((first as unknown as { type: { attrs: Record<string, string> } }).type.attrs).toEqual({ 'data-language': 'js' });
  });

  it('does no scan on a selection-only transaction, and keeps the very same set', () => {
    let state = stateOf();
    const before = codeLanguageKey.getState(state);
    const nodesBetween = vi.spyOn(state.doc, 'nodesBetween');
    const descendants = vi.spyOn(state.doc, 'descendants');
    for (let pos = 1; pos < 40; pos++) {
      state = apply(state, state.tr.setSelection(TextSelection.create(state.doc, pos)));
    }
    // Metadata-only transactions too (slash highlight, upload placeholders, AI range).
    state = apply(state, state.tr.setMeta('anything', { index: 3 }));
    expect(nodesBetween).not.toHaveBeenCalled();
    expect(descendants).not.toHaveBeenCalled();
    expect(codeLanguageKey.getState(state)).toBe(before);
  });

  it('does no document-wide scan on a document edit (only the changed range)', () => {
    let state = stateOf();
    const descendants = vi.spyOn(state.doc, 'descendants');
    state = apply(state, state.tr.insertText('typed ', 3));
    expect(descendants).not.toHaveBeenCalled();
  });

  it('keeps its labels, shifted, when text is typed above the blocks', () => {
    let state = stateOf();
    for (const ch of 'hello') state = apply(state, state.tr.insertText(ch, 2));
    expect(labels(state)).toEqual(expected(state));
    expect(labels(state)).toHaveLength(2);
    expect(labels(state)[0]!.language).toBe('js');
  });

  it('keeps its labels when typing inside a code block', () => {
    let state = stateOf();
    const [first] = codeBlocks(state);
    state = apply(state, state.tr.insertText('xyz', first!.pos + 2));
    expect(labels(state)).toEqual(expected(state));
    expect(labels(state)).toHaveLength(2);
    expect(labels(state)[0]!.to).toBe(first!.pos + first!.size + 3);
  });

  it('follows a language change (node markup and attribute steps)', () => {
    let state = stateOf();
    const [first] = codeBlocks(state);
    state = apply(state, state.tr.setNodeMarkup(first!.pos, undefined, { ...state.doc.nodeAt(first!.pos)!.attrs, language: 'ts' }));
    expect(labels(state)).toEqual(expected(state));
    expect(labels(state)[0]!.language).toBe('ts');
    state = apply(state, state.tr.setNodeAttribute(first!.pos, 'language', 'rust'));
    expect(labels(state)).toEqual(expected(state));
    expect(labels(state)[0]!.language).toBe('rust');
    state = apply(state, state.tr.setNodeAttribute(first!.pos, 'language', null));
    expect(labels(state)).toEqual(expected(state));
    expect(labels(state)).toHaveLength(1);
  });

  it('gains a label when a block gets a language, and loses it when converted to a paragraph', () => {
    let state = stateOf();
    const blocks = codeBlocks(state);
    const plain = blocks[2]!;
    state = apply(state, state.tr.setNodeAttribute(plain.pos, 'language', 'sh'));
    expect(labels(state)).toEqual(expected(state));
    expect(labels(state)).toHaveLength(3);
    state = apply(state, state.tr.setBlockType(plain.pos + 1, plain.pos + 1, state.schema.nodes.paragraph!));
    expect(labels(state)).toEqual(expected(state));
    expect(labels(state)).toHaveLength(2);
    expect(codeBlocks(state)).toHaveLength(2);
  });

  it('turns a paragraph into a code block with a label, and back', () => {
    let state = stateOf('Alpha\n\nBeta\n');
    expect(labels(state)).toEqual([]);
    state = apply(state, state.tr.setBlockType(2, 2, state.schema.nodes.codeBlock!, { language: 'js' }));
    expect(labels(state)).toEqual(expected(state));
    expect(labels(state)).toHaveLength(1);
    state = apply(state, state.tr.setBlockType(2, 2, state.schema.nodes.paragraph!));
    expect(labels(state)).toEqual([]);
  });

  it('follows deleting, splitting, pasting and wrapping around labelled blocks', () => {
    let state = stateOf();
    // Delete the first code block.
    const [first] = codeBlocks(state);
    state = apply(state, state.tr.delete(first!.pos, first!.pos + first!.size));
    expect(labels(state)).toEqual(expected(state));
    expect(labels(state)).toHaveLength(1);
    // Paste a copy of the remaining labelled block above it.
    const second = codeBlocks(state)[0]!;
    const copy = state.doc.nodeAt(second.pos)!;
    state = apply(state, state.tr.replace(1, 1, new Slice(Fragment.from(copy), 0, 0)));
    expect(labels(state)).toEqual(expected(state));
    expect(labels(state)).toHaveLength(2);
    // Wrap a labelled block in a blockquote.
    const block = codeBlocks(state)[0]!;
    const { blockquote } = state.schema.nodes;
    const $from = state.doc.resolve(block.pos + 1);
    state = apply(state, state.tr.wrap($from.blockRange(state.doc.resolve(block.pos + 1))!, [{ type: blockquote! }]));
    expect(labels(state)).toEqual(expected(state));
    expect(labels(state)).toHaveLength(2);
    // Mark steps do nothing to labels.
    const bold = state.schema.marks.bold!;
    state = apply(state, state.tr.addMark(1, 8, bold.create()));
    expect(labels(state)).toEqual(expected(state));
  });

  it('agrees with a from-scratch scan across a long run of edits', () => {
    let state = stateOf();
    let seed = 7;
    const rand = (n: number) => {
      seed = (seed * 1103515245 + 12345) & 0x7fffffff;
      return seed % n;
    };
    for (let i = 0; i < 200; i++) {
      const size = state.doc.content.size;
      const at = 1 + rand(Math.max(1, size - 1));
      const $at = state.doc.resolve(at);
      let tr = state.tr;
      switch (rand(5)) {
        case 0:
          if ($at.parent.inlineContent) tr = tr.insertText('ab', at);
          break;
        case 1:
          if ($at.parent.inlineContent && at < size - 1) tr = tr.delete(at, Math.min(at + 1 + rand(3), size - 1));
          break;
        case 2:
          if ($at.parent.type.name === 'codeBlock') tr = tr.setNodeAttribute($at.before(), 'language', ['js', 'py', null][rand(3)]!);
          break;
        case 3:
          if ($at.parent.type.name === 'paragraph' && $at.depth === 1) tr = tr.setBlockType(at, at, state.schema.nodes.codeBlock!, { language: 'js' });
          else if ($at.parent.type.name === 'codeBlock') tr = tr.setBlockType(at, at, state.schema.nodes.paragraph!);
          break;
        default:
          if ($at.depth >= 1) tr = tr.split(at);
      }
      try {
        state = state.apply(tr);
      } catch {
        // An edit the schema refuses is not part of the test.
      }
      expect(labels(state)).toEqual(expected(state));
    }
  });
});
