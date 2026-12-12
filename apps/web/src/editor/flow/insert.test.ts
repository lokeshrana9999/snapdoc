// @vitest-environment node
/** The `/flow` placeholder: add, remove and mapping through transactions, and the one-step insert. */
import { describe, expect, it } from 'vitest';
import { history, undo } from '@tiptap/pm/history';
import type { Node as PMNode } from '@tiptap/pm/model';
import { EditorState, TextSelection, type Transaction } from '@tiptap/pm/state';
import { blankGraph, serialize } from '@snapdoc/flow';
import { schema } from '../ai/testing';
import type { CommitTarget } from './commit';
import {
  MSG_LINE_GONE,
  addFlowPlaceholder,
  cancelPlaceholder,
  createFlowPlaceholderPlugin,
  flowPlaceholderPos,
  insertAtPlaceholder,
  removeFlowPlaceholder,
} from './insert';

const para = (text?: string) => schema.node('paragraph', null, text ? [schema.text(text)] : []);

/** `Intro`, an empty line, `Outro`; returns the doc and the position inside the empty paragraph. */
function threeLines(): { doc: PMNode; empty: number } {
  const doc = schema.node('doc', null, [para('Intro'), para(), para('Outro')]);
  return { doc, empty: para('Intro').nodeSize + 1 };
}

interface Harness extends CommitTarget {
  state: EditorState;
  apply(tr: Transaction): void;
  dispatched: number;
}

function harness(doc: PMNode): Harness {
  const h: Harness = {
    state: EditorState.create({ doc, plugins: [history(), createFlowPlaceholderPlugin()] }),
    dispatched: 0,
    apply(tr) {
      h.state = h.state.apply(tr);
    },
    dispatch(tr) {
      h.dispatched++;
      h.apply(tr);
    },
  };
  return h;
}

describe('flow placeholder plugin', () => {
  it('starts empty, adds at a position and removes without touching the document', () => {
    const { doc, empty } = threeLines();
    const h = harness(doc);
    expect(flowPlaceholderPos(h.state)).toBeNull();
    h.apply(addFlowPlaceholder(h.state, empty));
    expect(flowPlaceholderPos(h.state)).toBe(empty);
    h.apply(removeFlowPlaceholder(h.state));
    expect(flowPlaceholderPos(h.state)).toBeNull();
    expect(h.state.doc.eq(doc)).toBe(true);
  });

  it('moves with text typed before it and stays put for text typed after it', () => {
    const { doc, empty } = threeLines();
    const h = harness(doc);
    h.apply(addFlowPlaceholder(h.state, empty));
    h.apply(h.state.tr.insertText('Hello ', 1));
    expect(flowPlaceholderPos(h.state)).toBe(empty + 6);
    const outro = h.state.doc.content.size - 1;
    h.apply(h.state.tr.insertText('!', outro));
    expect(flowPlaceholderPos(h.state)).toBe(empty + 6);
    h.apply(h.state.tr.delete(1, 7));
    expect(flowPlaceholderPos(h.state)).toBe(empty);
  });

  it('keeps one placeholder: adding another moves it', () => {
    const { doc, empty } = threeLines();
    const h = harness(doc);
    h.apply(addFlowPlaceholder(h.state, empty));
    h.apply(addFlowPlaceholder(h.state, 1));
    expect(flowPlaceholderPos(h.state)).toBe(1);
    h.apply(removeFlowPlaceholder(h.state));
    expect(flowPlaceholderPos(h.state)).toBeNull();
  });

  it('drops the placeholder when its paragraph is deleted', () => {
    const { doc, empty } = threeLines();
    const h = harness(doc);
    h.apply(addFlowPlaceholder(h.state, empty));
    h.apply(h.state.tr.delete(empty - 1, empty + 1));
    expect(flowPlaceholderPos(h.state)).toBeNull();
  });

  it('is not in the way of the selection or the caret', () => {
    const { doc, empty } = threeLines();
    const h = harness(doc);
    h.apply(h.state.tr.setSelection(TextSelection.create(h.state.doc, empty)));
    h.apply(addFlowPlaceholder(h.state, empty));
    expect(h.state.selection.from).toBe(empty);
  });
});

