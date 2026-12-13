import { memo, useCallback, useEffect, useMemo, useRef, useState, type KeyboardEvent } from 'react';
import type { Editor as TiptapEditor, JSONContent } from '@tiptap/core';
import { EditorContent, useEditor, type UseEditorOptions } from '@tiptap/react';
import { markdownToPM } from '@snapdoc/markdown';
import type { DocId, ImageName } from '@snapdoc/contracts';
import { aiStatusStore } from '../ai/useAiStatus';
import { useAiAvailable } from './flow/useAiAvailable';
import { useToast } from '../shell/Toast';
import type { DocSync } from '../sync';
import { AiCardHost } from './ai/AiCardHost';
import { useAiReview } from './ai/useAiReview';
import { registerWritingHint } from './ai/suggestion';
import { EditorEnvContext, type EditorEnv } from './EditorContext';
import { createEmitter, type Emitter } from './emitter';
import { editorExtensions } from './extensions';
import { FlowInsertHost } from './flow/FlowInsertHost';
import { addFlowPlaceholder } from './flow/insert';
import { ACCEPTED_IMAGE_TYPES, imageFilesOf, skippedFilesMessage, uploadAndInsert } from './imageInsert';
import { safeOpenHref } from './link';
import { Outline } from './outline/Outline';
import { SlashCommands, type SlashOptions } from './slash/extension';
import { createSlashHover } from './slash/hover';
import { SlashMenu } from './slash/SlashMenu';
import { slashKey } from './slash/state';
import type { PendingEdits } from './useDocSession';
import { Toolbar } from './Toolbar';
import './editor.css';
import { PERF, perfCount, perfRender } from '../perf';
import { createDocSerialiser } from './serialise';

export interface EditorProps {
  docId: DocId;
  sync: DocSync;
  /** Markdown to show. Mount with a `key` that changes per document and per load: undo history never crosses a load. */
  markdown: string;
  /** Lets the session flush (or drop) pending serialisation (page hide, doc switch, load). */
  setPending(controls: PendingEdits | null): void;
  onEditImage(name: ImageName, alt: string): void;
  /** No typing while true (a version restore is replacing the text). */
  readOnly?: boolean;
  /** The header element the Outline button is portalled into under 1000 px. */
  renameRef?: React.MutableRefObject<((title: string) => void) | null>;
  outlineSlot?: HTMLElement | null;
}

const toDoc = (markdown: string): JSONContent => markdownToPM(markdown) as JSONContent;

/** `FlowInsertHost` takes only the editor: render it again only when that changes. */
const FlowInsertHostMemo = memo(FlowInsertHost);

/**
 * The single editable surface for one open document. Memoised: the parent re-renders for saves,
 * the document list and so on, and none of that changes what this draws.
 */
