/**
 * The Inspector's sliders: a drag previews the value on the shape and commits once at its end.
 *
 * `previewSlider` is what a slider's input event calls. It does not touch the store's items,
 * history or the saver: it hands the previewed item and a commit to the store's drag preview
 * (dragPreview.ts). The commit runs when the drag ends (the control flushes the preview), or
 * earlier if anything else needs the finished value (undo, save, close, another selection), and
 * is one `updateItem` with a coalesce key: one store update, one undo step per drag.
 */
import type { EditItem } from '@snapdoc/contracts';
import type { EditorStore } from './store';

/** Coalesce key (and preview key) of one control of one item. */
export const inspectorKey = (id: string, field: string): string => `insp:${id}:${field}`;

export function previewSlider(
  store: EditorStore,
  item: EditItem,
  field: string,
  make: (item: EditItem, value: number) => EditItem,
): (value: number) => void {
  const key = inspectorKey(item.id, field);
  return (value) => {
    store.getState().preview.set(
      { key, id: item.id, item: make(item, value), value },
      () => store.getState().updateItem(item.id, (current) => make(current, value), { coalesce: key }),
    );
  };
}
