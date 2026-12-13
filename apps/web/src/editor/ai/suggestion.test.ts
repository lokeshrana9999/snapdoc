// @vitest-environment node
/** F12: the highlight is one DecorationSet per range, reused by every transaction that changes nothing. */
import { TextSelection } from '@tiptap/pm/state';
import { describe, expect, it } from 'vitest';
import { aiSuggestionKey, setSuggestion, suggestionDecorations, writingHintPosition } from './suggestion';
import { atCaret, docOf, rangeOf, selecting, viewOn, withPlugins } from './testing';

it('offers the empty-line hint only on a focused, idle, noncomposing caret', () => {
  const state = withPlugins(atCaret(docOf(''), 1));
  expect(writingHintPosition(state, true, false)).toBe(1);
  expect(writingHintPosition(state, false, false)).toBeNull();
  expect(writingHintPosition(state, true, true)).toBeNull();
  const captured = state.apply(state.tr.setMeta(aiSuggestionKey, setSuggestion('r1', 1, 1)));
  expect(writingHintPosition(captured, true, false)).toBeNull();
  expect(writingHintPosition(atCaret(docOf('A paragraph.'), 1), true, false)).toBeNull();
});

const MD = 'Intro paragraph here.\n\nThe quick brown fox jumps over the lazy dog.\n\nOutro paragraph here.\n';

function staged() {
  const state = withPlugins(selecting(MD, 'brown fox'));
  const [from, to] = rangeOf(state.doc, 'brown fox');
  return { state: state.apply(state.tr.setMeta(aiSuggestionKey, setSuggestion('1', from, to))), from, to };
}

describe('suggestion decorations', () => {
  it('keeps a pinned insertion widget for a collapsed capture', () => {
    const view = viewOn('Choose now.', 'Choose');
    const pos = view.state.selection.to;
    view.dispatch(view.state.tr.setMeta(aiSuggestionKey, { type: 'set', runId: 'write', from: pos, to: pos }));
    const set = suggestionDecorations(view.state);
    expect(set?.find()).toHaveLength(1);
    expect(set?.find()[0]).toMatchObject({ from: pos, to: pos, spec: { key: 'write' } });
    view.dispatch(view.state.tr.setSelection(TextSelection.create(view.state.doc, 1)));
    expect(suggestionDecorations(view.state)).toBe(set);
    view.dispatch(view.state.tr.insertText('A', 1));
    expect(suggestionDecorations(view.state)).toBeNull();
  });
  it('draws nothing without a range', () => {
    expect(suggestionDecorations(withPlugins(selecting(MD, 'brown fox')))).toBeNull();
  });

  it('draws the range once and returns the same set for repeated reads', () => {
    const { state, from, to } = staged();
    const set = suggestionDecorations(state);
    expect(set?.find()).toHaveLength(1);
    expect(set?.find()[0]).toMatchObject({ from, to });
    expect(suggestionDecorations(state)).toBe(set);
  });

  it('keeps the same set across selection-only and metadata transactions', () => {
    const { state } = staged();
    const set = suggestionDecorations(state);
    const [a, b] = rangeOf(state.doc, 'lazy dog');
    const moved = state.apply(state.tr.setSelection(TextSelection.create(state.doc, a, b)));
    const withMeta = moved.apply(moved.tr.setMeta('anything', true));
    expect(suggestionDecorations(moved)).toBe(set);
    expect(suggestionDecorations(withMeta)).toBe(set);
    expect(aiSuggestionKey.getState(withMeta)?.range).toBe(aiSuggestionKey.getState(state)?.range);
  });

  it('a new set builds a new decoration; clear and a document edit remove it exactly once', () => {
    const { state, from, to } = staged();
    const first = suggestionDecorations(state);
    const reset = state.apply(state.tr.setMeta(aiSuggestionKey, setSuggestion('2', from, to)));
    const second = suggestionDecorations(reset);
    expect(second).not.toBe(first);
    expect(second?.find()).toHaveLength(1);

    const cleared = reset.apply(reset.tr.setMeta(aiSuggestionKey, { type: 'clear' }));
    expect(suggestionDecorations(cleared)).toBeNull();

    const edited = state.apply(state.tr.insertText('X', 1));
    expect(suggestionDecorations(edited)).toBeNull();
    expect(aiSuggestionKey.getState(edited)).toMatchObject({ range: null, stale: { runId: '1' } });
    // Sticky stale report: an appended no-op keeps it and still draws nothing.
    const after = edited.apply(edited.tr.setMeta('appended', true));
    expect(aiSuggestionKey.getState(after)?.stale).toBe(aiSuggestionKey.getState(edited)?.stale);
    expect(suggestionDecorations(after)).toBeNull();
  });

  it('a range that no longer fits the document draws nothing', () => {
    const state = withPlugins(selecting(MD, 'brown fox'));
    const bad = state.apply(state.tr.setMeta(aiSuggestionKey, setSuggestion('1', 5, 99999)));
    expect(suggestionDecorations(bad)).toBeNull();
    expect(suggestionDecorations(bad)).toBeNull();
  });
});
