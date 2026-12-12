/**
 * Puts the `/flow` chooser under the placeholder line while one exists; it closes when the placeholder
 * goes. This file is the light part (the placeholder subscription and the positioning); the chooser
 * itself (FlowInsert, with the AI review) is loaded on demand, and the slash menu starts that import
 * as soon as it opens, so the chooser is normally there the moment the command runs.
 */
import { lazy, Suspense, useCallback, useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import type { Editor } from '@tiptap/core';
import { useEditorState } from '@tiptap/react';
import { serialize } from '@snapdoc/flow';
import { cancelPlaceholder, flowPlaceholderPos, insertAtPlaceholder } from './insert';
import { loadFlowInsert } from './loadFlowEditing';
import { collectStepTitles } from './steps';
import type { FlowInsertProps } from './types';
// The chooser's and the review's stylesheets stay with the page's (see loadFlowEditing.ts).
import './flow-insert.css';
import './flow-review.css';

const FlowInsert = lazy(() => loadFlowInsert().then((m) => ({ default: m.FlowInsert })));

const WIDTH = 400;
const MIN_ROOM = 240;

/** Puts the chooser under the placeholder line while one exists; it closes when the placeholder goes. */
export function FlowInsertHost({ editor }: { editor: Editor }) {
  const open = useEditorState({
    editor,
    selector: ({ editor: e }) => {
      const pos = flowPlaceholderPos(e.state);
      return pos === null ? null : { pos, titles: collectStepTitles(e.state.doc) };
    },
  });
  const [, redraw] = useState(0);
  const anchor = useRef<HTMLDivElement>(null);
  const isOpen = open !== null;
  useEffect(() => {
    if (!isOpen) return;
    // Scrolling anywhere moves the placeholder, so the chooser follows it; once per frame, and
    // never for scrolling inside the chooser itself (its own list), which moves nothing.
    let frame = 0;
    const again = (event?: Event) => {
      if (event && event.target instanceof Node && anchor.current?.contains(event.target)) return;
      if (frame) return;
      frame = requestAnimationFrame(() => {
        frame = 0;
        redraw((n) => n + 1);
      });
    };
    window.addEventListener('resize', again);
    document.addEventListener('scroll', again, true);
    return () => {
      cancelAnimationFrame(frame);
      window.removeEventListener('resize', again);
      document.removeEventListener('scroll', again, true);
    };
  }, [isOpen]);

  // Stable between redraws, so the memoised chooser content is not re-rendered by a scroll.
  const cancel = useCallback(() => {
    const pos = cancelPlaceholder(editor.view);
    if (pos === null) editor.commands.focus();
    else editor.chain().focus().setTextSelection(Math.min(pos, editor.state.doc.content.size)).run();
  }, [editor]);
  const insert = useCallback<FlowInsertProps['onInsert']>(
    (graph) => {
      const result = insertAtPlaceholder(editor.view, serialize(graph));
      if (result.ok) editor.commands.focus();
      return result;
    },
    [editor],
  );

  if (!open || editor.isDestroyed) return null;

  let coords: { left: number; top: number; bottom: number };
  try {
    coords = editor.view.coordsAtPos(open.pos);
  } catch {
    return null;
  }
  const roomBelow = window.innerHeight - coords.bottom - 20;
  const below = roomBelow >= MIN_ROOM || roomBelow >= coords.top - 20;
  const width = Math.min(WIDTH, window.innerWidth - 16);
  const style = {
    left: Math.max(8, Math.min(coords.left, window.innerWidth - width - 8)),
    width,
    ...(below
      ? { top: coords.bottom + 8, maxHeight: Math.max(160, roomBelow) }
      : { bottom: window.innerHeight - coords.top + 8, maxHeight: Math.max(160, coords.top - 20) }),
  };

  return createPortal(
    <div ref={anchor} className="flow-insert-anchor" style={style}>
      <Suspense fallback={null}>
        <FlowInsert titles={open.titles} onInsert={insert} onCancel={cancel} />
      </Suspense>
    </div>,
    document.body,
  );
}
