// @vitest-environment node
import { describe, expect, it, vi } from 'vitest';
import { EditorState, TextSelection, type Transaction } from '@tiptap/pm/state';
import { Fragment, Slice } from '@tiptap/pm/model';
import { docOf, schema } from '../ai/testing';
import { headingsOf } from './headings';
import { createOutline, touchesOutline, updateOutline, type OutlineSnapshot } from './outlineModel';

const MD = '# Intro\n\nOpening words.\n\n## Setup\n\n![a](./images/one.png)\n\nSome text.\n\n## Run\n\nMore text.\n\n## Done\n\nBye.\n';

/** A counting stand-in for headingsOf, so a test can say how many document walks happened. */
function counted() {
  const walk = vi.fn(headingsOf);
  return walk;
}

/** Apply `edit` to the state and bring the snapshot along, like the editor's transaction event does. */
function step(state: EditorState, snap: OutlineSnapshot, edit: (tr: Transaction) => Transaction, walk = headingsOf) {
  const tr = edit(state.tr);
  const next = state.apply(tr);
  return { state: next, snap: updateOutline(snap, [tr], next.doc, walk) };
}

const textStart = (state: EditorState, needle: string): number => {
  let at = -1;
  state.doc.descendants((n, pos) => {
    if (at < 0 && n.isText && n.text!.includes(needle)) at = pos + n.text!.indexOf(needle);
    return at < 0;
  });
  if (at < 0) throw new Error(`no text ${needle}`);
  return at;
};

const view = (snap: OutlineSnapshot) => snap.rows.map((r, i) => ({ text: r.text, level: r.level, image: r.image, pos: snap.positions[i] }));
const fresh = (doc: EditorState['doc']) => headingsOf(doc).map((e) => ({ text: e.text, level: e.level, image: e.image, pos: e.pos }));

describe('createOutline', () => {
  it('has one row per heading with distinct ids and the positions of the headings', () => {
    const snap = createOutline(docOf(MD));
    expect(snap.rows.map((r) => r.text)).toEqual(['Intro', 'Setup', 'Run', 'Done']);
    expect(new Set(snap.rows.map((r) => r.id)).size).toBe(4);
    expect(snap.rows[1]!.image).toBe('./images/one.png');
    expect(view(snap)).toEqual(fresh(snap.doc));
  });
});

describe('updateOutline: transactions that cannot change the outline', () => {
  it('a selection-only transaction never walks the document and returns the same snapshot', () => {
    const walk = counted();
    const state = EditorState.create({ doc: docOf(MD) });
    const snap = createOutline(state.doc, walk);
    expect(walk).toHaveBeenCalledTimes(1);
    const r = step(state, snap, (tr) => tr.setSelection(TextSelection.create(state.doc, textStart(state, 'Some text'))), walk);
    expect(r.snap).toBe(snap);
    const r2 = step(r.state, r.snap, (tr) => tr.setMeta('anything', true).setSelection(TextSelection.create(r.state.doc, 3)), walk);
    expect(r2.snap).toBe(snap);
    expect(walk).toHaveBeenCalledTimes(1);
  });

  it('typing above the headings keeps every row object and id, maps the positions, and walks nothing', () => {
    const walk = counted();
    let state = EditorState.create({ doc: docOf(MD) });
    let snap = createOutline(state.doc, walk);
    const rows = snap.rows;
    for (const ch of 'typing above the headings') {
      ({ state, snap } = step(state, snap, (tr) => tr.insertText(ch, textStart(state, 'Opening words')), walk));
    }
    expect(walk).toHaveBeenCalledTimes(1); // the initial build only
    expect(snap.rows).toBe(rows); // same array: React sees no change at all
    expect(view(snap)).toEqual(fresh(state.doc)); // and the positions moved with the text
    expect(snap.positions[1]).toBeGreaterThan(createOutline(docOf(MD)).positions[1]!);
  });

  it('typing and deleting in a body paragraph under a heading with an image changes nothing but positions', () => {
    const walk = counted();
    let state = EditorState.create({ doc: docOf(MD) });
    let snap = createOutline(state.doc, walk);
    ({ state, snap } = step(state, snap, (tr) => tr.insertText('more ', textStart(state, 'Some text')), walk));
    ({ state, snap } = step(state, snap, (tr) => tr.delete(textStart(state, 'more '), textStart(state, 'more ') + 5), walk));
    ({ state, snap } = step(state, snap, (tr) => tr.addMark(textStart(state, 'Some'), textStart(state, 'Some') + 4, schema.marks.bold!.create()), walk));
    expect(walk).toHaveBeenCalledTimes(1);
    expect(view(snap)).toEqual(fresh(state.doc));
  });
});

