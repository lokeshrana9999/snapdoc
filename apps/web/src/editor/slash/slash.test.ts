// @vitest-environment node
/** Slash menu state and filtering, on a plain EditorState with the real schema (no DOM). */
import { describe, expect, it } from 'vitest';
import { EditorState, TextSelection, type Transaction } from '@tiptap/pm/state';
import { docOf, rangeOf } from '../ai/testing';
import { filterCommands, slashCommands, type SlashCommand } from './commands';
import { createSlashPlugin } from './extension';
import { canOpenAt, slashKey } from './state';

interface Harness {
  state: EditorState;
  ran: { command: SlashCommand; range: { from: number; to: number } }[];
  /** Simulates typing `text` at the caret through the plugin's handleTextInput, like the view does. */
  type(text: string): void;
  key(key: string): boolean;
  caretTo(pos: number): void;
}

function harness(md: string, caretAfter: string): Harness {
  const ran: Harness['ran'] = [];
  const plugin = createSlashPlugin((command, range) => ran.push({ command, range }));
  const doc = docOf(md);
  const caret = rangeOf(doc, caretAfter)[1];
  const h: Harness = {
    state: EditorState.create({ doc, selection: TextSelection.create(doc, caret), plugins: [plugin] }),
    ran,
    type(text) {
      for (const ch of text) {
        const { from, to } = h.state.selection;
        const view = { state: h.state, editable: true, dispatch: (tr: Transaction) => (h.state = h.state.apply(tr)) };
        const handled = plugin.props.handleTextInput!.call(plugin, view as never, from, to, ch, () => h.state.tr);
        if (!handled) h.state = h.state.apply(h.state.tr.insertText(ch, from, to));
      }
    },
    key(key) {
      const view = { state: h.state, dispatch: (tr: Transaction) => (h.state = h.state.apply(tr)) };
      view.dispatch = view.dispatch.bind(view);
      return Boolean(plugin.props.handleKeyDown!.call(plugin, view as never, { key, isComposing: false } as KeyboardEvent));
    },
    caretTo(pos) {
      h.state = h.state.apply(h.state.tr.setSelection(TextSelection.create(h.state.doc, pos)));
    },
  };
  return h;
}

const open = (h: Harness) => slashKey.getState(h.state);

describe('slash menu state', () => {
  it('opens on / at the start of an empty paragraph and follows the query', () => {
    const h = harness('Intro.\n\nx\n', 'x');
    // Make an empty paragraph: delete the x.
    h.state = h.state.apply(h.state.tr.delete(h.state.selection.from - 1, h.state.selection.from));
    h.type('/');
    expect(open(h)).toMatchObject({ query: '', index: 0 });
    h.type('hea');
    expect(open(h)).toMatchObject({ query: 'hea' });
  });

  it('opens after a space but not inside a word or a URL', () => {
    const h = harness('Say hi\n', 'Say hi');
    h.type(' /');
    expect(open(h)).not.toBeNull();
    const w = harness('and\n', 'and');
    w.type('/or');
    expect(open(w)).toBeNull();
  });

  it('never opens in a code block', () => {
    const h = harness('```js\nconst a = 1;\n```\n', 'const a = 1;');
    expect(canOpenAt(h.state, h.state.selection.from)).toBe(false);
    h.type(' /');
    expect(open(h)).toBeNull();
  });

  it('closes on whitespace, on Esc, and when the caret leaves the run', () => {
    const a = harness('A\n', 'A');
    a.type(' /h ');
    expect(open(a)).toBeNull();
    const b = harness('A\n', 'A');
    b.type(' /h');
    expect(b.key('Escape')).toBe(true);
    expect(open(b)).toBeNull();
    b.type('2');
    expect(open(b)).toBeNull(); // typing after Esc does not reopen
    const c = harness('A\n', 'A');
    c.type(' /h');
    c.caretTo(1);
    expect(open(c)).toBeNull();
  });

  it('moves the highlight with the arrows (wrapping) and resets it when the query changes', () => {
    const h = harness('A\n', 'A');
    h.type(' /');
    h.key('ArrowDown');
    h.key('ArrowDown');
    expect(open(h)?.index).toBe(2);
    h.key('ArrowUp');
    h.key('ArrowUp');
    h.key('ArrowUp');
    expect(open(h)?.index).toBe(slashCommands.length - 1);
    h.type('t');
    expect(open(h)?.index).toBe(0);
  });

  it('Enter runs the highlighted command with the /query range', () => {
    const h = harness('A\n', 'A');
    h.type(' /tab');
    const from = open(h)!.from;
    expect(h.key('Enter')).toBe(true);
    expect(h.ran).toHaveLength(1);
    expect(h.ran[0]!.command.id).toBe('table');
    expect(h.ran[0]!.range).toEqual({ from, to: from + 4 });
  });

  it('Enter with no match closes the menu and lets Enter through', () => {
    const h = harness('A\n', 'A');
    h.type(' /zzz');
    expect(h.key('Enter')).toBe(false);
    expect(open(h)).toBeNull();
    expect(h.ran).toHaveLength(0);
  });

  it('keys pass through when the menu is closed', () => {
    const h = harness('A\n', 'A');
    expect(h.key('Enter')).toBe(false);
    expect(h.key('ArrowDown')).toBe(false);
  });
});

describe('filterCommands', () => {
  const ids = (q: string) => filterCommands(q).map((c) => c.id);
  it('lists everything for an empty query', () => {
    expect(ids('')).toEqual(slashCommands.map((c) => c.id));
  });
  it('ranks label prefixes first, then words and keywords', () => {
    expect(ids('h')[0]).toBe('h1');
    expect(ids('head')).toEqual(['h1', 'h2', 'h3']);
    expect(ids('list')).toEqual(['bullet', 'ordered', 'task']);
    expect(ids('todo')).toEqual(['task']);
    expect(ids('TABLE')).toEqual(['table']);
    expect(ids('hr')).toEqual(['divider']);
  });
  it('returns nothing for an unknown word', () => {
    expect(ids('zzz')).toEqual([]);
  });
});
