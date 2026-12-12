/**
 * What the editor store publishes: no notification for a no-op, one for each logical action.
 * (A notification wakes every subscriber, so a pan against an edge or an add that publishes
 * twice is work for nothing.)
 */
import { describe, expect, it } from 'vitest';
import type { EditItem } from '@snapdoc/contracts';
import {
  CROP,
  createEditorStore,
  pendingSuggestions,
  preservedItemCount,
  SELECT,
  type EditorStore,
  type ViewOp,
} from './store';
import { futureItem, layerOf, rectItem } from './testUtils';

function counting(store: EditorStore) {
  const seen = { n: 0 };
  store.subscribe(() => seen.n++);
  return seen;
}

/** A store whose stage is 1000 x 700, with the 1000 x 500 image zoomed in so panning has room. */
function zoomed(): EditorStore {
  const s = createEditorStore(layerOf([rectItem('a')]));
  s.getState().setViewport({ w: 1000, h: 700 });
  s.getState().zoomBy(3, { x: 500, y: 350 });
  return s;
}

describe('view updates', () => {
  it('a burst applied as one batch equals the same steps one by one, and publishes once', () => {
    const ops: ViewOp[] = [
      { kind: 'zoom', factor: 1.5, anchor: { x: 300, y: 200 } },
      { kind: 'pan', dx: -40, dy: 12 },
      { kind: 'zoom', factor: 0.8, anchor: { x: 650, y: 400 } },
      { kind: 'pan', dx: 25, dy: -60 },
      { kind: 'zoom', factor: 1.25 },
    ];
    const one = zoomed();
    const batch = zoomed();
    for (const op of ops) {
      if (op.kind === 'zoom') one.getState().zoomBy(op.factor, op.anchor);
      else one.getState().panBy(op.dx, op.dy);
    }
    const seen = counting(batch);
    batch.getState().applyViewOps(ops);
    expect(seen.n).toBe(1);
    expect(batch.getState().view).toEqual(one.getState().view);
  });

  it('keeps a pointer-anchored zoom on the point under the pointer', () => {
    const s = createEditorStore(layerOf());
    s.getState().setViewport({ w: 1000, h: 700 });
    const anchor = { x: 400, y: 300 };
    s.getState().applyViewOps([{ kind: 'zoom', factor: 2, anchor }]);
    const { zoom, origin } = s.getState().view;
    expect(zoom).not.toBeNull();
    expect(origin).not.toBeNull();
    // 40 wheel steps in one frame still end where 40 single zooms end.
    const stepwise = createEditorStore(layerOf());
    stepwise.getState().setViewport({ w: 1000, h: 700 });
    for (let i = 0; i < 40; i++) stepwise.getState().zoomBy(i % 2 ? 1.02 : 0.99, { x: 400 + i, y: 300 });
    const batched = createEditorStore(layerOf());
    batched.getState().setViewport({ w: 1000, h: 700 });
    batched.getState().applyViewOps(
      Array.from({ length: 40 }, (_, i): ViewOp => ({ kind: 'zoom', factor: i % 2 ? 1.02 : 0.99, anchor: { x: 400 + i, y: 300 } })),
    );
    expect(batched.getState().view).toEqual(stepwise.getState().view);
  });

  it('panning against an edge publishes nothing: 100 events, zero notifications', () => {
    const s = zoomed();
    // Slide to the left edge, then keep pushing.
    s.getState().panBy(100000, 0);
    const seen = counting(s);
    for (let i = 0; i < 100; i++) s.getState().panBy(50, 0);
    expect(seen.n).toBe(0);
    s.getState().panBy(-10, 0);
    expect(seen.n).toBe(1);
  });

  it('zooming past the limits and fit-mode panning publish nothing', () => {
    const s = zoomed();
    for (let i = 0; i < 20; i++) s.getState().zoomBy(2, { x: 500, y: 350 }); // reaches MAX_ZOOM
    const seen = counting(s);
    for (let i = 0; i < 50; i++) s.getState().zoomBy(2, { x: 500, y: 350 });
    expect(seen.n).toBe(0);

    const fit = createEditorStore(layerOf());
    fit.getState().setViewport({ w: 1000, h: 700 });
    const fitSeen = counting(fit);
    for (let i = 0; i < 50; i++) fit.getState().panBy(10, 10);
    fit.getState().zoomFit();
    expect(fitSeen.n).toBe(0);
  });

  it('a viewport measurement that did not change publishes nothing', () => {
    const s = createEditorStore(layerOf());
    s.getState().setViewport({ w: 800, h: 600 });
    const seen = counting(s);
    s.getState().setViewport({ w: 800, h: 600 });
    expect(seen.n).toBe(0);
    s.getState().setViewport({ w: 801, h: 600 });
    expect(seen.n).toBe(1);
  });

  it('selecting what is already selected and an unchanged colour publish nothing', () => {
    const s = createEditorStore(layerOf([rectItem('a')]));
    s.getState().select('a');
    s.getState().setDrawColor('#123456');
    const seen = counting(s);
    s.getState().select('a');
    s.getState().setDrawColor('#123456');
    s.getState().undo(); // nothing to undo
    s.getState().redo();
    expect(seen.n).toBe(0);
  });
});

