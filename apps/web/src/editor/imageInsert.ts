/**
 * Getting images into the document: upload, then insert an `image` node at the caret or the
 * drop point. While a file is on its way a placeholder widget marks the spot; it moves with
 * the text around it, so typing during an upload never shifts the image to the wrong place.
 */
import { Extension, type Editor } from '@tiptap/core';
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
            let set = previous.map(tr.mapping, tr.doc);
            const meta = tr.getMeta(key) as Meta | undefined;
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

const altFromFile = (name: string): string => name.replace(/\.[^.]+$/, '');

export function describeUploadError(file: File, error: unknown): string {
  if (error instanceof ApiError) {
    if (error.status === 415) return `${file.name || 'That file'} is not a supported image. Use PNG, JPEG, GIF or WebP.`;
    if (error.status === 413) return `${file.name || 'That image'} is too large (the limit is ${MAX_IMAGE_BYTES / 1024 / 1024} MB).`;
    return `Could not upload ${file.name || 'the image'}: ${error.message}`;
  }
  return `Could not upload ${file.name || 'the image'}. Is the server reachable?`;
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
  const at = pos ?? editor.state.selection.from;
  const pending = files.map((file) => ({ file, id: {} as PlaceholderId }));
  for (const { file, id } of pending) {
    const meta: Meta = { add: { id, pos: at, label: file.name || 'image' } };
    editor.view.dispatch(editor.state.tr.setMeta(key, meta));
  }
  for (const { file, id } of pending) {
    try {
      const info = await uploadImage(docId, file);
      if (editor.isDestroyed) return;
      const here = placeholderPos(editor.state, id) ?? editor.state.selection.from;
      editor.view.dispatch(editor.state.tr.setMeta(key, { remove: id } satisfies Meta));
      // A paragraph of its own, as in `![alt](./images/x.png)` on a line by itself: dropping on
      // the middle of a sentence splits it rather than embedding the picture mid-word.
      const image = { type: 'image', attrs: { src: info.src, alt: altFromFile(file.name) } };
      editor.chain().insertContentAt(here, { type: 'paragraph', content: [image] }).run();
    } catch (error) {
      if (!editor.isDestroyed) editor.view.dispatch(editor.state.tr.setMeta(key, { remove: id } satisfies Meta));
      onError(describeUploadError(file, error));
    }
  }
}
