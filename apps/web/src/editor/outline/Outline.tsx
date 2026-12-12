import { useCallback, useEffect, useState, useSyncExternalStore, type RefObject } from 'react';
import { createPortal } from 'react-dom';
import type { Editor } from '@tiptap/core';
import { TextSelection } from '@tiptap/pm/state';
import { useEditorState } from '@tiptap/react';
import { imageNameFromSrc } from '@snapdoc/contracts';
import { imageUrl } from '../../api';
import { HeaderMenu } from '../../shell/HeaderMenu';
import { Icon } from '../../shell/Icon';
import { useEditorEnv } from '../EditorContext';
import { activeIndex, activeLine, headingsOf, sameOutline, type OutlineEntry } from './headings';
import { perfRender } from '../../perf';

/** At this width and below the outline moves from the left rail into a header popover. */
const NARROW = '(max-width: 1000px)';

function useMediaQuery(query: string): boolean {
  return useSyncExternalStore(
    (notify) => {
      if (typeof window.matchMedia !== 'function') return () => undefined;
      const list = window.matchMedia(query);
      list.addEventListener('change', notify);
      return () => list.removeEventListener('change', notify);
    },
    () => typeof window.matchMedia === 'function' && window.matchMedia(query).matches,
    () => false,
  );
}

/** A thumbnail URL for a local image src; anything else (remote, malformed) gets no thumbnail. */
function thumbUrl(docId: string, src: string | null): string | null {
  if (!src) return null;
  try {
    const name = imageNameFromSrc(src);
    return name ? imageUrl(docId, name) : null;
  } catch {
    return null;
  }
}

interface ListProps {
  entries: OutlineEntry[];
  active: number;
  docId: string;
  thumbnails: boolean;
  onJump(entry: OutlineEntry): void;
}

/** One entry per heading: a step number that never truncates, then the heading text. */
function OutlineList({ entries, active, docId, thumbnails, onJump }: ListProps) {
  return (
    <ul className="snap-outline-list">
      {entries.map((entry, i) => {
        const thumb = thumbnails ? thumbUrl(docId, entry.image) : null;
        return (
          <li key={`${entry.pos}:${entry.text}`}>
            <button
              type="button"
              // The click must not move focus off the editor (or collapse its selection) while the page scrolls.
              onMouseDown={(e) => e.preventDefault()}
              onClick={() => onJump(entry)}
              aria-current={i === active ? 'location' : undefined}
              className="snap-ol-item"
              title={entry.text}
            >
              <span className="snap-ol-row">
                <span className="t-num snap-ol-num" aria-hidden="true">{i + 1}</span>
                <span className="snap-ol-text">{entry.text}</span>
              </span>
              {thumb && <img className="snap-ol-thumb" src={thumb} alt="" loading="lazy" decoding="async" />}
            </button>
          </li>
        );
      })}
    </ul>
  );
}

const Hint = () => (
  <p className="snap-outline-hint">
    Headings you add show up here. Type <kbd className="snap-kbd">/</kbd> for a heading.
  </p>
);

/**
 * The document's headings as a clickable outline. Clicking jumps there and puts the caret at the
 * heading's end; the section crossing 55 % of the viewport height is highlighted while scrolling.
 * Above 1000 px it is a rail at the left; at 1000 px and below it is an "Outline" popover that is
 * portalled into the header (`slot`).
 */
export function Outline({ editor, scrollRef, slot }: { editor: Editor; scrollRef: RefObject<HTMLDivElement | null>; slot: HTMLElement | null }) {
  perfRender('Outline');
  const { docId } = useEditorEnv();
  const narrow = useMediaQuery(NARROW);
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
      setActive(activeIndex(tops, activeLine(scroller.clientHeight)));
    };
    const onScroll = () => {
      if (!frame) frame = requestAnimationFrame(update);
    };
    update();
    scroller.addEventListener('scroll', onScroll, { passive: true });
    window.addEventListener('resize', onScroll);
    return () => {
      scroller.removeEventListener('scroll', onScroll);
      window.removeEventListener('resize', onScroll);
      if (frame) cancelAnimationFrame(frame);
    };
  }, [entries, domOf, scrollRef]);

  const jump = (entry: OutlineEntry) => {
    const node = editor.state.doc.nodeAt(entry.pos);
    if (!node) return;
    const end = entry.pos + node.nodeSize - 1;
    editor.view.dispatch(editor.state.tr.setSelection(TextSelection.create(editor.state.doc, end)));
    editor.view.focus();
    const calm = typeof window.matchMedia === 'function' && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    domOf(entry)?.scrollIntoView({ block: 'start', behavior: calm ? 'auto' : 'smooth' });
  };

  if (narrow) {
    if (!slot) return null;
    return createPortal(
      <HeaderMenu label="Outline" icon="outline" buttonTestId="outline-button">
        {(close) => (
          <nav aria-label="Outline" data-testid="outline">
            {entries.length === 0 ? (
              <div style={{ padding: '6px 10px' }}><Hint /></div>
            ) : (
              <OutlineList
                entries={entries}
                active={active}
                docId={docId}
                thumbnails={false}
                onJump={(entry) => {
                  close();
                  jump(entry);
                }}
              />
            )}
          </nav>
        )}
      </HeaderMenu>,
      slot,
    );
  }

  return (
    <nav aria-label="Outline" data-testid="outline" className="snap-outline">
      <p className="snap-outline-label">
        <Icon name="outline" />
        Outline
      </p>
      {entries.length === 0 ? <Hint /> : <OutlineList entries={entries} active={active} docId={docId} thumbnails onJump={jump} />}
    </nav>
  );
}
