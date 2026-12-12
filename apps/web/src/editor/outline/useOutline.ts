import { useCallback, useEffect, useRef, useState, type RefObject } from 'react';
import type { Editor } from '@tiptap/core';
import type { Transaction } from '@tiptap/pm/state';
import { TextSelection } from '@tiptap/pm/state';
import { perfNow, perfTime } from '../../perf';
import { activeIndex, activeLine, ascending } from './headings';
import { createOutline, updateOutline, type OutlineRow, type OutlineSnapshot } from './outlineModel';

export interface OutlineView {
  rows: OutlineRow[];
  /** Index of the row whose section crosses the active line, -1 above the first heading. */
  active: number;
  /** Put the caret at the end of the heading and scroll it to the top. Resolves the heading's position now. */
  jump(id: string): void;
}

/**
 * The outline's rows and the active row for one editor.
 *
 * - Rows come from the transaction stream (`outlineModel`): selection-only transactions do no work,
 *   a typing transaction below or above a heading only maps positions.
 * - The active row comes from cached heading offsets (document coordinates, measured once and again
 *   only after a resize, a row change, or the editor's content changing size) and a binary search on
 *   each scroll frame: no per-heading `getBoundingClientRect` while scrolling.
 * - Everything is bound once per editor: the listeners do not depend on the rows.
 *
 * Mount it only while the outline is on screen; unmounting stops all of it.
 */
export function useOutline(editor: Editor, scrollRef: RefObject<HTMLDivElement | null>): OutlineView {
  const snapRef = useRef<OutlineSnapshot | null>(null);
  snapRef.current ??= createOutline(editor.state.doc);
  const [rows, setRows] = useState(snapRef.current.rows);
  const [active, setActive] = useState(-1);

  // Set by the effect below; lets `jump` and the effect share one sync routine.
  const syncRef = useRef<() => OutlineSnapshot>(() => snapRef.current!);

  useEffect(() => {
    const scroller = scrollRef.current;
    let tops: number[] | null = null; // cached heading tops in scroller content coordinates; null = measure again
    let activeNow = -1;
    let frame = 0;

    const domOf = (pos: number): HTMLElement | null => {
      if (editor.isDestroyed) return null;
      const dom = editor.view.nodeDOM(pos);
      return dom instanceof HTMLElement ? dom : null;
    };
    let ro: ResizeObserver | null = null;
    let watchingDoc = false;
    /** Watch the document's size too (a screenshot loading or a map opening moves the headings below it). */
    const watchDoc = () => {
      if (watchingDoc || !ro || editor.isDestroyed) return; // isDestroyed is also true until the view is mounted
      ro.observe(editor.view.dom);
      watchingDoc = true;
    };
    const measure = (host: HTMLElement) => {
      const t0 = perfNow();
      watchDoc();
      const origin = host.getBoundingClientRect().top - host.scrollTop;
      tops = ascending(snapRef.current!.positions.map((pos) => (domOf(pos)?.getBoundingClientRect().top ?? NaN) - origin));
      if (editor.isDestroyed) tops = null; // the view is not there yet: nothing real was measured
      perfTime('outline:measure', perfNow() - t0);
    };
    const frameWork = () => {
      frame = 0;
      if (!scroller) return;
      if (tops === null) measure(scroller);
      const next = activeIndex(tops!, scroller.scrollTop + activeLine(scroller.clientHeight));
      if (next !== activeNow) {
        activeNow = next;
        setActive(next);
      }
    };
    const schedule = () => {
      if (!frame) frame = requestAnimationFrame(frameWork);
    };
    const invalidate = () => {
      tops = null;
      schedule();
    };

    /** Bring the snapshot up to the editor's current document and publish rows if they changed. */
    const sync = (trs: readonly Transaction[] = []): OutlineSnapshot => {
      const prev = snapRef.current!;
      const next = updateOutline(prev, trs, editor.state.doc);
      if (next === prev) return prev;
      snapRef.current = next;
      if (next.rows !== prev.rows) {
        setRows(next.rows);
        invalidate();
      } else {
        tops = null; // positions moved with the text: measure again on the next scroll or resize
      }
      return next;
    };
    syncRef.current = sync;

    const onTransaction = ({ transaction, appendedTransactions }: { transaction: Transaction; appendedTransactions: Transaction[] }) =>
      sync([transaction, ...appendedTransactions]);
    editor.on('transaction', onTransaction);
    sync();

    const unbind: Array<() => void> = [];
    if (scroller) {
      scroller.addEventListener('scroll', schedule, { passive: true });
      window.addEventListener('resize', invalidate);
      unbind.push(() => scroller.removeEventListener('scroll', schedule), () => window.removeEventListener('resize', invalidate));
      if (typeof ResizeObserver !== 'undefined') {
        ro = new ResizeObserver(invalidate);
        ro.observe(scroller);
        watchDoc();
        unbind.push(() => ro?.disconnect());
      }
      editor.on('create', invalidate); // the view mounted after this effect: measure for real
      unbind.push(() => editor.off('create', invalidate));
      if (typeof document !== 'undefined' && document.fonts?.addEventListener) {
        document.fonts.addEventListener('loadingdone', invalidate);
        unbind.push(() => document.fonts.removeEventListener('loadingdone', invalidate));
      }
      invalidate();
    }

    return () => {
      editor.off('transaction', onTransaction);
      for (const fn of unbind) fn();
      if (frame) cancelAnimationFrame(frame);
      syncRef.current = () => snapRef.current!;
    };
  }, [editor, scrollRef]);

  const jump = useCallback(
    (id: string) => {
      if (editor.isDestroyed) return;
      const snap = syncRef.current();
      const i = snap.rows.findIndex((r) => r.id === id);
      const pos = snap.positions[i];
      if (pos === undefined) return;
      const node = editor.state.doc.nodeAt(pos);
      if (!node) return;
      editor.view.dispatch(editor.state.tr.setSelection(TextSelection.create(editor.state.doc, pos + node.nodeSize - 1)));
      editor.view.focus();
      const calm = typeof window.matchMedia === 'function' && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
      const dom = editor.view.nodeDOM(pos);
      if (dom instanceof HTMLElement) dom.scrollIntoView({ block: 'start', behavior: calm ? 'auto' : 'smooth' });
    },
    [editor],
  );

  return { rows, active, jump };
}
