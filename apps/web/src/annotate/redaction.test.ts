import { describe, expect, it } from 'vitest';
import { defaultsForImage, getTool } from '@snapdoc/annotate';
import type { RedactionSuggestion } from '@snapdoc/contracts';
import { ApiError } from '../api';
import { createEditorStore, creationDefaults, pendingSuggestions, SELECT, suggestionToMask } from './store';
import { colorOf, withColor } from './Inspector';
import { layerOf, rectItem } from './testUtils';
import { KIND_LABEL, redactionErrorMessage } from './useRedactions';

const sug = (id: string, x: number): RedactionSuggestion => ({ id, kind: 'iban', box: { x, y: 10, w: 100, h: 20 } });

function ready(ids: string[] = ['a', 'b', 'c']) {
  const s = createEditorStore(layerOf());
  s.getState().setRedaction({ status: 'ready', suggestions: ids.map((id, i) => sug(id, i * 200)), found: ids.length });
  return s;
}

const pending = (s: ReturnType<typeof ready>) => pendingSuggestions(s.getState().redaction, s.getState().history.present);

describe('redaction suggestions in the editor store', () => {
  it('undoing an accepted mask shows its suggestion again; redo hides it', () => {
    const s = ready();
    s.getState().acceptSuggestions(['a', 'b']);
    expect(pending(s).map((x) => x.id)).toEqual(['c']);
    s.getState().undo();
    expect(pending(s).map((x) => x.id)).toEqual(['a', 'b', 'c']);
    s.getState().redo();
    expect(pending(s).map((x) => x.id)).toEqual(['c']);
  });

  it('hides suggestions outside the crop, and Mask all never masks outside it', () => {
    const s = createEditorStore(layerOf([], { x: 0, y: 0, w: 300, h: 500 }));
    s.getState().setRedaction({ status: 'ready', suggestions: [sug('in', 50), sug('out', 600)], found: 2 });
    expect(pending(s).map((x) => x.id)).toEqual(['in']);
    s.getState().acceptSuggestions(['in', 'out']);
    expect(s.getState().history.present.items).toHaveLength(1);
  });

  it('the Inspector colour reaches any tool with a top-level color (step), not only text', () => {
    const step = { id: 's1', type: 'step', at: { x: 10, y: 10 }, n: 1, size: 30, color: '#e5484d' } as never;
    expect(colorOf(step)).toBe('#e5484d');
    expect(colorOf(withColor(step, '#0091ff'))).toBe('#0091ff');
  });

  it('accepting all adds one mask per suggestion as ONE undo step and empties the list', () => {
    const s = ready();
    s.getState().acceptSuggestions(['a', 'b', 'c']);
    const items = s.getState().history.present.items;
    expect(items.map((i) => i.type)).toEqual(['mask', 'mask', 'mask']);
    expect(items.every((i) => getTool('mask')!.schema.safeParse(i).success)).toBe(true);
    expect(pending(s)).toEqual([]);
    expect(s.getState().redaction).toMatchObject({ status: 'ready', found: 3 });
    expect(s.getState().history.past).toHaveLength(1);
    s.getState().undo();
    expect(s.getState().history.present.items).toEqual([]);
  });

  it('masking a selection is ONE undo step: undo removes every mask, redo brings them all back', () => {
    const s = ready(['a', 'b', 'c', 'd']);
    s.getState().acceptSuggestions(['a', 'c']);
    const after = s.getState().history.present.items;
    expect(after.map((i) => i.type)).toEqual(['mask', 'mask']);
    expect(s.getState().history.past).toHaveLength(1);
    expect(pending(s).map((x) => x.id)).toEqual(['b', 'd']);
    s.getState().undo();
    expect(s.getState().history.present.items).toEqual([]);
    expect(pending(s).map((x) => x.id)).toEqual(['a', 'b', 'c', 'd']);
    s.getState().redo();
    expect(s.getState().history.present.items).toEqual(after);
    expect(pending(s).map((x) => x.id)).toEqual(['b', 'd']);
    // Mask all N afterwards is one more step, not N.
    s.getState().acceptSuggestions(pending(s).map((x) => x.id));
    expect(s.getState().history.present.items.map((i) => i.type)).toEqual(['mask', 'mask', 'mask', 'mask']);
    expect(s.getState().history.past).toHaveLength(2);
    s.getState().undo();
    expect(s.getState().history.present.items).toEqual(after);
  });

  it('candidates never enter the layer: pending, dismissed and ticked-but-unaccepted stay UI state', () => {
    const s = ready(['a', 'b', 'c']);
    const before = s.getState().history;
    s.getState().dismissSuggestion('b');
    expect(pending(s).map((x) => x.id)).toEqual(['a', 'c']);
    // Nothing committed: the very same history object, no entry, no item.
    expect(s.getState().history).toBe(before);
    s.getState().acceptSuggestions(['a']);
    const layer = s.getState().history.present;
    expect(layer.items).toHaveLength(1);
    // The saved layer holds the one accepted mask and none of the others, nor any suggestion id or kind.
    const saved = JSON.stringify(layer);
    for (const id of ['"a"', '"b"', '"c"', 'iban', 'suggest', 'dismiss', 'candidate', 'pending']) expect(saved).not.toContain(id);
    expect(layer.items.every((i) => i.type === 'mask')).toBe(true);
    // Dismissing after accepting, and closing the panel, still change no layer.
    const accepted = s.getState().history;
    s.getState().dismissSuggestion('c');
    s.getState().setRedaction({ status: 'idle' });
    expect(s.getState().history).toBe(accepted);
  });

  it('accepting one keeps the others; dismissing drops without drawing', () => {
    const s = ready();
    s.getState().acceptSuggestions(['b']);
    s.getState().dismissSuggestion('c');
    expect(s.getState().history.present.items).toHaveLength(1);
    expect(s.getState().selectedId).toBe(s.getState().history.present.items[0]!.id);
    expect(pending(s).map((x) => x.id)).toEqual(['a']);
  });

  it('a mask from a suggestion covers the whole suggested box, snapped outward', () => {
    const layer = layerOf();
    const b = suggestionToMask({ id: 'x', kind: 'secret', box: { x: 10.5, y: 20.2, w: 50, h: 10 } }, layer, 'id1');
    expect(b).toEqual({ id: 'id1', type: 'mask', box: { x: 10, y: 20, w: 51, h: 11 } });
  });

  it('accepting leaves draw tools for select, and does nothing unless suggestions are ready', () => {
    const s = ready(['a']);
    s.getState().setTool('rect');
    s.getState().acceptSuggestions(['a']);
    expect(s.getState().tool).toBe(SELECT);
    const idle = createEditorStore(layerOf());
    idle.getState().acceptSuggestions(['a']);
    idle.getState().dismissSuggestion('a');
    expect(idle.getState().history.present.items).toEqual([]);
    expect(idle.getState().redaction).toEqual({ status: 'idle' });
  });

  it('maps server errors to readable messages and labels every kind', () => {
    expect(redactionErrorMessage(new ApiError(503, 'ocr_unavailable', 'x'))).toMatch(/turned off/);
    expect(redactionErrorMessage(new ApiError(429, 'busy', 'x'))).toMatch(/busy/);
    expect(redactionErrorMessage(new Error('boom'))).toMatch(/Could not scan/);
    expect(Object.keys(KIND_LABEL).sort()).toEqual(['card', 'email', 'iban', 'phone', 'secret', 'tax_id']);
  });
});

