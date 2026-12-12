import { useCallback, useEffect, useState, type RefObject } from 'react';
import type { Editor } from '@tiptap/core';
import { TextSelection } from '@tiptap/pm/state';
import { useEditorState } from '@tiptap/react';
import { activeIndex, headingsOf, sameOutline, type OutlineEntry } from './headings';

/** How far below the scroller's top a heading counts as "current". */
const ACTIVE_OFFSET = 96;

/**
 * The document's headings as a clickable outline. Clicking jumps there and puts the caret at the
 * heading's end; the section in view is highlighted while scrolling.
 */
export function Outline({ editor, scrollRef }: { editor: Editor; scrollRef: RefObject<HTMLDivElement | null> }) {
  const entries = useEditorState({
    editor,
    selector: ({ editor: e }) => headingsOf(e.state.doc),
    equalityFn: (a, b) => (a && b ? sameOutline(a, b) : a === b),
  }) ?? [];
  const [active, setActive] = useState(-1);

  const domOf = useCallback((entry: OutlineEntry): HTMLElement | null => {
    if (editor.isDestroyed) return null;
    const dom = editor.view.nodeDOM(entry.pos);
    return dom instanceof HTMLElement ? dom : null;
  }, [editor]);

  useEffect(() => {
    const scroller = scrollRef.current;
    if (!scroller) return;
    let frame = 0;
    const update = () => {
      frame = 0;
      const top = scroller.getBoundingClientRect().top;
      const tops = entries.map((entry) => (domOf(entry)?.getBoundingClientRect().top ?? Infinity) - top);
      setActive(activeIndex(tops, ACTIVE_OFFSET));
    };
    const onScroll = () => {
      if (!frame) frame = requestAnimationFrame(update);
    };
    update();
    scroller.addEventListener('scroll', onScroll, { passive: true });
    return () => {
      scroller.removeEventListener('scroll', onScroll);
      if (frame) cancelAnimationFrame(frame);
    };
  }, [entries, domOf, scrollRef]);

  const jump = (entry: OutlineEntry) => {
    const node = editor.state.doc.nodeAt(entry.pos);
    if (!node) return;
    const end = entry.pos + node.nodeSize - 1;
    editor.view.dispatch(editor.state.tr.setSelection(TextSelection.create(editor.state.doc, end)));
    editor.view.focus();
    domOf(entry)?.scrollIntoView({ block: 'start', behavior: 'smooth' });
  };

  const minLevel = Math.min(...entries.map((e) => e.level), 6);

  return (
    <nav aria-label="Outline" data-testid="outline" className="hidden w-60 shrink-0 overflow-y-auto border-l px-4 py-8 lg:block" style={{ borderColor: 'var(--line)', background: 'var(--paper)' }}>
      <p className="mb-2 px-2 text-[11px] font-semibold uppercase tracking-wider" style={{ color: 'var(--ink-faint)' }}>
        On this page
      </p>
      {entries.length === 0 ? (
        <p className="px-2 text-xs leading-relaxed" style={{ color: 'var(--ink-faint)' }}>
          Headings you add show up here. Type <kbd className="snap-kbd">/</kbd> for a heading.
        </p>
      ) : (
        <ul className="space-y-0.5">
          {entries.map((entry, i) => (
            <li key={`${entry.pos}:${entry.text}`}>
              <button
                type="button"
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => jump(entry)}
                aria-current={i === active ? 'location' : undefined}
                className="block w-full truncate rounded-[var(--radius-sm)] py-1 pr-2 text-left text-[13px] leading-snug transition-colors hover:bg-black/5"
                style={{
                  paddingLeft: 8 + (entry.level - minLevel) * 12,
                  color: i === active ? 'var(--accent)' : entry.level === minLevel ? 'var(--ink)' : 'var(--ink-soft)',
                  fontWeight: i === active || entry.level === minLevel ? 600 : 400,
                  background: i === active ? 'var(--accent-soft)' : undefined,
                }}
                title={entry.text}
              >
                {entry.text}
              </button>
            </li>
          ))}
        </ul>
      )}
    </nav>
  );
}
