import { describe, expect, it, vi } from 'vitest';
import { createDragPreview } from './dragPreview';
import { createEditorStore } from './store';
import { inspectorKey, previewSlider } from './sliderPreview';
import { layerOf, rectItem } from './testUtils';
import type { EditItem } from '@snapdoc/contracts';

const widthOf = (item: EditItem | undefined) => (item as unknown as { style: { width: number } }).style.width;
const withWidth = (it: EditItem, width: number): EditItem => ({ ...it, style: { ...(it as unknown as { style: object }).style, width } }) as EditItem;

describe('drag preview', () => {
  it('shows the latest entry, commits it once on flush, then clears', () => {
    const preview = createDragPreview();
    const commit = vi.fn();
    const seen = vi.fn();
    preview.subscribe(seen);
    const item = rectItem('a');
    for (let v = 1; v <= 40; v++) preview.set({ key: 'k', id: 'a', item, value: v }, commit);
    expect(preview.get()?.value).toBe(40);
    expect(commit).not.toHaveBeenCalled();
    preview.flush();
    expect(commit).toHaveBeenCalledTimes(1);
    expect(preview.get()).toBeNull();
    preview.flush();
    expect(commit).toHaveBeenCalledTimes(1); // nothing left to commit
    expect(seen).toHaveBeenCalledTimes(41); // 40 sets and one flush
  });

  it('cancel drops the preview without committing', () => {
    const preview = createDragPreview();
    const commit = vi.fn();
    preview.set({ key: 'k', id: 'a', item: rectItem('a'), value: 1 }, commit);
    preview.cancel();
    preview.flush();
    expect(commit).not.toHaveBeenCalled();
    expect(preview.get()).toBeNull();
  });

  it('a second control finishes the first one before it starts', () => {
    const preview = createDragPreview();
    const order: string[] = [];
    preview.set({ key: 'width', id: 'a', item: rectItem('a'), value: 1 }, () => order.push('width'));
    preview.set({ key: 'size', id: 'a', item: rectItem('a'), value: 2 }, () => order.push('size'));
    expect(order).toEqual(['width']);
    preview.flush();
    expect(order).toEqual(['width', 'size']);
  });
});

describe('slider drag on the editor store', () => {
  it('a whole drag is one store update and one undo step, applied only at the end', () => {
    const store = createEditorStore(layerOf([rectItem('a'), rectItem('b')]));
    const before = store.getState().history.present;
    let notified = 0;
    store.subscribe(() => notified++);

    const item = before.items[0]!;
    const input = previewSlider(store, item, 'width', withWidth);
    for (let w = 4; w <= 44; w++) input(w); // a 41-step drag
    // While dragging: the store, its history and so the saver have seen nothing.
    expect(notified).toBe(0);
    expect(store.getState().history.present).toBe(before);
    expect(store.getState().history.past).toHaveLength(0);
    // The shape and the number read the preview.
    expect(widthOf(store.getState().preview.get()?.item)).toBe(44);
    expect(store.getState().preview.get()?.key).toBe(inspectorKey('a', 'width'));

    store.getState().preview.flush(); // pointer up
    expect(notified).toBe(1); // one store update
    expect(store.getState().history.past).toHaveLength(1); // one undo step
    expect(widthOf(store.getState().history.present.items[0])).toBe(44);
    expect(store.getState().history.present.items[1]).toBe(before.items[1]); // the other item is untouched

    store.getState().undo();
    expect(store.getState().history.present).toBe(before);
    expect(store.getState().history.future).toHaveLength(1);
  });

  it('undo while a drag is still pending commits it first, then undoes that one step', () => {
    const store = createEditorStore(layerOf([rectItem('a')]));
    const original = store.getState().history.present;
    const input = previewSlider(store, original.items[0]!, 'width', withWidth);
    input(9);
    store.getState().undo();
    expect(store.getState().history.present).toBe(original);
    expect(store.getState().history.past).toHaveLength(0);
    expect(store.getState().preview.get()).toBeNull();
  });

  it('select, tool changes and replaceLayer settle the preview too', () => {
    const store = createEditorStore(layerOf([rectItem('a'), rectItem('b')]));
    previewSlider(store, store.getState().history.present.items[0]!, 'width', withWidth)(7);
    store.getState().select('b');
    expect(widthOf(store.getState().history.present.items[0])).toBe(7);
    expect(store.getState().preview.get()).toBeNull();

    previewSlider(store, store.getState().history.present.items[1]!, 'width', withWidth)(8);
    store.getState().setTool('rect');
    expect(widthOf(store.getState().history.present.items[1])).toBe(8);

    previewSlider(store, store.getState().history.present.items[0]!, 'width', withWidth)(9);
    const fresh = layerOf([]);
    store.getState().replaceLayer(fresh); // another layer: the old preview must not land on it
    expect(store.getState().history.present).toBe(fresh);
    expect(store.getState().preview.get()).toBeNull();
  });

  it('a drag whose commit changes nothing leaves no undo entry', () => {
    const store = createEditorStore(layerOf([rectItem('a')]));
    const item = store.getState().history.present.items[0]!;
    previewSlider(store, item, 'width', (it) => it)(3);
    store.getState().preview.flush();
    expect(store.getState().history.past).toHaveLength(0); // an identity change commits nothing
  });
});