describe('insertAtPlaceholder', () => {
  it('replaces the empty paragraph with a flow block as one undo step, and clears the placeholder', () => {
    const { doc, empty } = threeLines();
    const h = harness(doc);
    h.apply(addFlowPlaceholder(h.state, empty));
    const source = serialize(blankGraph());

    expect(insertAtPlaceholder(h, source)).toEqual({ ok: true });

    const kinds: string[] = [];
    h.state.doc.forEach((n) => kinds.push(n.type.name));
    expect(kinds).toEqual(['paragraph', 'flow', 'paragraph']);
    expect(h.state.doc.child(1).attrs.source).toBe(source);
    expect(flowPlaceholderPos(h.state)).toBeNull();

    undo(h.state, (tr) => h.apply(tr));
    expect(h.state.doc.eq(doc)).toBe(true);
  });

  it('refuses when the line was filled in: nothing changes, the placeholder stays', () => {
    const { doc, empty } = threeLines();
    const h = harness(doc);
    h.apply(addFlowPlaceholder(h.state, empty));
    h.apply(h.state.tr.insertText('typed', empty));
    const before = h.state.doc;
    const result = insertAtPlaceholder(h, serialize(blankGraph()));
    expect(result).toEqual({ ok: false, message: MSG_LINE_GONE });
    expect(h.state.doc.eq(before)).toBe(true);
    expect(flowPlaceholderPos(h.state)).not.toBeNull();
  });

  it('refuses when the line was deleted', () => {
    const { doc, empty } = threeLines();
    const h = harness(doc);
    h.apply(addFlowPlaceholder(h.state, empty));
    h.apply(h.state.tr.delete(empty - 1, empty + 1));
    const before = h.state.doc;
    const result = insertAtPlaceholder(h, serialize(blankGraph()));
    expect(result.ok).toBe(false);
    expect(h.state.doc.eq(before)).toBe(true);
  });

  it('refuses with no placeholder at all', () => {
    const { doc } = threeLines();
    const h = harness(doc);
    expect(insertAtPlaceholder(h, serialize(blankGraph()))).toEqual({ ok: false, message: MSG_LINE_GONE });
    expect(h.dispatched).toBe(0);
  });

  it('refuses an empty paragraph that is not at the root (a list item)', () => {
    const item = schema.node('listItem', null, [para()]);
    const doc = schema.node('doc', null, [schema.node('bulletList', null, [item]), para('After')]);
    const h = harness(doc);
    // Inside the item's paragraph: bulletList(1) > listItem(2) > paragraph(3) content starts at 3.
    h.apply(addFlowPlaceholder(h.state, 3));
    const result = insertAtPlaceholder(h, serialize(blankGraph()));
    expect(result.ok).toBe(false);
    expect(h.state.doc.eq(doc)).toBe(true);
  });

  it('still maps correctly after text is typed above while the chooser is open', () => {
    const { doc, empty } = threeLines();
    const h = harness(doc);
    h.apply(addFlowPlaceholder(h.state, empty));
    h.apply(h.state.tr.insertText('More. ', 1));
    expect(insertAtPlaceholder(h, serialize(blankGraph()))).toEqual({ ok: true });
    expect(h.state.doc.child(0).textContent).toBe('More. Intro');
    expect(h.state.doc.child(1).type.name).toBe('flow');
    expect(h.state.doc.child(2).textContent).toBe('Outro');
  });
});

describe('cancelPlaceholder', () => {
  it('removes the placeholder, reports its line and leaves every byte alone', () => {
    const { doc, empty } = threeLines();
    const h = harness(doc);
    h.apply(addFlowPlaceholder(h.state, empty));
    expect(cancelPlaceholder(h)).toBe(empty);
    expect(flowPlaceholderPos(h.state)).toBeNull();
    expect(h.state.doc.eq(doc)).toBe(true);
  });

  it('does nothing when there is no placeholder', () => {
    const { doc } = threeLines();
    const h = harness(doc);
    expect(cancelPlaceholder(h)).toBeNull();
    expect(h.dispatched).toBe(0);
  });
});