describe('updateOutline: transactions that can change the outline', () => {
  it('editing heading text re-walks once, keeps the row id, and replaces only that row', () => {
    const walk = counted();
    let state = EditorState.create({ doc: docOf(MD) });
    let snap = createOutline(state.doc, walk);
    const before = snap.rows;
    ({ state, snap } = step(state, snap, (tr) => tr.insertText('ing', textStart(state, 'Setup') + 5), walk));
    expect(walk).toHaveBeenCalledTimes(2);
    expect(snap.rows.map((r) => r.text)).toEqual(['Intro', 'Setuping', 'Run', 'Done']);
    expect(snap.rows.map((r) => r.id)).toEqual(before.map((r) => r.id));
    expect(snap.rows[0]).toBe(before[0]);
    expect(snap.rows[2]).toBe(before[2]);
    expect(snap.rows[1]).not.toBe(before[1]);
    expect(view(snap)).toEqual(fresh(state.doc));
  });

  it('inserting a heading gives it a new id and leaves the other rows as the same objects', () => {
    const walk = counted();
    let state = EditorState.create({ doc: docOf(MD) });
    let snap = createOutline(state.doc, walk);
    const before = snap.rows;
    const at = state.doc.child(0).nodeSize + state.doc.child(1).nodeSize; // before "## Setup"
    ({ state, snap } = step(state, snap, (tr) => tr.insert(at, schema.nodes.heading!.create({ level: 2 }, schema.text('Fresh'))), walk));
    expect(snap.rows.map((r) => r.text)).toEqual(['Intro', 'Fresh', 'Setup', 'Run', 'Done']);
    expect(snap.rows[0]).toBe(before[0]);
    expect(snap.rows.slice(2)).toEqual(before.slice(1));
    snap.rows.slice(2).forEach((r, i) => expect(r).toBe(before[i + 1]));
    expect(new Set(snap.rows.map((r) => r.id)).size).toBe(5);
    expect(view(snap)).toEqual(fresh(state.doc));
  });

  it('deleting a heading drops its row and keeps the others', () => {
    let state = EditorState.create({ doc: docOf(MD) });
    let snap = createOutline(state.doc);
    const before = snap.rows;
    const run = headingsOf(state.doc)[2]!;
    ({ state, snap } = step(state, snap, (tr) => tr.delete(run.pos, run.pos + state.doc.nodeAt(run.pos)!.nodeSize)));
    expect(snap.rows.map((r) => r.text)).toEqual(['Intro', 'Setup', 'Done']);
    expect(snap.rows[0]).toBe(before[0]);
    expect(snap.rows[1]).toBe(before[1]);
    expect(snap.rows[2]).toBe(before[3]);
    expect(view(snap)).toEqual(fresh(state.doc));
  });

  it('adding or removing a screenshot under a heading updates that row', () => {
    let state = EditorState.create({ doc: docOf(MD) });
    let snap = createOutline(state.doc);
    const run = headingsOf(state.doc)[2]!;
    const at = run.pos + state.doc.nodeAt(run.pos)!.nodeSize;
    const img = schema.nodes.image!.create({ src: './images/two.png', alt: '' });
    ({ state, snap } = step(state, snap, (tr) => tr.insert(at, schema.nodes.paragraph!.create(null, img))));
    expect(snap.rows[2]!.image).toBe('./images/two.png');
    expect(view(snap)).toEqual(fresh(state.doc));
    const setup = headingsOf(state.doc)[1]!;
    ({ state, snap } = step(state, snap, (tr) => tr.delete(setup.pos + state.doc.nodeAt(setup.pos)!.nodeSize, run.pos)));
    expect(view(snap)).toEqual(fresh(state.doc));
  });

  it('re-walks when the transactions do not lead from the snapshot to the document', () => {
    const walk = counted();
    const a = EditorState.create({ doc: docOf(MD) });
    const snap = createOutline(a.doc, walk);
    const b = EditorState.create({ doc: docOf('# Other\n\nText.\n') });
    const out = updateOutline(snap, [], b.doc, walk);
    expect(walk).toHaveBeenCalledTimes(2);
    expect(out.rows.map((r) => r.text)).toEqual(['Other']);
  });

  it('wrapping a heading in a quote takes it out of the outline', () => {
    let state = EditorState.create({ doc: docOf(MD) });
    let snap = createOutline(state.doc);
    const setup = headingsOf(state.doc)[1]!;
    const end = setup.pos + state.doc.nodeAt(setup.pos)!.nodeSize;
    ({ state, snap } = step(state, snap, (tr) => tr.wrap(state.doc.resolve(setup.pos + 1).blockRange(state.doc.resolve(end - 1))!, [{ type: schema.nodes.blockquote! }])));
    expect(snap.rows.map((r) => r.text)).toEqual(['Intro', 'Run', 'Done']);
    expect(view(snap)).toEqual(fresh(state.doc));
  });
});