describe('style presets in the editor store', () => {
  it('new shapes take the preset scale; the colour follows the preset', () => {
    const s = createEditorStore(layerOf());
    const layer = s.getState().history.present;
    const base = defaultsForImage(layer.source.width);
    s.getState().applyPresetById('highlight');
    expect(s.getState().preset).toBe('highlight');
    expect(s.getState().drawColor).toBe('#f5a524');
    const d = creationDefaults(layer, s.getState().drawColor, s.getState().preset);
    expect(d.color).toBe('#f5a524');
    expect(d.strokeWidth).toBeCloseTo(Math.max(1, base.strokeWidth * 2), 1);
    expect(creationDefaults(layer, '#123456')).toEqual({ ...base, color: '#123456' });
  });

  it('restyles the selected item as one undo step; unknown presets are ignored', () => {
    const s = createEditorStore(layerOf([rectItem('a')]));
    s.getState().select('a');
    s.getState().applyPresetById('subtle');
    expect((s.getState().history.present.items[0] as unknown as { style: { color: string } }).style.color).toBe('#0091ff');
    expect(s.getState().history.past).toHaveLength(1);
    s.getState().applyPresetById('nope');
    expect(s.getState().preset).toBe('subtle');
    expect(s.getState().history.past).toHaveLength(1);
  });

  it('addItems with no items commits nothing', () => {
    const s = createEditorStore(layerOf());
    s.getState().addItems([]);
    expect(s.getState().history.past).toHaveLength(0);
  });
});
