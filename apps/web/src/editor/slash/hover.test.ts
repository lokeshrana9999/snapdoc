// @vitest-environment node
/** Mouse hover in the slash menu: no transaction, but Enter and the arrows still follow it. */
import { describe, expect, it, vi } from 'vitest';
import { EditorState, TextSelection, type Transaction } from '@tiptap/pm/state';
import { docOf, rangeOf } from '../ai/testing';
import { filterCommands, slashCommands, type SlashCommand } from './commands';
import { createSlashPlugin } from './extension';
import { activeIndex, createSlashHover } from './hover';
import { applySlash, slashKey } from './state';

function setup() {
  const hover = createSlashHover();
  const ran: SlashCommand[] = [];
  const plugin = createSlashPlugin((command) => ran.push(command), () => false, hover);
  const doc = docOf('A\n');
  const caret = rangeOf(doc, 'A')[1];
  const dispatched: Transaction[] = [];
  const h = {
    hover,
    ran,
    plugin,
    dispatched,
    state: EditorState.create({ doc, selection: TextSelection.create(doc, caret), plugins: [plugin] }),
    dispatch(tr: Transaction) {
      dispatched.push(tr);
      h.state = h.state.apply(tr);
    },
    type(text: string) {
      for (const ch of text) {
        const { from, to } = h.state.selection;
        const view = { state: h.state, editable: true, dispatch: h.dispatch };
        const handled = plugin.props.handleTextInput!.call(plugin, view as never, from, to, ch, () => h.state.tr);
        if (!handled) h.dispatch(h.state.tr.insertText(ch, from, to));
      }
    },
    key(key: string) {
      const view = { state: h.state, dispatch: h.dispatch };
      return Boolean(plugin.props.handleKeyDown!.call(plugin, view as never, { key, isComposing: false } as KeyboardEvent));
    },
    /** What ProseMirror does after every state update. */
    viewUpdate() {
      plugin.spec.view!({} as never).update!({ state: h.state } as never, h.state);
    },
  };
  return h;
}

const ids = (h: ReturnType<typeof setup>) => {
  const s = slashKey.getState(h.state)!;
  return filterCommands(s.query, slashCommands, { state: h.state, from: s.from, to: h.state.selection.head, ai: false }).map((c) => c.id);
};

describe('slash hover', () => {
  it('hovering rows dispatches nothing and leaves the editor state alone', () => {
    const h = setup();
    h.type(' /');
    const before = h.state;
    const count = h.dispatched.length;
    const s = slashKey.getState(h.state)!;
    for (let i = 0; i < 12; i++) h.hover.set({ from: s.from, query: s.query, index: i });
    expect(h.dispatched.length).toBe(count);
    expect(h.state).toBe(before);
    expect(slashKey.getState(h.state)).toBe(s);
  });

  it('notifies the menu, once per change', () => {
    const hover = createSlashHover();
    const listener = vi.fn();
    const off = hover.subscribe(listener);
    hover.set({ from: 1, query: '', index: 2 });
    hover.set({ from: 1, query: '', index: 2 });
    hover.set({ from: 1, query: '', index: 3 });
    hover.set(null);
    hover.set(null);
    expect(listener).toHaveBeenCalledTimes(3);
    off();
    hover.set({ from: 1, query: '', index: 1 });
    expect(listener).toHaveBeenCalledTimes(3);
  });

  it('Enter runs the hovered row, not the one the keyboard left highlighted', () => {
    const h = setup();
    h.type(' /');
    const s = slashKey.getState(h.state)!;
    h.hover.set({ from: s.from, query: s.query, index: 3 });
    expect(h.key('Enter')).toBe(true);
    expect(h.ran.map((c) => c.id)).toEqual([ids(h)[3]]);
    expect(h.hover.get()).toBeNull();
  });

  it('an arrow moves on from the hovered row and takes over the highlight', () => {
    const h = setup();
    h.type(' /');
    const s = slashKey.getState(h.state)!;
    h.hover.set({ from: s.from, query: s.query, index: 4 });
    const count = h.dispatched.length;
    h.key('ArrowDown');
    expect(slashKey.getState(h.state)?.index).toBe(5);
    expect(h.dispatched.length).toBe(count + 1); // the keyboard still uses the plugin meta
    expect(h.hover.get()).toBeNull();
    h.hover.set({ from: s.from, query: s.query, index: 0 });
    h.key('ArrowUp');
    expect(slashKey.getState(h.state)?.index).toBe(ids(h).length - 1); // wraps from the hovered first row
  });

  it('a hover from another query is ignored, and the view forgets it when the query moves or the menu closes', () => {
    const h = setup();
    h.type(' /');
    const s = slashKey.getState(h.state)!;
    h.hover.set({ from: s.from, query: s.query, index: 3 });
    h.type('t');
    h.viewUpdate();
    expect(h.hover.get()).toBeNull();
    // Even if it is still set, a hover for another query does not count.
    const t = slashKey.getState(h.state)!;
    expect(activeIndex(t, { from: s.from, query: '', index: 3 })).toBe(t.index);
    expect(activeIndex(t, { from: t.from, query: t.query, index: 1 })).toBe(1);
    h.hover.set({ from: t.from, query: t.query, index: 1 });
    h.key('Escape');
    h.viewUpdate();
    expect(slashKey.getState(h.state)).toBeNull();
    expect(h.hover.get()).toBeNull();
  });

  it('keys the menu does not use are ignored without filtering the rows', () => {
    const h = setup();
    h.type(' /');
    const count = h.dispatched.length;
    for (const key of ['a', 'Shift', 'Backspace', 'ArrowLeft', 'Control']) expect(h.key(key)).toBe(false);
    expect(h.dispatched.length).toBe(count);
    expect(slashKey.getState(h.state)?.index).toBe(0);
  });
});

describe('slash state on transactions that change nothing it reads', () => {
  it('returns the very same state object for a metadata-only or stored-marks transaction', () => {
    const h = setup();
    h.type(' /ta');
    const s = slashKey.getState(h.state)!;
    const unrelated = h.state.tr.setMeta('somethingElse', { index: 9 });
    expect(applySlash(unrelated, s, h.state)).toBe(s);
    h.dispatch(h.state.tr.setMeta('uploadPlaceholders', { remove: {} }));
    expect(slashKey.getState(h.state)).toBe(s);
    h.dispatch(h.state.tr.setStoredMarks([]));
    expect(slashKey.getState(h.state)).toBe(s);
  });

  it('still follows the highlight meta, a moved caret, typing and Esc', () => {
    const h = setup();
    h.type(' /ta');
    h.dispatch(h.state.tr.setMeta(slashKey, { index: 1 }));
    expect(slashKey.getState(h.state)).toMatchObject({ query: 'ta', index: 1 });
    h.type('b');
    expect(slashKey.getState(h.state)).toMatchObject({ query: 'tab', index: 0 });
    h.dispatch(h.state.tr.setSelection(TextSelection.create(h.state.doc, 1)));
    expect(slashKey.getState(h.state)).toBeNull();
  });
});
