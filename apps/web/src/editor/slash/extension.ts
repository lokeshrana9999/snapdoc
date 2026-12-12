/**
 * Slash menu behaviour: typing `/` at the start of a block (or after a space) opens the menu,
 * further typing filters it, arrows move, Enter or Tab runs the highlighted row, Esc closes.
 * The plugin only tracks state and keys; `SlashMenu.tsx` draws the rows.
 */
import { Extension } from '@tiptap/core';
import { Plugin, type EditorState, type Transaction } from '@tiptap/pm/state';
import { filterCommands, runSlashCommand, slashCommands, type SlashCommand, type SlashContext } from './commands';
import { applySlash, canOpenAt, slashKey, type SlashMeta, type SlashState } from './state';

type Dispatch = (tr: Transaction) => void;

/** The plugin alone, so tests can drive it on a plain EditorState. */
export function createSlashPlugin(
  run: (command: SlashCommand, range: { from: number; to: number }) => void,
  aiOn: () => boolean = () => false,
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
        if (!s || event.isComposing) return false;
        const items = filterCommands(s.query, slashCommands, { state: view.state, from: s.from, to: view.state.selection.head, ai: aiOn() });
        const dispatch = view.dispatch.bind(view);
        switch (event.key) {
          case 'ArrowDown':
          case 'ArrowUp': {
            if (!items.length) return false;
            const step = event.key === 'ArrowDown' ? 1 : -1;
            meta(view.state, dispatch, { index: (s.index + step + items.length) % items.length });
            return true;
          }
          case 'Enter':
          case 'Tab': {
            const command = items[Math.min(s.index, items.length - 1)];
            if (!command) {
              meta(view.state, dispatch, { close: true });
              return false;
            }
            run(command, { from: s.from, to: view.state.selection.head });
            return true;
          }
          case 'Escape':
            meta(view.state, dispatch, { close: true });
            return true;
          default:
            return false;
        }
      },
    },
  });
}

export interface SlashOptions extends SlashContext {
  /** Whether inline AI is available right now (read on every key, so it follows the status). */
  aiAvailable(): boolean;
}

export const SlashCommands = Extension.create<SlashOptions>({
  name: 'slashCommands',
  // Before list and code keymaps: while the menu is open, Enter picks a row.
  priority: 1000,
  addOptions() {
    return { pickImage: () => undefined, openFlow: () => undefined, aiAvailable: () => false };
  },
  addProseMirrorPlugins() {
    const { editor, options } = this;
    return [createSlashPlugin((command, range) => runSlashCommand(editor, command, range, options), () => options.aiAvailable())];
  },
});
