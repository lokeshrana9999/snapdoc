/**
 * Slash menu behaviour: typing `/` at the start of a block (or after a space) opens the menu,
 * further typing filters it, arrows move, Enter or Tab runs the highlighted row, Esc closes.
 * The plugin only tracks state and keys; `SlashMenu.tsx` draws the rows.
 */
import { Extension } from '@tiptap/core';
import { Plugin, type EditorState, type Transaction } from '@tiptap/pm/state';
import { filterCommands, runSlashCommand, slashCommands, type SlashCommand, type SlashContext } from './commands';
import { activeIndex, createSlashHover, type SlashHover } from './hover';
import { applySlash, canOpenAt, slashKey, type SlashMeta, type SlashState } from './state';

type Dispatch = (tr: Transaction) => void;

/** The keys the menu acts on while it is open; any other key is not its business. */
const MENU_KEYS = new Set(['ArrowDown', 'ArrowUp', 'Enter', 'Tab', 'Escape']);

/** The plugin alone, so tests can drive it on a plain EditorState. */
export function createSlashPlugin(
  run: (command: SlashCommand, range: { from: number; to: number }) => void,
  aiOn: () => boolean = () => false,
  hover: SlashHover = createSlashHover(),
): Plugin<SlashState | null> {
  const meta = (state: EditorState, dispatch: Dispatch, m: SlashMeta) => dispatch(state.tr.setMeta(slashKey, m));
  return new Plugin<SlashState | null>({
    key: slashKey,
    state: {
      init: () => null,
      apply: (tr, value, _old, next) => applySlash(tr, value, next),
    },
    props: {
      handleTextInput(view, from, to, text) {
        if (text !== '/' || !view.editable || !canOpenAt(view.state, from)) return false;
        view.dispatch(view.state.tr.insertText('/', from, to).setMeta(slashKey, { open: from } satisfies SlashMeta));
        return true;
      },
      handleKeyDown(view, event) {
        const s = slashKey.getState(view.state);
        if (!s || view.editable === false || event.isComposing || view.composing || !MENU_KEYS.has(event.key)) return false;
        const items = filterCommands(s.query, slashCommands, { state: view.state, from: s.from, to: view.state.selection.head, ai: aiOn() });
        const dispatch = view.dispatch.bind(view);
        // The row the menu shows as highlighted: the hovered one (not a transaction) or `index`.
        const current = activeIndex(s, hover.get());
        switch (event.key) {
          case 'ArrowDown':
          case 'ArrowUp': {
            if (!items.length) return false;
            const step = event.key === 'ArrowDown' ? 1 : -1;
            hover.set(null);
            meta(view.state, dispatch, { index: (current + step + items.length) % items.length });
            return true;
          }
          case 'Enter':
          case 'Tab': {
            const command = items[Math.min(current, items.length - 1)];
            hover.set(null);
            if (!command) {
              meta(view.state, dispatch, { close: true });
              return false;
            }
            run(command, { from: s.from, to: view.state.selection.head });
            return true;
          }
          case 'Escape':
            hover.set(null);
            meta(view.state, dispatch, { close: true });
            return true;
          default:
            return false;
        }
      },
    },
    // A hover belongs to one `/query`: when the menu closes or the query moves, forget it.
    view: () => ({
      update(view) {
        const s = slashKey.getState(view.state);
        const h = hover.get();
        if (h && (!s || s.from !== h.from || s.query !== h.query)) hover.set(null);
      },
    }),
  });
}

export interface SlashOptions extends SlashContext {
  /** Whether inline AI is available right now (read on every key, so it follows the status). */
  aiAvailable(): boolean;
  /** The hovered row: shared by the plugin (Enter and arrows) and the menu (drawing), outside ProseMirror. */
  hover: SlashHover;
}

export const SlashCommands = Extension.create<SlashOptions>({
  name: 'slashCommands',
  // Before list and code keymaps: while the menu is open, Enter picks a row.
  priority: 1000,
  addOptions() {
    return { pickImage: () => undefined, openFlow: () => undefined, aiAvailable: () => false, hover: createSlashHover() };
  },
  addProseMirrorPlugins() {
    const { editor, options } = this;
    return [createSlashPlugin((command, range) => runSlashCommand(editor, command, range, options), () => options.aiAvailable(), options.hover)];
  },
});
