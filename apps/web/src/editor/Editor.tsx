import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { Editor as TiptapEditor, JSONContent } from '@tiptap/core';
import { EditorContent, useEditor } from '@tiptap/react';
import { markdownToPM, pmToMarkdown, type PMDoc } from '@snapdoc/markdown';
import type { DocId, ImageName } from '@snapdoc/contracts';
import { useToast } from '../shell/Toast';
import type { DocSync } from '../sync';
import { EditorEnvContext, type EditorEnv } from './EditorContext';
import { createEmitter, type Emitter } from './emitter';
import { editorExtensions } from './extensions';
import { imageFilesOf, uploadAndInsert } from './imageInsert';
import type { EditorLoad } from './useDocSession';
import { Toolbar } from './Toolbar';
import './editor.css';

export interface EditorProps {
  docId: DocId;
  sync: DocSync;
  /** Content to show. A new `load.n` replaces the content without counting as an edit. */
  load: EditorLoad;
  /** Lets the session flush pending serialisation before it saves (page hide, doc switch). */
  setFlusher(fn: (() => void) | null): void;
  onEditImage(name: ImageName, alt: string): void;
}

const toDoc = (markdown: string): JSONContent => markdownToPM(markdown) as JSONContent;

/** The single editable surface for one open document. Mount it with a `key` per document. */
export function Editor({ docId, sync, load, setFlusher, onEditImage }: EditorProps) {
  const toast = useToast();
  const emitter = useRef<Emitter | null>(null);
  const editorRef = useRef<TiptapEditor | null>(null);
  const [initialContent] = useState(() => toDoc(load.markdown));
  const appliedLoad = useRef(load.n);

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

  const editor = useEditor({
    extensions: editorExtensions,
    content: initialContent,
    editorProps: {
      attributes: { class: 'snap-prose', 'aria-label': 'Document', role: 'textbox', 'aria-multiline': 'true' },
      handleDrop: (view, event, _slice, moved) => {
        const files = imageFilesOf(event.dataTransfer?.files);
        if (moved || !files.length) return false;
        event.preventDefault();
        insertRef.current(files, view.posAtCoords({ left: event.clientX, top: event.clientY })?.pos);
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
        if (link && (event.ctrlKey || event.metaKey)) {
          window.open(link.href, '_blank', 'noopener,noreferrer');
          return true;
        }
        return false;
      },
    },
    // Fires for transactions that change the document only: never for open, scroll or selection,
    // and not for programmatic loads (those pass emitUpdate: false).
    onUpdate: () => emitter.current?.touch(),
  });
  editorRef.current = editor;

  useEffect(() => {
    if (!editor) return;
    const e = createEmitter({ produce: () => pmToMarkdown(editor.getJSON() as PMDoc), sink: (md) => sync.change(md) });
    emitter.current = e;
    setFlusher(() => {
      if (!editor.isDestroyed) e.flush();
    });
    return () => {
      if (!editor.isDestroyed) e.flush();
      e.cancel();
      setFlusher(null);
      emitter.current = null;
    };
  }, [editor, sync, setFlusher]);

  useEffect(() => {
    if (!editor || load.n === appliedLoad.current) return;
    appliedLoad.current = load.n;
    emitter.current?.cancel();
    editor.commands.setContent(toDoc(load.markdown), { emitUpdate: false });
  }, [editor, load]);

  const env = useMemo<EditorEnv>(() => ({ docId, editImage: onEditImage }), [docId, onEditImage]);

  return (
    <EditorEnvContext.Provider value={env}>
      <div className="shrink-0 border-b px-6 py-1.5" style={{ borderColor: 'var(--line)', background: 'var(--paper)' }}>
        <div className="mx-auto max-w-[840px]">{editor && <Toolbar editor={editor} onPickImages={(files) => insertImages(files)} />}</div>
      </div>
      <div className="min-h-0 flex-1 overflow-y-auto" style={{ background: 'var(--paper)' }}>
        <div className="mx-auto w-full max-w-[760px] px-8 pb-40 pt-12">
          <EditorContent editor={editor} />
        </div>
      </div>
    </EditorEnvContext.Provider>
  );
}
