/**
 * Getting images into the document: upload, then insert an `image` node at the caret or the
 * drop point. While a file is on its way a placeholder widget marks the spot; it moves with
 * the text around it, so typing during an upload never shifts the image to the wrong place.
 */
import { Extension, type Editor } from '@tiptap/core';
import type { Node as PMNode } from '@tiptap/pm/model';
import { Plugin, PluginKey, type EditorState } from '@tiptap/pm/state';
import { Decoration, DecorationSet } from '@tiptap/pm/view';
import { MAX_IMAGE_BYTES, type DocId } from '@snapdoc/contracts';
import { ApiError, uploadImage } from '../api';

const key = new PluginKey<DecorationSet>('uploadPlaceholders');

type PlaceholderId = object;
type Meta = { add: { id: PlaceholderId; pos: number; label: string } } | { remove: PlaceholderId };

export const UploadPlaceholders = Extension.create({
  name: 'uploadPlaceholders',
  addProseMirrorPlugins() {
    return [
      new Plugin<DecorationSet>({
        key,
        state: {
          init: () => DecorationSet.empty,
          apply(tr, previous) {
            const meta = tr.getMeta(key) as Meta | undefined;
            // Nothing to move and nothing asked for: the same set, so ProseMirror redraws nothing.
            if (!meta && !tr.docChanged) return previous;
            let set = tr.docChanged ? previous.map(tr.mapping, tr.doc) : previous;
            if (meta && 'add' in meta) {
              const el = document.createElement('span');
              el.className = 'upload-placeholder';
              el.textContent = `Uploading ${meta.add.label}`;
              set = set.add(tr.doc, [Decoration.widget(meta.add.pos, el, { id: meta.add.id, side: 1 })]);
            } else if (meta) {
              set = set.remove(set.find(undefined, undefined, (spec) => spec.id === meta.remove));
            }
            return set;
          },
        },
        props: { decorations: (state) => key.getState(state) },
      }),
    ];
  },
});

function placeholderPos(state: EditorState, id: PlaceholderId): number | null {
  const found = key.getState(state)?.find(undefined, undefined, (spec) => spec.id === id);
  return found?.[0]?.from ?? null;
}

export const ACCEPTED_IMAGE_TYPES = 'image/png,image/jpeg,image/gif,image/webp';

export function imageFilesOf(list: FileList | readonly File[] | null | undefined): File[] {
  return Array.from(list ?? []).filter((f) => f.type.startsWith('image/'));
}

/** Toast text for dropped files that are not images. */
export function skippedFilesMessage(files: readonly File[]): string {
  const names = files.slice(0, 3).map((f) => f.name || 'a file');
  const more = files.length > 3 ? ` and ${files.length - 3} more` : '';
  return `Only images can be inserted. Skipped ${names.join(', ')}${more}.`;
}

const altFromFile = (name: string): string => name.replace(/\.[^.]+$/, '');

export function describeUploadError(file: File, error: unknown): string {
  if (error instanceof ApiError) {
    if (error.status === 415) return `${file.name || 'That file'} is not a supported image. Use PNG, JPEG, GIF or WebP.`;
    if (error.status === 413) return `${file.name || 'That image'} is too large (the limit is ${MAX_IMAGE_BYTES / 1024 / 1024} MB).`;
    return `Could not upload ${file.name || 'the image'}: ${error.message}`;
  }
  return `Could not upload ${file.name || 'the image'}. Is the server reachable?`;
}

const tooBig = (file: File): string => describeUploadError(file, new ApiError(413, 'too_large', ''));

/**
 * Where an image paragraph goes for a caret at `pos`: in place of an empty paragraph, right at a
 * block boundary, and otherwise AFTER the text block the caret is in (a sentence, heading, code
 * block) so that block is never split. `skip` steps over that many following blocks, so several
 * files dropped on one spot keep their order.
 */
export function imageInsertRange(doc: PMNode, pos: number, skip = 0): { from: number; to: number } {
  const $pos = doc.resolve(pos);
  const parent = $pos.parent;
  if (!parent.isTextblock) return { from: pos, to: pos };
  if (parent.type.name === 'paragraph' && parent.content.size === 0) return { from: $pos.before(), to: $pos.after() };
  let at = $pos.after();
  for (let i = 0; i < skip; i++) {
    const next = doc.nodeAt(at);
    if (!next) break;
    at += next.nodeSize;
  }
  return { from: at, to: at };
}

export interface InsertImagesOptions {
  editor: Editor;
  docId: DocId;
  files: File[];
  /** Document position to insert at; default is the caret. */
  pos?: number;
  onError(message: string): void;
}

/** Upload each file and insert it as an `image` node (`./images/<sha16>.<ext>`). */
export async function uploadAndInsert({ editor, docId, files, pos, onError }: InsertImagesOptions): Promise<void> {
  const accepted = files.filter((file) => {
    if (file.size <= MAX_IMAGE_BYTES) return true;
    onError(tooBig(file));
    return false;
  });
  const at = pos ?? editor.state.selection.from;
  const pending = accepted.map((file) => ({ file, id: {} as PlaceholderId }));
  for (const { file, id } of pending) {
    const meta: Meta = { add: { id, pos: at, label: file.name || 'image' } };
    editor.view.dispatch(editor.state.tr.setMeta(key, meta));
  }
  let placedAfter = 0;
  for (const { file, id } of pending) {
    try {
      const info = await uploadImage(docId, file);
      if (editor.isDestroyed) {
        onError(`${file.name || 'An image'} finished uploading after you left this document, so it was not inserted.`);
        continue;
      }
      const here = placeholderPos(editor.state, id) ?? editor.state.selection.from;
      editor.view.dispatch(editor.state.tr.setMeta(key, { remove: id } satisfies Meta));
      const range = imageInsertRange(editor.state.doc, here, placedAfter);
      if (range.from === range.to && editor.state.doc.resolve(here).parent.isTextblock) placedAfter++;
      const image = { type: 'image', attrs: { src: info.src, alt: altFromFile(file.name) } };
      editor.chain().insertContentAt(range, { type: 'paragraph', content: [image] }).run();
    } catch (error) {
      if (!editor.isDestroyed) editor.view.dispatch(editor.state.tr.setMeta(key, { remove: id } satisfies Meta));
      onError(describeUploadError(file, error));
    }
  }
}
