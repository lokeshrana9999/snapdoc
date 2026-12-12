/** Test helpers shared by the AI editor tests (Node, no DOM). Not imported by app code. */
import { getSchema } from '@tiptap/core';
import { history, redo, undo } from '@tiptap/pm/history';
import { Node as PMNode } from '@tiptap/pm/model';
import { EditorState, TextSelection, type Plugin, type Transaction } from '@tiptap/pm/state';
import { extensions, markdownToPM, pmToMarkdown, type PMDoc } from '@snapdoc/markdown';
import type { ReplacementTarget } from './replacement';
import { createSuggestionPlugin, reportStale } from './suggestion';

export const schema = getSchema(extensions);

export const docOf = (md: string): PMNode => PMNode.fromJSON(schema, markdownToPM(md));

export const toMd = (doc: PMNode): string => pmToMarkdown(doc.toJSON() as PMDoc);

export function atCaret(doc: PMNode, pos: number): EditorState {
  return EditorState.create({ doc, selection: TextSelection.create(doc, pos) });
}

/** Add a real empty root paragraph to a parsed document, as Enter in the editor would. */
export function emptyParagraphBefore(doc: PMNode, index: number): EditorState {
  const state = EditorState.create({ doc });
  let pos = 0;
  for (let i = 0; i < index; i++) pos += doc.child(i).nodeSize;
  const tr = state.tr.insert(pos, schema.nodes.paragraph!.create());
  return state.apply(tr.setSelection(TextSelection.create(tr.doc, pos + 1)));
}

/** `[from, to)` of the first occurrence of `needle` inside a single text block. */
export function rangeOf(doc: PMNode, needle: string, from = 0): [number, number] {
  let found: [number, number] | undefined;
  doc.descendants((node, pos) => {
    if (found || !node.isTextblock) return !found;
    const text = node.textBetween(0, node.content.size, undefined, '￼');
    const i = text.indexOf(needle, from);
    if (i >= 0) found = [pos + 1 + i, pos + 1 + i + needle.length];
    return false;
  });
  if (!found) throw new Error(`no text block contains ${JSON.stringify(needle)}`);
  return found;
}

/** A state with a text selection spanning `needle`. */
export function selecting(md: string, needle: string): EditorState {
  const doc = docOf(md);
  const [a, b] = rangeOf(doc, needle);
  return EditorState.create({ doc, selection: TextSelection.create(doc, a, b) });
}

/** A state whose selection runs from the start of `startNeedle` to the end of `endNeedle`. */
export function selectingBetween(md: string, startNeedle: string, endNeedle: string): EditorState {
  const doc = docOf(md);
  const a = rangeOf(doc, startNeedle)[0];
  const b = rangeOf(doc, endNeedle)[1];
  return EditorState.create({ doc, selection: TextSelection.create(doc, a, b) });
}

/** The editor's real history and the suggestion plugin, on a plain state. */
export const withPlugins = (state: EditorState, extra: Plugin[] = []): EditorState =>
  EditorState.create({ doc: state.doc, selection: state.selection, plugins: [history(), createSuggestionPlugin(), ...extra] });

export interface FakeView extends ReplacementTarget {
  state: EditorState;
  log: Transaction[];
  focusCount: number;
  focus(): void;
}

/**
 * A minimal stand-in for EditorView: dispatch + state, and the same stale report the plugin view
 * makes after every state update (appended transactions are applied by `state.apply`).
 */
export function fakeView(state: EditorState): FakeView {
  const view: FakeView = {
    state,
    log: [],
    focusCount: 0,
    focus() {
      view.focusCount++;
    },
    dispatch(tr: Transaction) {
      view.log.push(tr);
      const prev = view.state;
      view.state = prev.apply(tr);
      reportStale(view, prev);
    },
  };
  return view;
}

/** A view on `md` with history + suggestion plugins (plus `extra`) and `needle` selected. */
export const viewOn = (md: string, needle: string, extra: Plugin[] = []): FakeView =>
  fakeView(withPlugins(selecting(md, needle), extra));

export function select(view: FakeView, needle: string): void {
  const [a, b] = rangeOf(view.state.doc, needle);
  view.dispatch(view.state.tr.setSelection(TextSelection.create(view.state.doc, a, b)));
}

export function type(view: FakeView, at: number, text: string): void {
  view.dispatch(view.state.tr.insertText(text, at));
}

export function undoOnce(view: FakeView): boolean {
  return undo(view.state, (tr) => view.dispatch(tr));
}

export function redoOnce(view: FakeView): boolean {
  return redo(view.state, (tr) => view.dispatch(tr));
}