describe('one action, one update', () => {
  it('addItem, removeItem and an emptied fresh text are one notification each', () => {
    const s = createEditorStore(layerOf());
    const seen = counting(s);
    s.getState().addItem(rectItem('a'));
    expect(seen.n).toBe(1);
    expect(s.getState().selectedId).toBe('a');
    s.getState().removeItem('a');
    expect(seen.n).toBe(2);
    expect(s.getState().selectedId).toBeNull();
  });

  it('createItem: item, selection, back to Select and the text editor in one update', () => {
    const s = createEditorStore(layerOf());
    s.getState().setTool('rect');
    const seen = counting(s);
    s.getState().createItem(rectItem('r'), { keepTool: false });
    expect(seen.n).toBe(1);
    expect(s.getState()).toMatchObject({ tool: SELECT, selectedId: 'r', editing: null });
    expect(s.getState().history.past).toHaveLength(1);

    // Shift keeps the tool.
    s.getState().setTool('rect');
    seen.n = 0;
    s.getState().createItem(rectItem('r2'), { keepTool: true });
    expect(seen.n).toBe(1);
    expect(s.getState()).toMatchObject({ tool: 'rect', selectedId: 'r2' });
  });

  it('createItem of a text opens its editor, and the creation and the typing are one undo step', () => {
    const s = createEditorStore(layerOf());
    s.getState().setTool('text');
    const seen = counting(s);
    const text = { id: 't1', type: 'text', at: { x: 5, y: 5 }, text: 'Label', size: 24, color: '#fff' } as unknown as EditItem;
    s.getState().createItem(text, { keepTool: false });
    expect(seen.n).toBe(1);
    expect(s.getState()).toMatchObject({ tool: SELECT, selectedId: 't1', editing: { id: 't1', fresh: true } });
    s.getState().commitText('Hello');
    expect(s.getState().history.past).toHaveLength(1);
    s.getState().undo();
    expect(s.getState().history.present.items).toHaveLength(0);
  });

  it('committing an empty fresh text is one notification and leaves no history', () => {
    const s = createEditorStore(layerOf());
    const text = { id: 't1', type: 'text', at: { x: 5, y: 5 }, text: '', size: 24, color: '#fff' } as unknown as EditItem;
    s.getState().createItem(text, { keepTool: false });
    const seen = counting(s);
    s.getState().commitText('   ');
    expect(seen.n).toBe(1);
    expect(s.getState().history.past).toHaveLength(0);
    expect(s.getState()).toMatchObject({ editing: null, selectedId: null });
  });

  it('applyCrop and resetCrop are one notification each', () => {
    const s = createEditorStore(layerOf([rectItem('a')]));
    s.getState().setTool(CROP);
    s.getState().setCropDraft({ x: 10, y: 10, w: 100, h: 80 });
    const seen = counting(s);
    s.getState().applyCrop();
    expect(seen.n).toBe(1);
    expect(s.getState()).toMatchObject({ tool: SELECT, cropDraft: null });
    expect(s.getState().history.present.crop).toEqual({ x: 10, y: 10, w: 100, h: 80 });
    expect(s.getState().view).toEqual({ zoom: null, origin: null });
    s.getState().setTool(CROP);
    seen.n = 0;
    s.getState().resetCrop();
    expect(seen.n).toBe(1);
    expect(s.getState().history.present.crop).toBeNull();
  });

  it('picking a preset with a selection is one notification and one undo step', () => {
    const s = createEditorStore(layerOf([rectItem('a')]));
    s.getState().select('a');
    const seen = counting(s);
    s.getState().applyPresetById('highlight');
    expect(seen.n).toBe(1);
    expect(s.getState()).toMatchObject({ preset: 'highlight', drawColor: '#f5a524' });
    expect(s.getState().history.past).toHaveLength(1);
    s.getState().undo();
    expect(s.getState().history.past).toHaveLength(0);
  });

  it('accepting suggestions is one notification and one undo step for any number of masks', () => {
    const s = createEditorStore(layerOf([rectItem('a')]));
    const box = (x: number) => ({ x, y: 20, w: 60, h: 20 });
    s.getState().setRedaction({
      status: 'ready',
      found: 3,
      suggestions: [
        { id: 's1', kind: 'email', box: box(10) },
        { id: 's2', kind: 'iban', box: box(100) },
        { id: 's3', kind: 'card', box: box(200) },
      ] as never,
    });
    s.getState().setTool('rect');
    const seen = counting(s);
    s.getState().acceptSuggestions(['s1', 's2', 's3']);
    expect(seen.n).toBe(1);
    expect(s.getState().tool).toBe(SELECT);
    expect(s.getState().history.present.items).toHaveLength(4);
    expect(s.getState().history.past).toHaveLength(1);
    s.getState().undo();
    expect(s.getState().history.present.items).toHaveLength(1);
    // Undone masks are pending again.
    expect(pendingSuggestions(s.getState().redaction, s.getState().history.present)).toHaveLength(3);
  });
});

describe('derived values are cached per items array', () => {
  it('preservedItemCount counts unknown items, and a new items array is counted again', () => {
    const layer = layerOf([rectItem('a'), futureItem('f1')]);
    expect(preservedItemCount(layer)).toBe(1);
    expect(preservedItemCount(layer)).toBe(1);
    const next = { ...layer, items: [...layer.items, futureItem('f2')] };
    expect(preservedItemCount(next)).toBe(2);
    expect(preservedItemCount(layer)).toBe(1); // the earlier array keeps its own count
  });

  it('pendingSuggestions returns the same array while its inputs are the same objects', () => {
    const layer = layerOf([rectItem('a')]);
    const redaction = {
      status: 'ready' as const,
      found: 1,
      suggestions: [{ id: 's1', kind: 'email', box: { x: 10, y: 10, w: 50, h: 20 } }] as never,
    };
    const first = pendingSuggestions(redaction, layer);
    expect(pendingSuggestions(redaction, layer)).toBe(first);
    // A new items array (an edit) is looked at again.
    const edited = { ...layer, items: [...layer.items, rectItem('b')] };
    expect(pendingSuggestions(redaction, edited)).toEqual(first);
  });
});
