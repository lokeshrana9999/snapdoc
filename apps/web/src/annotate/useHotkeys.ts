/**
 * Keyboard shortcuts while the editor is open. Tool keys come from the registry
 * (`getToolByHotkey`) plus V (select) and C (crop). Ignored while typing in a text field.
 */
import { useEffect } from 'react';
import { getTool, getToolByHotkey } from '@snapdoc/annotate';
import { CROP, SELECT, type EditorStore } from './store';

/** Fields where keys mean text, not commands. Sliders, checkboxes and buttons do not count. */
export function isTextEntry(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  if (target.isContentEditable || target instanceof HTMLTextAreaElement || target instanceof HTMLSelectElement) return true;
  if (target instanceof HTMLInputElement) return !['range', 'checkbox', 'radio', 'button', 'submit', 'color'].includes(target.type);
  return false;
}

const NUDGE: Record<string, [number, number]> = {
  ArrowLeft: [-1, 0],
  ArrowRight: [1, 0],
  ArrowUp: [0, -1],
  ArrowDown: [0, 1],
};

export interface HotkeyActions {
  /** Escape with nothing left to cancel. */
  close(): void;
  /** Ctrl/Cmd+S. */
  save(): void;
}

export function useHotkeys(store: EditorStore, { close, save }: HotkeyActions): void {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.isComposing) return;
      const st = store.getState();
      const handled = () => {
        e.preventDefault();
        e.stopPropagation();
      };

      // Save works everywhere, also inside the text editor (the browser would open "Save page").
      if ((e.ctrlKey || e.metaKey) && !e.altKey && e.key.toLowerCase() === 's') {
        handled();
        save();
        return;
      }
      if (isTextEntry(e.target)) return;

      if (e.ctrlKey || e.metaKey) {
        const k = e.key.toLowerCase();
        if (k === 'z') (handled(), e.shiftKey ? st.redo() : st.undo());
        else if (k === 'y') (handled(), st.redo());
        return;
      }
      if (e.altKey) return;

      switch (e.key) {
        case 'Escape':
          // While editing text the textarea owns Escape; if it lost focus, leave the key alone.
          if (st.editing) return;
          handled();
          if (st.tool !== SELECT) st.setTool(SELECT);
          else if (st.selectedId) st.select(null);
          else close();
          return;
        case 'Delete':
        case 'Backspace':
          // Any focused input (a slider included) keeps these keys.
          if (e.target instanceof HTMLInputElement) return;
          if (st.tool === SELECT && st.selectedId) (handled(), st.removeItem(st.selectedId));
          return;
        case 'Enter':
          if (st.tool === CROP && !(e.target instanceof HTMLButtonElement)) (handled(), st.applyCrop());
          return;
      }

      const nudge = NUDGE[e.key];
      if (nudge && st.tool === SELECT && st.selectedId && !(e.target instanceof HTMLInputElement)) {
        const id = st.selectedId;
        const item = st.history.present.items.find((i) => i.id === id);
        const tool = item ? getTool(item.type) : undefined;
        if (item && tool) {
          handled();
          const step = e.shiftKey ? 10 : 1;
          st.updateItem(id, (it) => tool.translate(it, nudge[0] * step, nudge[1] * step), { coalesce: `nudge:${id}` });
        }
        return;
      }

      if (e.key.length === 1 && !e.shiftKey) {
        const k = e.key.toUpperCase();
        if (k === 'V') (handled(), st.setTool(SELECT));
        else if (k === 'C') (handled(), st.setTool(CROP));
        else {
          const tool = getToolByHotkey(k);
          if (tool) (handled(), st.setTool(tool.type));
        }
      }
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [store, close, save]);
}