describe('touchesOutline', () => {
  const state = EditorState.create({ doc: docOf(MD) });
  it('is false for text in a paragraph and for marks, true inside a heading or for a pasted heading or image', () => {
    expect(touchesOutline(state.tr.insertText('x', textStart(state, 'Opening') + 2))).toBe(false);
    expect(touchesOutline(state.tr.addMark(textStart(state, 'Opening'), textStart(state, 'Opening') + 3, schema.marks.bold!.create()))).toBe(false);
    expect(touchesOutline(state.tr.insertText('x', textStart(state, 'Setup') + 2))).toBe(true);
    const pasted = new Slice(Fragment.from(schema.nodes.heading!.create({ level: 1 }, schema.text('H'))), 0, 0);
    expect(touchesOutline(state.tr.replace(1, 1, pasted))).toBe(true);
    expect(touchesOutline(state.tr.setNodeMarkup(0, schema.nodes.heading!, { level: 3 }))).toBe(true);
  });
});

describe('updateOutline against a fresh walk', () => {
  it('stays equal to headingsOf over a long run of random edits', () => {
    let seed = 20261213;
    const rnd = (n: number) => {
      seed = (seed * 1103515245 + 12345) & 0x7fffffff;
      return seed % n;
    };
    const walk = counted();
    let state = EditorState.create({ doc: docOf(MD) });
    let snap = createOutline(state.doc, walk);
    let applied = 0;
    for (let i = 0; i < 400; i++) {
      const size = state.doc.content.size;
      const kind = rnd(7);
      const edit = (tr: Transaction): Transaction => {
        const a = 1 + rnd(Math.max(1, size - 1));
        const $a = tr.doc.resolve(Math.min(a, size));
        switch (kind) {
          case 0:
          case 1:
            return $a.parent.inlineContent ? tr.insertText('ab', $a.pos) : tr;
          case 2: {
            const b = Math.min(size, $a.pos + 1 + rnd(30));
            return b > $a.pos && tr.doc.resolve(b).sameParent($a) ? tr.delete($a.pos, b) : tr;
          }
          case 3:
            return tr.insert($a.before($a.depth || 1), schema.nodes.heading!.create({ level: 1 + rnd(3) }, schema.text(`H${i}`)));
          case 4:
            return tr.insert($a.before($a.depth || 1), schema.nodes.paragraph!.create(null, schema.nodes.image!.create({ src: `./images/${i}.png`, alt: '' })));
          case 5: {
            const top = $a.before(1);
            return tr.delete(top, top + tr.doc.nodeAt(top)!.nodeSize);
          }
          default:
            return tr.setBlockType($a.pos, $a.pos, $a.parent.type === schema.nodes.heading ? schema.nodes.paragraph! : schema.nodes.heading!, { level: 2 });
        }
      };
      try {
        ({ state, snap } = step(state, snap, edit, walk));
      } catch {
        continue; // an edit the schema refuses is not an outline matter
      }
      applied++;
      expect(view(snap), `after edit ${i} (kind ${kind})`).toEqual(fresh(state.doc));
      expect(new Set(snap.rows.map((r) => r.id)).size).toBe(snap.rows.length);
    }
    // Both paths ran: some edits re-walked, plenty only mapped positions.
    expect(applied).toBeGreaterThan(200);
    expect(walk.mock.calls.length).toBeGreaterThan(20);
    expect(walk.mock.calls.length).toBeLessThan(applied);
  });
});
