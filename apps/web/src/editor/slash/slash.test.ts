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
    // In a text line the flow row (empty root lines only) is not offered, so the list is one shorter.
    expect(open(h)?.index).toBe(slashCommands.filter((c) => !c.available).length - 1);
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

/** A harness whose caret sits in an empty root paragraph between two text lines. */
function emptyLine(): Harness {
  const h = harness('Intro.\n\nx\n\nOutro.\n', 'x');
  h.state = h.state.apply(h.state.tr.delete(h.state.selection.from - 1, h.state.selection.from));
  return h;
}

describe('the flow row', () => {
  it('is offered on an empty root paragraph, by label and by alias', () => {
    const h = emptyLine();
    h.type('/');
    expect(open(h)).not.toBeNull();
    h.type('flo');
    const site = { state: h.state, from: open(h)!.from, to: h.state.selection.head };
    expect(filterCommands('flo', slashCommands, site).map((c) => c.id)).toEqual(['flow']);
    for (const alias of ['diagram', 'map', 'process', 'chart']) {
      expect(filterCommands(alias, slashCommands, site).map((c) => c.id)).toContain('flow');
    }
    expect(filterCommands('', slashCommands, site).map((c) => c.id)).toContain('flow');
  });

  it('has the row text the menu and e2e suite look for', () => {
    const flow = slashCommands.find((c) => c.id === 'flow')!;
    expect(flow).toMatchObject({ label: 'Flow', hint: 'Process map' });
    expect(flow.keywords).toEqual(['diagram', 'flow', 'map', 'process', 'chart']);
  });

  it('Enter on /flow runs it with the /query range, then the line is empty', () => {
    const h = emptyLine();
    h.type('/flow');
    const from = open(h)!.from;
    expect(h.key('Enter')).toBe(true);
    expect(h.ran).toHaveLength(1);
    expect(h.ran[0]!.command.id).toBe('flow');
    expect(h.ran[0]!.range).toEqual({ from, to: from + 5 });
  });

  it('the alias /diagram runs it too', () => {
    const h = emptyLine();
    h.type('/diagram');
    expect(h.key('Enter')).toBe(true);
    expect(h.ran[0]!.command.id).toBe('flow');
  });

  it('its after() hands the line position to the chooser', () => {
    const flow = slashCommands.find((c) => c.id === 'flow')!;
    const opened: number[] = [];
    flow.after!({ pickImage: () => undefined, openFlow: (pos) => opened.push(pos) }, 12);
    expect(opened).toEqual([12]);
  });

  it.each([
    ['a non-empty line', 'Say hi\n', 'Say hi'],
    ['a heading', '## Title\n', 'Title'],
    ['a bullet list', '- item\n', 'item'],
    ['a numbered list', '1. item\n', 'item'],
    ['a quote', '> quoted\n', 'quoted'],
    ['a table cell', '| a | b |\n| - | - |\n| c | d |\n', 'c'],
  ])('is filtered out in %s', (_name, md, after) => {
    const h = harness(md, after);
    h.type(' /flow');
    expect(open(h)).toMatchObject({ query: 'flow' });
    const site = { state: h.state, from: open(h)!.from, to: h.state.selection.head };
    expect(filterCommands('flow', slashCommands, site)).toEqual([]);
    expect(filterCommands('diagram', slashCommands, site)).toEqual([]);
    expect(filterCommands('', slashCommands, site).map((c) => c.id)).not.toContain('flow');
    expect(h.key('Enter')).toBe(false); // no match: the menu closes and Enter passes through
    expect(h.ran).toHaveLength(0);
  });

  it('is filtered out when the /query is in an empty list item', () => {
    const h = harness('- x\n', 'x');
    h.state = h.state.apply(h.state.tr.delete(h.state.selection.from - 1, h.state.selection.from));
    h.type('/flow');
    const site = { state: h.state, from: open(h)!.from, to: h.state.selection.head };
    expect(filterCommands('flow', slashCommands, site)).toEqual([]);
  });

  it('is filtered out when text follows the /query on the line', () => {
    const h = harness('x tail\n', 'x');
    h.state = h.state.apply(h.state.tr.delete(h.state.selection.from - 1, h.state.selection.from));
    h.type('/flow');
    const site = { state: h.state, from: open(h)!.from, to: h.state.selection.head };
    expect(filterCommands('flow', slashCommands, site)).toEqual([]);
  });

  it('without a site, filterCommands still lists every row', () => {
    expect(filterCommands('diagram').map((c) => c.id)).toEqual(['flow']);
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

describe('the Write with AI row', () => {
  const siteOf = (md: string, after: string, ai = true) => {
    const h = harness(md, after);
    h.type(' /ai');
    return { state: h.state, from: open(h)!.from, to: h.state.selection.head, ai };
  };
  const ids = (q: string, site: Parameters<typeof filterCommands>[2]) => filterCommands(q, slashCommands, site).map((c) => c.id);
  const PARA = 'Click the button to save the file.';

  it('matches only Write with AI after /ai and retires the transform aliases', () => {
    const site = siteOf(PARA, 'file.');
    expect(ids('ai', site)).toEqual(['ai-write']);
    for (const alias of ['claude', 'ask', 'rewrite', 'shorten', 'grammar', 'steps']) {
      expect(ids(alias, site)).not.toContain('ai-write');
    }
    expect(slashCommands.filter((c) => c.id.startsWith('ai-')).map((c) => c.label)).toEqual(['Write with AI']);
  });

  it('is hidden when AI is unavailable, even on an otherwise supported site', () => {
    expect(ids('ai', siteOf(PARA, 'file.', false))).toEqual([]);
  });

  it('is offered on an empty root paragraph and in the middle of plain prose', () => {
    const h = emptyLine();
    h.type('/ai');
    expect(ids('ai', { state: h.state, from: open(h)!.from, to: h.state.selection.head, ai: true })).toEqual(['ai-write']);
    expect(ids('ai', siteOf('Choose now.', 'Choose'))).toEqual(['ai-write']);
  });

  it('omits writing in headings, marked carets and list items', () => {
    for (const md of ['## Open Settings', 'See **Open Settings**', '- Open Settings']) {
      expect(ids('ai', siteOf(md, 'Settings'))).toEqual([]);
    }
    expect(ids('ai', siteOf('See [the docs](https://example.com) now.', 'now.'))).toEqual(['ai-write']);
  });

  it.each(['Enter', 'Tab'])('%s confirms the one row only when AI is on', (key) => {
    for (const on of [true, false]) {
      const ran: SlashCommand[] = [];
      const plugin = createSlashPlugin((command) => ran.push(command), () => on);
      const doc = docOf(PARA);
      const caret = rangeOf(doc, 'file.')[1];
      let state = EditorState.create({ doc, selection: TextSelection.create(doc, caret), plugins: [plugin] });
      state = state.apply(state.tr.insertText(' /').setMeta(slashKey, { open: caret + 1 }));
      state = state.apply(state.tr.insertText('ai'));
      const view = { state, editable: true, dispatch: (tr: Transaction) => (state = state.apply(tr)) };
      plugin.props.handleKeyDown!.call(plugin, view as never, { key, isComposing: false } as KeyboardEvent);
      expect(ran.map((c) => c.id)).toEqual(on ? ['ai-write'] : []);
    }
  });
});
