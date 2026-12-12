/**
 * The code block's language label: a `data-language` attribute on the `<pre>`, which editor.css
 * draws in the corner. Editor-only; nothing here enters the document.
 *
 * The decorations live in plugin state. A transaction that does not change the document returns
 * the same set (no scan); one that does maps the set and rescans only the changed ranges.
 */
import type { Node as PMNode } from '@tiptap/pm/model';
import { Plugin, PluginKey, type Transaction } from '@tiptap/pm/state';
import {
  AddMarkStep,
  AddNodeMarkStep,
  AttrStep,
  DocAttrStep,
  RemoveMarkStep,
  RemoveNodeMarkStep,
  type Step,
} from '@tiptap/pm/transform';
import { Decoration, DecorationSet } from '@tiptap/pm/view';
import { perfCount } from '../perf';

export const codeLanguageKey = new PluginKey<DecorationSet>('codeLanguageLabel');

function labelOf(node: PMNode, pos: number): Decoration | null {
  const language: unknown = node.attrs.language;
  if (node.type.name !== 'codeBlock' || typeof language !== 'string' || !language) return null;
  return Decoration.node(pos, pos + node.nodeSize, { 'data-language': language });
}

/** Decorations for every code block that overlaps `[from, to]` (the whole document when omitted). */
function scan(doc: PMNode, from = 0, to = doc.content.size): Decoration[] {
  const found: Decoration[] = [];
  doc.nodesBetween(Math.max(0, from - 1), Math.min(doc.content.size, to + 1), (node, pos) => {
    if (node.type.name === 'codeBlock') {
      const label = labelOf(node, pos);
      if (label) found.push(label);
      return false;
    }
    // Code blocks are textblocks: nothing below a textblock can hold one.
    return !node.isTextblock;
  });
  return found;
}

/** The whole document, from scratch (counted: this is the work the perf harness watches). */
export function buildCodeLanguageSet(doc: PMNode): DecorationSet {
  perfCount('decorations:codeLanguage');
  return DecorationSet.create(doc, scan(doc));
}

/**
 * Ranges of the new document that this transaction touched, or `null` when a step is of a kind
 * whose reach is unknown (then the caller rescans everything).
 */
function changedRanges(tr: Transaction): Array<[number, number]> | null {
  const ranges: Array<[number, number]> = [];
  for (let i = 0; i < tr.steps.length; i++) {
    const step = tr.steps[i] as Step;
    const later = tr.mapping.slice(i + 1);
    let moved = false;
    step.getMap().forEach((_oldStart, _oldEnd, newStart, newEnd) => {
      moved = true;
      ranges.push([later.map(newStart, -1), later.map(newEnd, 1)]);
    });
    if (!moved) {
      // Mark steps and doc attribute steps cannot move, retype or re-label a code block.
      if (step instanceof AddMarkStep || step instanceof RemoveMarkStep || step instanceof DocAttrStep) continue;
      // An attribute step names its node: that node's own range is what changed.
      if (step instanceof AttrStep) {
        ranges.push([later.map(step.pos, -1), later.map(step.pos + 1, 1)]);
        continue;
      }
      // Node mark steps do not touch attributes either; any other step with no map is unknown.
      if (step instanceof AddNodeMarkStep || step instanceof RemoveNodeMarkStep) continue;
      return null;
    }
  }
  return ranges;
}

/** The next set for `tr`: the same object when the document did not change. */
export function applyCodeLanguage(tr: Transaction, previous: DecorationSet): DecorationSet {
  if (!tr.docChanged) return previous;
  const ranges = changedRanges(tr);
  if (ranges === null) return buildCodeLanguageSet(tr.doc);
  let set = previous.map(tr.mapping, tr.doc);
  const size = tr.doc.content.size;
  let rescanned = false;
  for (const [a, b] of ranges) {
    const from = Math.max(0, Math.min(a, size));
    const to = Math.max(from, Math.min(b, size));
    const stale = set.find(from, to);
    const fresh = scan(tr.doc, from, to);
    if (!stale.length && !fresh.length) continue;
    if (!rescanned) {
      rescanned = true;
      perfCount('decorations:codeLanguage');
    }
    if (stale.length) set = set.remove(stale);
    if (fresh.length) set = set.add(tr.doc, fresh);
  }
  return set;
}

/** The plugin alone, so tests can run it on a plain EditorState. */
export function createCodeLanguagePlugin(): Plugin<DecorationSet> {
  return new Plugin<DecorationSet>({
    key: codeLanguageKey,
    state: {
      init: (_config, state) => buildCodeLanguageSet(state.doc),
      apply: (tr, previous) => applyCodeLanguage(tr, previous),
    },
    props: { decorations: (state) => codeLanguageKey.getState(state) },
  });
}
