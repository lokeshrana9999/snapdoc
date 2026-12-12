import { useEffect, useRef } from 'react';
import type { Editor } from '@tiptap/core';
import { useEditorState } from '@tiptap/react';
import { filterCommands, runSlashCommand, slashCommands, type SlashContext } from './commands';
import { slashKey, type SlashMeta } from './state';

const MENU_WIDTH = 280;
const MENU_MAX_HEIGHT = 320;

/** The rows for an open slash menu, under the `/` (above it when there is no room below). */
export function SlashMenu({ editor, ctx }: { editor: Editor; ctx: SlashContext }) {
  const state = useEditorState({ editor, selector: ({ editor: e }) => slashKey.getState(e.state) ?? null });
  const listRef = useRef<HTMLDivElement>(null);
  const index = state?.index ?? 0;
  useEffect(() => {
    listRef.current?.querySelector<HTMLElement>(`[data-index="${index}"]`)?.scrollIntoView({ block: 'nearest' });
  }, [index]);
  if (!state || editor.isDestroyed) return null;

  const items = filterCommands(state.query, slashCommands, { state: editor.state, from: state.from, to: editor.state.selection.head });
  let coords: { left: number; bottom: number; top: number };
  try {
    coords = editor.view.coordsAtPos(state.from);
  } catch {
    return null;
  }
  const below = coords.bottom + 6 + MENU_MAX_HEIGHT < window.innerHeight;
  const style = {
    left: Math.max(8, Math.min(coords.left, window.innerWidth - MENU_WIDTH - 8)),
    width: MENU_WIDTH,
    ...(below ? { top: coords.bottom + 6 } : { bottom: window.innerHeight - coords.top + 6 }),
  };
  const choose = (i: number) => {
    const command = items[i];
    if (command) runSlashCommand(editor, command, { from: state.from, to: editor.state.selection.head }, ctx);
  };

  return (
    <div
      ref={listRef}
      role="listbox"
      aria-label="Insert block"
      data-testid="slash-menu"
      className="snap-pop fixed z-40 overflow-y-auto p-1.5"
      style={{ ...style, maxHeight: MENU_MAX_HEIGHT }}
      // Keep focus (and the caret) in the document while clicking a row.
      onMouseDown={(e) => e.preventDefault()}
    >
      {items.length === 0 ? (
        <p className="px-3 py-2 text-sm" style={{ color: 'var(--ink-faint)' }}>No matching blocks</p>
      ) : (
        items.map((item, i) => {
          const active = i === Math.min(index, items.length - 1);
          return (
            <div
              key={item.id}
              role="option"
              aria-selected={active}
              data-index={i}
              data-command={item.id}
              className="flex cursor-pointer items-center gap-3 rounded-[var(--r-sm)] px-2 py-1.5"
              style={active ? { background: 'var(--accent-soft)' } : undefined}
              onMouseEnter={() => {
                if (!active) editor.view.dispatch(editor.state.tr.setMeta(slashKey, { index: i } satisfies SlashMeta));
              }}
              onClick={() => choose(i)}
            >
              <span
                className="grid h-8 w-8 shrink-0 place-content-center rounded-[var(--r-sm)] border text-[12px] font-semibold"
                style={{ borderColor: 'var(--line)', background: 'var(--paper)', color: active ? 'var(--accent)' : 'var(--ink-soft)' }}
                aria-hidden
              >
                {item.glyph}
              </span>
              <span className="min-w-0">
                <span className="block text-sm font-medium" style={{ color: 'var(--ink)' }}>{item.label}</span>
                <span className="block text-xs" style={{ color: 'var(--ink-faint)' }}>{item.hint}</span>
              </span>
            </div>
          );
        })
      )}
    </div>
  );
}
