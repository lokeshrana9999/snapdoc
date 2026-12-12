import { describe, expect, it } from 'vitest';
import { defaultsForImage, getTool } from '@snapdoc/annotate';
import type { RedactionSuggestion } from '@snapdoc/contracts';
import { ApiError } from '../api';
import { createEditorStore, creationDefaults, SELECT, suggestionToBlur } from './store';
import { layerOf, rectItem } from './testUtils';
import { KIND_LABEL, redactionErrorMessage } from './useRedactions';

const sug = (id: string, x: number): RedactionSuggestion => ({ id, kind: 'iban', box: { x, y: 10, w: 100, h: 20 } });

function ready(ids: string[] = ['a', 'b', 'c']) {
  const s = createEditorStore(layerOf());
  s.getState().setRedaction({ status: 'ready', suggestions: ids.map((id, i) => sug(id, i * 200)), found: ids.length });
  return s;
}

describe('redaction suggestions in the editor store', () => {
  it('accepting all adds one blur per suggestion as ONE undo step and empties the list', () => {
    const s = ready();
    s.getState().acceptSuggestions(['a', 'b', 'c']);
    const items = s.getState().history.present.items;
    expect(items.map((i) => i.type)).toEqual(['blur', 'blur', 'blur']);
    expect(items.every((i) => getTool('blur')!.schema.safeParse(i).success)).toBe(true);
    expect(s.getState().redaction).toMatchObject({ status: 'ready', suggestions: [], found: 3 });
    expect(s.getState().history.past).toHaveLength(1);
    s.getState().undo();
    expect(s.getState().history.present.items).toEqual([]);
  });

  it('accepting one keeps the others; dismissing drops without drawing', () => {
    const s = ready();
    s.getState().acceptSuggestions(['b']);
    s.getState().dismissSuggestion('c');
    expect(s.getState().history.present.items).toHaveLength(1);
    expect(s.getState().selectedId).toBe(s.getState().history.present.items[0]!.id);
    const r = s.getState().redaction;
    expect(r.status === 'ready' && r.suggestions.map((x) => x.id)).toEqual(['a']);
  });

  it('a blur from a suggestion covers the whole suggested box, snapped outward', () => {
    const layer = layerOf();
    const b = suggestionToBlur({ id: 'x', kind: 'secret', box: { x: 10.5, y: 20.2, w: 50, h: 10 } }, layer, 'id1');
    expect(b).toMatchObject({ id: 'id1', type: 'blur', mode: 'mosaic', box: { x: 10, y: 20, w: 51, h: 11 } });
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
    expect(Object.keys(KIND_LABEL).sort()).toEqual(['card', 'email', 'iban', 'secret', 'tax_id']);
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
