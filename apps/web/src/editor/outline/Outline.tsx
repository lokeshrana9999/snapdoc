import { memo, useCallback, useSyncExternalStore, type RefObject } from 'react';
import { createPortal } from 'react-dom';
import type { Editor } from '@tiptap/core';
import type { DocId } from '@snapdoc/contracts';
import { HeaderMenu } from '../../shell/HeaderMenu';
import { Icon } from '../../shell/Icon';
import { useEditorEnv } from '../EditorContext';
import { OutlineThumb } from './OutlineThumb';
import type { OutlineRow } from './outlineModel';
import { useOutline } from './useOutline';
import { perfRender } from '../../perf';

/** At this width and below the outline moves from the left rail into a header popover. */
const NARROW = '(max-width: 1000px)';

const lists = new Map<string, MediaQueryList>();
const listFor = (query: string): MediaQueryList | null => {
  if (typeof window.matchMedia !== 'function') return null;
  let list = lists.get(query);
  if (!list) lists.set(query, (list = window.matchMedia(query)));
  return list;
};

function useMediaQuery(query: string): boolean {
  const subscribe = useCallback(
    (notify: () => void) => {
      const list = listFor(query);
      if (!list) return () => undefined;
      list.addEventListener('change', notify);
      return () => list.removeEventListener('change', notify);
    },
    [query],
  );
  const snapshot = useCallback(() => listFor(query)?.matches ?? false, [query]);
  return useSyncExternalStore(subscribe, snapshot, () => false);
}

interface ItemProps {
  row: OutlineRow;
  index: number;
  current: boolean;
  docId: DocId;
  thumbnails: boolean;
  onJump(id: string): void;
}

/** One heading: a step number that never truncates, then the heading text. Re-renders only when its own props change. */
const OutlineItem = memo(function OutlineItem({ row, index, current, docId, thumbnails, onJump }: ItemProps) {
  return (
    <li>
      <button
        type="button"
        // The click must not move focus off the editor (or collapse its selection) while the page scrolls.
        onMouseDown={(e) => e.preventDefault()}
        onClick={() => onJump(row.id)}
        aria-current={current ? 'location' : undefined}
        className="snap-ol-item"
        title={row.text}
      >
        <span className="snap-ol-row">
          <span className="t-num snap-ol-num" aria-hidden="true">{index + 1}</span>
          <span className="snap-ol-text">{row.text}</span>
        </span>
        {thumbnails && <OutlineThumb docId={docId} src={row.image} />}
      </button>
    </li>
  );
});

interface ListProps {
  rows: OutlineRow[];
  active: number;
  docId: DocId;
  thumbnails: boolean;
  onJump(id: string): void;
}

/** Rows are keyed by the model's heading id (not the heading's position), so typing above a heading remounts nothing. */
function OutlineList({ rows, active, docId, thumbnails, onJump }: ListProps) {
  return (
    <ul className="snap-outline-list">
      {rows.map((row, i) => (
        <OutlineItem key={row.id} row={row} index={i} current={i === active} docId={docId} thumbnails={thumbnails} onJump={onJump} />
      ))}
    </ul>
  );
}

const Hint = () => (
  <p className="snap-outline-hint">
    Headings you add show up here. Type <kbd className="snap-kbd">/</kbd> for a heading.
  </p>
);

interface BodyProps {
  editor: Editor;
  scrollRef: RefObject<HTMLDivElement | null>;
}

/** The wide layout's rail. Mounted only above 1000 px. */
function OutlineRail({ editor, scrollRef }: BodyProps) {
  perfRender('Outline');
  const { docId } = useEditorEnv();
  const { rows, active, jump } = useOutline(editor, scrollRef);
  return (
    <nav aria-label="Outline" data-testid="outline" className="snap-outline">
      <p className="snap-outline-label">
        <Icon name="outline" />
        Outline
      </p>
      {rows.length === 0 ? <Hint /> : <OutlineList rows={rows} active={active} docId={docId} thumbnails onJump={jump} />}
    </nav>
  );
}

/** The popover's content. HeaderMenu renders it only while the popover is open, so a closed outline costs nothing. */
function OutlineMenuBody({ editor, scrollRef, close }: BodyProps & { close(): void }) {
  perfRender('Outline');
  const { docId } = useEditorEnv();
  const { rows, active, jump } = useOutline(editor, scrollRef);
  const onJump = useCallback(
    (id: string) => {
      close();
      jump(id);
    },
    [close, jump],
  );
  return (
    <nav aria-label="Outline" data-testid="outline">
      {rows.length === 0 ? (
        <div style={{ padding: '6px 10px' }}><Hint /></div>
      ) : (
        <OutlineList rows={rows} active={active} docId={docId} thumbnails={false} onJump={onJump} />
      )}
    </nav>
  );
}

/**
 * The document's headings as a clickable outline. Clicking jumps there and puts the caret at the
 * heading's end; the section crossing 55 % of the viewport height is highlighted while scrolling.
 * Above 1000 px it is a rail at the left; at 1000 px and below it is an "Outline" popover that is
 * portalled into the header (`slot`).
 */
export const Outline = memo(function Outline({ editor, scrollRef, slot }: { editor: Editor; scrollRef: RefObject<HTMLDivElement | null>; slot: HTMLElement | null }) {
  perfRender('Outline');
  const narrow = useMediaQuery(NARROW);
  if (!narrow) return <OutlineRail editor={editor} scrollRef={scrollRef} />;
  if (!slot) return null;
  return createPortal(
    <HeaderMenu label="Outline" icon="outline" buttonTestId="outline-button">
      {(close) => <OutlineMenuBody editor={editor} scrollRef={scrollRef} close={close} />}
    </HeaderMenu>,
    slot,
  );
});
