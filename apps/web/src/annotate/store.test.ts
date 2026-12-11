import { describe, expect, it } from 'vitest';
import type { EditLayer } from '@snapdoc/contracts';
import { createEditorStore, preservedItemCount, SELECT, CROP, stageWindow } from './store';
import { layerOf, rectItem, futureItem } from './testUtils';
import { planSave } from './saveLayer';

const items = (layer: EditLayer) => layer.items.map((i) => i.id);

describe('editor store', () => {
  it('addItem selects the item and undo/redo restore layer and selection', () => {
    const s = createEditorStore(layerOf());
    s.getState().addItem(rectItem('a'));
    expect(s.getState().selectedId).toBe('a');
    s.getState().undo();
    expect(items(s.getState().history.present)).toEqual([]);
    expect(s.getState().selectedId).toBeNull();
    s.getState().redo();
    expect(items(s.getState().history.present)).toEqual(['a']);
  });

  it('updateItem is immutable: the old layer and item objects are untouched', () => {
    const a = rectItem('a');
    const s = createEditorStore(layerOf([a]));
    const before = s.getState().history.present;
    s.getState().updateItem('a', (i) => ({ ...i, box: { x: 50, y: 50, w: 10, h: 10 } }));
    expect(s.getState().history.present).not.toBe(before);
    expect(before.items[0]).toBe(a);
    expect((a as unknown as { box: { x: number } }).box.x).toBe(10);
  });

  it('inspector changes with a coalesce key become one undo step', () => {
    const s = createEditorStore(layerOf([rectItem('a')]));
    for (const w of [4, 5, 6, 7]) {
      s.getState().updateItem('a', (i) => ({ ...i, style: { color: '#fff', width: w } }), { coalesce: 'insp:a:width' });
    }
    expect(s.getState().history.past).toHaveLength(1);
    s.getState().undo();
    expect((s.getState().history.present.items[0] as unknown as { style: { width: number } }).style.width).toBe(3);
  });

  it('keeps items of an unknown type, in place and unchanged, through every edit', () => {
    const future = futureItem();
    const snapshot = JSON.stringify(future);
    const s = createEditorStore(layerOf([rectItem('a'), future, rectItem('b')]));
    s.getState().updateItem('a', (i) => ({ ...i, style: { color: '#000', width: 9 } }));
    s.getState().removeItem('b');
    s.getState().addItem(rectItem('c'));
    // a real crop with a draft, while the unknown item is in the layer
    s.getState().setTool(CROP);
    s.getState().setCropDraft({ x: 10, y: 10, w: 100, h: 80 });
    s.getState().applyCrop();
    expect(s.getState().history.present.crop).toEqual({ x: 10, y: 10, w: 100, h: 80 });
    expect(s.getState().history.present.items[1]).toBe(future);
    s.getState().undo();
    expect(s.getState().history.present.crop).toBeNull();
    s.getState().redo();
    expect(s.getState().history.present.crop).toEqual({ x: 10, y: 10, w: 100, h: 80 });
    const present = s.getState().history.present;
    expect(items(present)).toEqual(['a', 'future1', 'c']);
    expect(present.items[1]).toBe(future);
    expect(JSON.stringify(present.items[1])).toBe(snapshot);
    expect(preservedItemCount(present)).toBe(1);
  });

  it('a malformed blur still counts as a visible, editable item (drawn solid), not as preserved', () => {
    const malformed = { id: 'bad', type: 'blur', box: { x: 1, y: 1, w: 50, h: 20 }, mode: 'sparkle' };
    expect(preservedItemCount(layerOf([malformed, futureItem()]))).toBe(1);
  });

  it('removeItem clears the selection and is undoable', () => {
    const s = createEditorStore(layerOf([rectItem('a')]));
    s.getState().select('a');
    s.getState().removeItem('a');
    expect(s.getState().selectedId).toBeNull();
    s.getState().undo();
    expect(items(s.getState().history.present)).toEqual(['a']);
  });

  describe('text editing', () => {
    const textItem = { id: 't', type: 'text', at: { x: 5, y: 5 }, text: 'Text', size: 20, color: '#000' };

    it('a fresh text item and its typing are one undo step', () => {
      const s = createEditorStore(layerOf());
      s.getState().addItem(textItem, { coalesce: 'create:t', window: Infinity });
      s.getState().startTextEdit('t', true);
      s.getState().commitText('Hello\nworld');
      expect(s.getState().history.past).toHaveLength(1);
      expect((s.getState().history.present.items[0] as unknown as { text: string }).text).toBe('Hello\nworld');
      s.getState().undo();
      expect(items(s.getState().history.present)).toEqual([]);
    });

    it('empty text deletes the item; for a fresh item nothing is left in the history', () => {
      const s = createEditorStore(layerOf());
      s.getState().addItem(textItem, { coalesce: 'create:t', window: Infinity });
      s.getState().startTextEdit('t', true);
      s.getState().commitText('   ');
      expect(items(s.getState().history.present)).toEqual([]);
      expect(s.getState().history.past).toHaveLength(0);
      expect(s.getState().editing).toBeNull();
    });

    it('editing an existing text is its own undo step; emptying it is undoable', () => {
      const s = createEditorStore(layerOf([textItem]));
      s.getState().startTextEdit('t');
      s.getState().commitText('Changed');
      expect(s.getState().history.past).toHaveLength(1);
      s.getState().startTextEdit('t');
      s.getState().commitText('');
      expect(items(s.getState().history.present)).toEqual([]);
      s.getState().undo();
      expect((s.getState().history.present.items[0] as unknown as { text: string }).text).toBe('Changed');
    });

    it('unchanged text commits nothing', () => {
      const s = createEditorStore(layerOf([textItem]));
      s.getState().startTextEdit('t');
      s.getState().commitText('Text');
      expect(s.getState().history.past).toHaveLength(0);
    });
  });

  describe('crop', () => {
    it('crop mode starts from the full image, apply stores an integer in-bounds crop, undo removes it', () => {
      const s = createEditorStore(layerOf());
      s.getState().setTool(CROP);
      expect(s.getState().cropDraft).toEqual({ x: 0, y: 0, w: 1000, h: 500 });
      s.getState().setCropDraft({ x: 100.4, y: 50.6, w: 5000, h: 200.2 });
      s.getState().applyCrop();
      const { crop } = s.getState().history.present;
      expect(crop).toEqual({ x: 100, y: 51, w: 900, h: 200 });
      expect(s.getState().tool).toBe(SELECT);
      s.getState().undo();
      expect(s.getState().history.present.crop).toBeNull();
    });

    it('applying a full-image crop stores null, reset clears an existing crop', () => {
      const s = createEditorStore(layerOf([rectItem('a')], { x: 10, y: 10, w: 100, h: 100 }));
      s.getState().setTool(CROP);
      expect(s.getState().cropDraft).toEqual({ x: 10, y: 10, w: 100, h: 100 });
      s.getState().resetCrop();
      expect(s.getState().history.present.crop).toBeNull();
      s.getState().applyCrop();
      expect(s.getState().history.present.crop).toBeNull();
    });

    it('cancel leaves the layer alone; the stage window follows the mode; items keep native coords', () => {
      const crop = { x: 10, y: 20, w: 300, h: 200 };
      const s = createEditorStore(layerOf([rectItem('a', 40, 40)], crop));
      s.getState().setTool(CROP);
      s.getState().setCropDraft({ x: 0, y: 0, w: 50, h: 50 });
      expect(stageWindow(s.getState().history.present, true)).toEqual({ x: 0, y: 0, w: 1000, h: 500 });
      s.getState().cancelCrop();
      expect(s.getState().history.present.crop).toEqual(crop);
      expect(stageWindow(s.getState().history.present, false)).toEqual(crop);
      expect((s.getState().history.present.items[0] as unknown as { box: { x: number } }).box.x).toBe(40);
    });
  });

  describe('empty layer detection', () => {
    it('no items and no crop deletes the stored edit; any item, crop or unknown item keeps it', () => {
      expect(planSave(layerOf())).toBe('delete');
      expect(planSave(layerOf([], { x: 0, y: 0, w: 1000, h: 500 }))).toBe('delete');
      expect(planSave(layerOf([], { x: 0, y: 0, w: 10, h: 10 }))).toBe('put');
      expect(planSave(layerOf([rectItem('a')]))).toBe('put');
      expect(planSave(layerOf([futureItem()]))).toBe('put');
    });

    it('adding then undoing back to nothing is an empty layer again', () => {
      const s = createEditorStore(layerOf());
      s.getState().addItem(rectItem('a'));
      expect(planSave(s.getState().history.present)).toBe('put');
      s.getState().undo();
      expect(planSave(s.getState().history.present)).toBe('delete');
    });
  });

  it('draw colour follows the last pick and the tool leaves crop mode cleanly', () => {
    const s = createEditorStore(layerOf());
    s.getState().setDrawColor('#0091ff');
    expect(s.getState().drawColor).toBe('#0091ff');
    s.getState().setTool('rect');
    expect(s.getState().tool).toBe('rect');
    s.getState().setTool(CROP);
    s.getState().setTool(SELECT);
    expect(s.getState().cropDraft).toBeNull();
  });

  it('zoom: buttons leave fit mode, fit restores it', () => {
    const s = createEditorStore(layerOf());
    s.getState().setViewport({ w: 1200, h: 800 });
    s.getState().zoomBy(0.5);
    expect(s.getState().view.zoom).not.toBeNull();
    s.getState().zoomFit();
    expect(s.getState().view.zoom).toBeNull();
  });
});
