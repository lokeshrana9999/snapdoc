// @vitest-environment node
/** The upload and flow placeholder plugins hand back the same set when nothing relevant happened. */
import { describe, expect, it } from 'vitest';
import { EditorState, TextSelection, type Plugin } from '@tiptap/pm/state';
import type { DecorationSet } from '@tiptap/pm/view';
import { docOf } from './ai/testing';
import { UploadPlaceholders } from './imageInsert';
import { addFlowPlaceholder, createFlowPlaceholderPlugin, flowPlaceholderKey, flowPlaceholderPos, removeFlowPlaceholder } from './flow/insert';

// Adding an upload placeholder builds its element right away; the plugin needs only a bare one.
(globalThis as { document?: unknown }).document ??= { createElement: () => ({}) };

const uploadPlugin = (): Plugin<DecorationSet> => (UploadPlaceholders.config.addProseMirrorPlugins as unknown as () => Plugin<DecorationSet>[])()[0]!;
const setOf = (state: EditorState, plugin: Plugin<DecorationSet>) => plugin.getState(state) as DecorationSet;

describe('upload placeholders', () => {
  it('keeps the same set for selection-only and unrelated metadata transactions', () => {
    const plugin = uploadPlugin();
    let state = EditorState.create({ doc: docOf('Hello world\n'), plugins: [plugin] });
    state = state.apply(state.tr.setMeta(plugin, { add: { id: {}, pos: 3, label: 'a.png' } }));
    const set = setOf(state, plugin);
    expect(set.find()).toHaveLength(1);
    state = state.apply(state.tr.setSelection(TextSelection.create(state.doc, 5)));
    state = state.apply(state.tr.setMeta('other', 1));
    expect(setOf(state, plugin)).toBe(set);
  });

  it('still moves with the text, adds several and removes the one asked for', () => {
    const plugin = uploadPlugin();
    let state = EditorState.create({ doc: docOf('Hello world\n'), plugins: [plugin] });
    const one = {};
    const two = {};
    state = state.apply(state.tr.setMeta(plugin, { add: { id: one, pos: 3, label: 'a.png' } }));
    state = state.apply(state.tr.setMeta(plugin, { add: { id: two, pos: 6, label: 'b.png' } }));
    state = state.apply(state.tr.insertText('XY', 1));
    expect(setOf(state, plugin).find().map((d) => d.from).sort()).toEqual([5, 8]);
    state = state.apply(state.tr.setMeta(plugin, { remove: one }));
    expect(setOf(state, plugin).find().map((d) => d.from)).toEqual([8]);
  });
});

describe('flow placeholder', () => {
  it('keeps the same set for selection-only and unrelated metadata transactions', () => {
    const plugin = createFlowPlaceholderPlugin();
    let state = EditorState.create({ doc: docOf('Hello world\n'), plugins: [plugin] });
    // The flow placeholder builds its element lazily, so no DOM is needed to add it.
    state = state.apply(addFlowPlaceholder(state, 3));
    const set = flowPlaceholderKey.getState(state)!;
    expect(flowPlaceholderPos(state)).toBe(3);
    state = state.apply(state.tr.setSelection(TextSelection.create(state.doc, 5)));
    state = state.apply(state.tr.setMeta('other', 1));
    expect(flowPlaceholderKey.getState(state)).toBe(set);
  });

  it('still follows the text, and goes when removed', () => {
    const plugin = createFlowPlaceholderPlugin();
    let state = EditorState.create({ doc: docOf('Hello world\n'), plugins: [plugin] });
    state = state.apply(addFlowPlaceholder(state, 3));
    state = state.apply(state.tr.insertText('XY', 1));
    expect(flowPlaceholderPos(state)).toBe(5);
    state = state.apply(removeFlowPlaceholder(state));
    expect(flowPlaceholderPos(state)).toBeNull();
  });
});
