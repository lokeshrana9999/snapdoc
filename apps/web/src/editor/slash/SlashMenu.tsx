import { memo, useEffect, useMemo, useRef, useSyncExternalStore } from 'react';
import type { Editor } from '@tiptap/core';
import { useEditorState } from '@tiptap/react';
import { filterCommands, runSlashCommand, slashCommands } from './commands';
import type { SlashOptions } from './extension';
import { activeIndex } from './hover';
import { Icon } from '../../shell/Icon';
import { preloadFlowInsert } from '../flow/loadFlowEditing';
import { slashKey } from './state';
import './slash.css';

const MENU_WIDTH = 280;
const MENU_MAX_HEIGHT = 320;

/**
 * The rows for an open slash menu, under the `/` (above it when there is no room below).
 * Hovering a row only changes `ctx.hover` (React state of this menu), never the editor: no
 * ProseMirror transaction, no editor-state subscriber runs for a mouse move.
 */
function SlashMenuView({ editor, ctx }: { editor: Editor; ctx: SlashOptions }) {
  const state = useEditorState({ editor, selector: ({ editor: e }) => slashKey.getState(e.state) ?? null });
  const hover = useSyncExternalStore(ctx.hover.subscribe, ctx.hover.get);
  const listRef = useRef<HTMLDivElement>(null);
  /** Set by a mouse hover, so the effect below does not scroll the row the pointer is already on. */
  const hovered = useRef(false);
  const index = state ? activeIndex(state, hover) : 0;
  // The `/flow` chooser is a separate chunk: fetch it as soon as the menu opens, before a command is picked.
  const menuOpen = state !== null;
  useEffect(() => {
    if (menuOpen) preloadFlowInsert();
  }, [menuOpen]);
  useEffect(() => {
    if (hovered.current) {
      hovered.current = false;
      return;
    }
    listRef.current?.querySelector<HTMLElement>(`[data-index="${index}"]`)?.scrollIntoView({ block: 'nearest' });
  }, [index]);

  // The rows and where they go depend on the `/query`, the document and the caret, not on which
  // row is highlighted: a hover re-renders this component without redoing either.
  const doc = editor.isDestroyed ? null : editor.state.doc;
  const head = editor.isDestroyed ? 0 : editor.state.selection.head;
  const ai = editor.isEditable && ctx.aiAvailable();
  const shown = useMemo(() => {
    if (!state || editor.isDestroyed) return null;
    const items = filterCommands(state.query, slashCommands, { state: editor.state, from: state.from, to: head, ai });
    try {
      return { items, coords: editor.view.coordsAtPos(state.from) };
    } catch {
      return null;
    }
    // `doc` and `head` stand for editor.state, which this render reads through them.
  }, [editor, state, doc, head, ai]);
  if (!state || !shown) return null;

  const { items, coords } = shown;
  const below = coords.bottom + 6 + MENU_MAX_HEIGHT < window.innerHeight;
  const style = {
    left: Math.max(8, Math.min(coords.left, window.innerWidth - MENU_WIDTH - 8)),
    width: MENU_WIDTH,
    ...(below ? { top: coords.bottom + 6 } : { bottom: window.innerHeight - coords.top + 6 }),
  };
  const choose = (i: number) => {
    const command = items[i];
    if (command) {
      ctx.hover.set(null);
      runSlashCommand(editor, command, { from: state.from, to: editor.state.selection.head }, ctx);
    }
  };

  return (
    <div
      ref={listRef}
      role="listbox"
      aria-label="Insert block"
      data-testid="slash-menu"
      className="snap-pop slash-menu"
      style={{ ...style, maxHeight: MENU_MAX_HEIGHT }}
      // Keep focus (and the caret) in the document while clicking a row.
      onMouseDown={(e) => e.preventDefault()}
    >
      {items.length === 0 ? (
        <p className="t-meta slash-empty">{editor.isActive('table') && /^(ai|map|process|flow)$/i.test(state.query)
          ? 'Move outside the table to a new paragraph for AI or a process map.'
          : 'No matching blocks'}</p>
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
              className="slash-row"
              data-active={active ? 'true' : undefined}
              onMouseEnter={() => {
                if (active) return;
                hovered.current = true;
                ctx.hover.set({ from: state.from, query: state.query, index: i });
              }}
              onClick={() => choose(i)}
            >
              <Icon name={item.glyph} />
              <span className="slash-label">{item.label}</span>
              <span className="t-meta slash-hint">{item.hint}</span>
            </div>
          );
        })
      )}
    </div>
  );
}

export const SlashMenu = memo(SlashMenuView);