export const Editor = memo(function Editor({ docId, sync, markdown, setPending, onEditImage, readOnly = false, outlineSlot, renameRef }: EditorProps) {
  perfRender('Editor');
  const toast = useToast();
  const emitter = useRef<Emitter | null>(null);
  const editorRef = useRef<TiptapEditor | null>(null);
  const [initialContent] = useState(() => toDoc(markdown));

  const insertImages = useCallback(
    (files: File[], pos?: number) => {
      const editor = editorRef.current;
      if (!editor) return;
      void uploadAndInsert({ editor, docId, files, pos, onError: (message) => toast.show(message, 'error') });
    },
    [docId, toast],
  );
  const insertRef = useRef(insertImages);
  insertRef.current = insertImages;

  // The slash menu's Image row: a one-off file input, so no element has to live in the page.
  const writingRef = useRef<(() => void) | null>(null);
  const slashCtx = useMemo<SlashOptions>(() => ({
    aiAvailable: () => writingRef.current !== null && !aiStatusStore.getState().refreshing,
    hover: createSlashHover(),
    openWriting: () => writingRef.current?.(),
    pickImage: () => {
      const input = document.createElement('input');
      input.type = 'file';
      input.accept = ACCEPTED_IMAGE_TYPES;
      input.multiple = true;
      input.addEventListener('change', () => {
        const files = imageFilesOf(input.files);
        if (files.length) insertRef.current(files);
      });
      input.click();
    },
    // `/flow`: the `/query` is already gone, so mark its (now empty) line and let the chooser open there.
    openFlow: (pos) => {
      const current = editorRef.current;
      if (current && !current.isDestroyed) current.view.dispatch(addFlowPlaceholder(current.state, pos));
    },
  }), []);
  const [extensions] = useState(() => [...editorExtensions, SlashCommands.configure(slashCtx)]);

  // The options are built once. `useEditor` compares them with the editor's on every render and
  // calls `setOptions` (a ProseMirror `setProps`) for any that differ by identity, so a fresh
  // `editorProps` object per render meant a view update per render. The handlers read the latest
  // `toast` and `insertImages` through refs, so building them once is safe.
  const toastRef = useRef(toast);
  toastRef.current = toast;
  const options = useMemo<UseEditorOptions>(
    () => ({
      extensions,
      content: initialContent,
      editorProps: {
        attributes: { class: 'snap-prose', 'aria-label': 'Document' },
        handleDrop: (view, event, _slice, moved) => {
          const files = Array.from(event.dataTransfer?.files ?? []);
          if (moved || !files.length) return false;
          event.preventDefault();
          const images = imageFilesOf(files);
          const skipped = files.filter((f) => !images.includes(f));
          if (skipped.length) toastRef.current.show(skippedFilesMessage(skipped), 'error');
          if (images.length) insertRef.current(images, view.posAtCoords({ left: event.clientX, top: event.clientY })?.pos);
          return true;
        },
        handlePaste: (_view, event) => {
          const data = event.clipboardData;
          const files = imageFilesOf(data?.files);
          // Text (even alongside an image, as spreadsheets do) pastes as text; only bare images upload.
          if (!files.length || data?.getData('text/plain')) return false;
          event.preventDefault();
          insertRef.current(files);
          return true;
        },
        handleClick: (_view, _pos, event) => {
          const link = (event.target as HTMLElement).closest('a');
          const href = link && (event.ctrlKey || event.metaKey) ? safeOpenHref(link.getAttribute('href')) : null;
          if (!href) return false;
          window.open(href, '_blank', 'noopener,noreferrer');
          return true;
        },
      },
      // Fires for transactions that change the document only: never for open, scroll or selection.
      onUpdate: () => emitter.current?.touch(),
    }),
    [extensions, initialContent],
  );
  const editor = useEditor(options);
  editorRef.current = editor;

  useEffect(() => {
    if (!renameRef || !editor) return;
    renameRef.current = title => {
      const { doc, tr, schema } = editor.state;
      let pos = -1;
      doc.forEach((block, offset) => {
        if (pos < 0 && block.type.name === 'heading' && block.attrs.level === 1) pos = offset;
      });
      const text = schema.text(title);
      if (pos < 0) tr.insert(0, schema.nodes.heading!.create({ level: 1 }, text));
      else tr.replaceWith(pos + 1, pos + 1 + doc.nodeAt(pos)!.content.size, text);
      editor.view.dispatch(tr);
    };
    return () => { renameRef.current = null; };
  }, [editor, renameRef]);

  useEffect(() => {
    if (!editor) return;
    // Per-block cached markdown (see serialise.ts): a save re-stringifies only the changed blocks.
    const serialiser = createDocSerialiser(editor);
    const e = createEmitter({ produce: serialiser.produce, sink: (md) => sync.change(md) });
    emitter.current = e;
    setPending({
      flush: () => {
        if (!editor.isDestroyed) e.flush();
      },
      cancel: () => e.cancel(),
    });
    return () => {
      try {
        if (!editor.isDestroyed) e.flush();
      } catch (error) {
        console.error('[editor] could not serialise on close', error);
      }
      e.cancel();
      serialiser.dispose();
      setPending(null);
      emitter.current = null;
    };
  }, [editor, sync, setPending]);

  // test:perf: count transactions by kind (document, selection only, metadata only).
  useEffect(() => {
    if (!PERF || !editor) return;
    const onTr = ({ transaction }: { transaction: { docChanged: boolean; selectionSet: boolean } }) =>
      perfCount(transaction.docChanged ? 'tr:doc' : transaction.selectionSet ? 'tr:selection' : 'tr:meta');
    editor.on('transaction', onTr);
    return () => void editor.off('transaction', onTr);
  }, [editor]);

  useEffect(() => {
    if (editor && !editor.isDestroyed) editor.setEditable(!readOnly, false); // no update event: the text did not change
  }, [editor, readOnly]);

  const env = useMemo<EditorEnv>(() => ({ docId, editImage: onEditImage }), [docId, onEditImage]);

  // Inline AI: no button, shortcut or card unless a provider is ready (or in demo mode).
  const aiAvailable = useAiAvailable(); // one boolean: a status refresh does not re-render the editor
  const review = useAiReview(readOnly ? null : editor);
  const scrollRef = useRef<HTMLDivElement>(null);
  const canUseAi = aiAvailable && !readOnly;
  const aiToolbar = useMemo(() => canUseAi ? {
    onRun: review.start,
    onCompose: review.compose,
    focusCard: () => {
      if (review.state.phase === 'idle') return false;
      scrollRef.current?.querySelector<HTMLElement>(
        '.ai-card select:not(:disabled), .ai-card button:not(:disabled), .ai-card textarea:not(:disabled)',
      )?.focus();
      return true;
    },
  } : null, [canUseAi, review]);
  writingRef.current = aiToolbar?.onCompose ?? null;
  useEffect(() => editor && canUseAi ? registerWritingHint(editor, review.compose) : undefined, [editor, canUseAi, review]);

  // Esc cancels a running request or discards a staged suggestion (or closes its message). Capture
  // phase, so it also works while the document has focus; an open AI menu handles its own Esc first.
  const onEscape = (e: KeyboardEvent<HTMLDivElement>) => {
    if (e.key !== 'Escape' || review.state.phase === 'idle' || e.nativeEvent.isComposing) return;
    if (editor && slashKey.getState(editor.state)) return;
    e.preventDefault();
    e.stopPropagation();
    review.discard();
  };

  return (
    <EditorEnvContext.Provider value={env}>
      <div className="snap-toolbar-row">
        <div className="snap-column">
          {editor && <Toolbar editor={editor} onPickImages={insertImages} ai={aiToolbar} />}
        </div>
      </div>
      <div className="snap-editor-area">
        <div ref={scrollRef} onKeyDownCapture={onEscape} className="snap-scroller">
          <div className="snap-manuscript">
            <EditorContent editor={editor} />
          </div>
          <AiCardHost editor={editor} review={review} scrollRef={scrollRef} />
        </div>
        {editor && <Outline editor={editor} scrollRef={scrollRef} slot={outlineSlot ?? null} />}
      </div>
      {editor && <SlashMenu editor={editor} ctx={slashCtx} />}
      {editor && <FlowInsertHostMemo editor={editor} />}
    </EditorEnvContext.Provider>
  );
});
