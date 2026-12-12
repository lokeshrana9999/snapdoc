// @vitest-environment node
/** The one-pass toolbar flags against Tiptap's own `isActive`, on the real schema (no DOM). */
import { describe, expect, it } from 'vitest';
import { isActive } from '@tiptap/core';
import { AllSelection, EditorState, NodeSelection, TextSelection, type Selection } from '@tiptap/pm/state';
import { CellSelection } from '@tiptap/pm/tables';
import { docOf } from './ai/testing';
import { toolbarFlags, flagsEqual, NO_FLAGS, type ToolbarFlags } from './toolbarFlags';

const MD = [
  '# Title one',
  '',
  'Plain **bold text** and *italic text* and ~~struck~~ and `inline code` and [a link](https://example.com) end.',
  '',
  '## Second **bold heading**',
  '',
  '### Third',
  '',
  '- bullet one',
  '- bullet **two**',
  '',
  '1. first',
  '2. second',
  '',
  '- [ ] todo item',
  '- [x] done item',
  '',
  '> quoted *words* here',
  '',
  '```js',
  'const a = 1;',
  '```',
  '',
  '| a | b |',
  '| - | - |',
  '| **c** | d |',
  '',
  'Last paragraph with ***both*** marks.',
  '',
].join('\n');

/** The old toolbar selector: 14 `isActive` calls. */
function oracle(state: EditorState): ToolbarFlags {
  return {
    bold: isActive(state, 'bold'),
    italic: isActive(state, 'italic'),
    strike: isActive(state, 'strike'),
    code: isActive(state, 'code'),
    link: isActive(state, 'link'),
    h1: isActive(state, 'heading', { level: 1 }),
    h2: isActive(state, 'heading', { level: 2 }),
    h3: isActive(state, 'heading', { level: 3 }),
    bullet: isActive(state, 'bulletList'),
    ordered: isActive(state, 'orderedList'),
    task: isActive(state, 'taskList'),
    quote: isActive(state, 'blockquote'),
    codeBlock: isActive(state, 'codeBlock'),
    table: isActive(state, 'table'),
  };
}

const withSelection = (state: EditorState, selection: Selection) => state.apply(state.tr.setSelection(selection));

describe('toolbarFlags', () => {
  const doc = docOf(MD);
  const base = EditorState.create({ doc });
  const size = doc.content.size;

  it('the document under test exercises every flag somewhere', () => {
    const seen = new Set<string>();
    for (let a = 1; a < size; a++) {
      const $a = doc.resolve(a);
      if (!$a.parent.inlineContent) continue;
      const flags = oracle(withSelection(base, TextSelection.create(doc, a, Math.min(size - 1, a + 1))));
      for (const [key, on] of Object.entries(flags)) if (on) seen.add(key);
    }
    expect([...seen].sort()).toEqual(Object.keys(NO_FLAGS).sort());
  });

  it('matches isActive for every caret', () => {
    for (let pos = 1; pos < size; pos++) {
      if (!doc.resolve(pos).parent.inlineContent) continue;
      const state = withSelection(base, TextSelection.create(doc, pos));
      expect(toolbarFlags(state), `caret ${pos}`).toEqual(oracle(state));
    }
  });

  it('matches isActive for every text range', () => {
    const inline: number[] = [];
    for (let pos = 1; pos < size; pos++) if (doc.resolve(pos).parent.inlineContent) inline.push(pos);
    for (const a of inline) {
      for (const b of inline) {
        if (b <= a) continue;
        const state = withSelection(base, TextSelection.create(doc, a, b));
        const got = toolbarFlags(state);
        const want = oracle(state);
        if (!flagsEqual(got, want)) throw new Error(`range ${a}-${b}: got ${JSON.stringify(got)} want ${JSON.stringify(want)}`);
      }
    }
  });

  it('matches isActive for node selections, the whole document and cell selections', () => {
    doc.descendants((node, pos) => {
      if (NodeSelection.isSelectable(node)) {
        const state = withSelection(base, NodeSelection.create(doc, pos));
        expect(toolbarFlags(state), `node at ${pos}`).toEqual(oracle(state));
      }
      return true;
    });
    const all = withSelection(base, new AllSelection(doc));
    expect(toolbarFlags(all)).toEqual(oracle(all));
    const cellPos: number[] = [];
    doc.descendants((node, pos) => {
      if (node.type.name === 'tableCell' || node.type.name === 'tableHeader') cellPos.push(pos);
      return true;
    });
    expect(cellPos.length).toBe(4);
    for (const [a, b] of [[0, 0], [0, 1], [0, 3], [2, 3]] as const) {
      const cells = withSelection(base, CellSelection.create(doc, cellPos[a]!, cellPos[b]!));
      expect(toolbarFlags(cells), `cells ${a}-${b}`).toEqual(oracle(cells));
    }
  });

  it('reads stored marks at a caret', () => {
    const at = doc.resolve(3).pos;
    let state = withSelection(base, TextSelection.create(doc, at));
    state = state.apply(state.tr.setStoredMarks([doc.type.schema.marks.bold!.create()]));
    expect(toolbarFlags(state).bold).toBe(true);
    expect(toolbarFlags(state)).toEqual(oracle(state));
  });

  it('returns the same object when nothing a button shows has changed', () => {
    let state = withSelection(base, TextSelection.create(doc, 3));
    const first = toolbarFlags(state);
    // Typing in the same plain heading, a metadata-only transaction, and a caret move inside it.
    state = state.apply(state.tr.insertText('x', 3));
    expect(toolbarFlags(state, first)).toBe(first);
    state = state.apply(state.tr.setMeta('anything', 1));
    expect(toolbarFlags(state, first)).toBe(first);
    state = withSelection(state, TextSelection.create(state.doc, 5));
    expect(toolbarFlags(state, first)).toBe(first);
    // A caret in a different formatting context gives a new object.
    const bold = doc.resolve(0).pos + MD.indexOf('bold text') - 5;
    const moved = withSelection(base, TextSelection.create(doc, Math.min(size - 1, bold + 10)));
    expect(toolbarFlags(moved, first)).not.toBe(first);
  });

  it('flagsEqual compares every flag', () => {
    for (const key of Object.keys(NO_FLAGS) as Array<keyof ToolbarFlags>) {
      expect(flagsEqual(NO_FLAGS, { ...NO_FLAGS, [key]: true }), key).toBe(false);
    }
    expect(flagsEqual(NO_FLAGS, { ...NO_FLAGS })).toBe(true);
  });
});
