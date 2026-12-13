/**
 * Selection eligibility for the inline AI actions (plans/ai-inline-plan.md, section 1).
 *
 * Pure: everything here reads an `EditorState` and nothing else, so it is tested in Node.
 *
 * Inline actions (rewrite, shorten, fix_grammar) accept a non-empty text selection inside ONE
 * paragraph or heading using local IDs for mixed marks. Turn into steps accepts exactly one whole top-level plain paragraph.
 */
import { AI_INPUT_CAP, type AiTransformFeature } from '@snapdoc/contracts';
import type { Mark, Node as PMNode } from '@tiptap/pm/model';
import { Mark as PMMark } from '@tiptap/pm/model';
import { TextSelection, type EditorState } from '@tiptap/pm/state';

export interface Captured {
  feature: AiTransformFeature;
  /** Selected range, including the leading and trailing whitespace. */
  from: number;
  to: number;
  /** Visible wording for review. The wire form adds local formatting IDs only when needed. */
  text: string;
  encoded?: string;
  spans?: readonly PMNode[];
  leading: string;
  trailing: string;
  /** Marks shared by every character of the selection (empty for steps). */
  marks: readonly Mark[];
  /** `state.doc` at capture time. A different reference later means the document changed. */
  doc: PMNode;
  /** Steps only: position before and after the whole paragraph node. */
  paragraphFrom?: number;
  paragraphTo?: number;
}

export interface Ineligible {
  ineligible: string;
}

export const AI_FEATURES: readonly AiTransformFeature[] = ['rewrite', 'shorten', 'fix_grammar', 'steps'];

export const MSG_STEPS_SHAPE = 'Select one complete paragraph to turn it into steps.';
export const MSG_STEPS_PLAIN = 'Turn into steps needs a plain paragraph: no formatting, links, code or images.';
export const MSG_NO_SELECTION = 'Select some text first.';
export const MSG_ONE_BLOCK = 'Select text within one paragraph.';
export const MSG_UNSUPPORTED = 'Select prose without images or hard breaks. Try the words beside the image.';
export const MSG_TABLE = "AI can't edit tables yet.";
export const MSG_STEPS_NEIGHBOUR = 'Turning this into steps would merge it with a neighbouring numbered list.';
export const MSG_TOO_LONG = 'This selection is too long for this action.';

const SUPPORTED_MARKS = new Set(['bold', 'italic', 'strike', 'link', 'code']);
/** Block containers a replaced paragraph may sit in. Tables and anything unknown are refused. */
const SAFE_ANCESTORS = new Set(['doc', 'blockquote', 'listItem', 'bulletList', 'orderedList', 'taskItem', 'taskList']);

const LEADING = /^\s+/;
const TRAILING = /\s+$/;

const isStepsFeature = (feature: AiTransformFeature): boolean => feature === 'steps';

/** Split a selected string into `{ leading, text, trailing }` around its surrounding whitespace. */
function splitWhitespace(raw: string): { leading: string; text: string; trailing: string } {
  const leading = LEADING.exec(raw)?.[0] ?? '';
  const rest = raw.slice(leading.length);
  const trailing = TRAILING.exec(rest)?.[0] ?? '';
  return { leading, text: rest.slice(0, rest.length - trailing.length), trailing };
}

export function captureSelection(state: EditorState, feature: AiTransformFeature): Captured | Ineligible {
  const steps = isStepsFeature(feature);
  const { selection } = state;
  if (!(selection instanceof TextSelection) || selection.empty) {
    return { ineligible: steps ? MSG_STEPS_SHAPE : MSG_NO_SELECTION };
  }
  const { $from } = selection;
  // Ctrl+Shift+Down also selects the break before the next block.
  const $to = selection.$to.parentOffset === 0 && selection.to === $from.end() + 2
    ? state.doc.resolve($from.end()) : selection.$to;
  if (!$from.sameParent($to)) return { ineligible: steps ? MSG_STEPS_SHAPE : MSG_ONE_BLOCK };

  const parent = $from.parent;
  if (!parent.isTextblock || (parent.type.name !== 'paragraph' && parent.type.name !== 'heading')) {
    return { ineligible: steps ? MSG_STEPS_SHAPE : MSG_UNSUPPORTED };
  }
  for (let depth = $from.depth - 1; depth >= 0; depth--) {
    const name = $from.node(depth).type.name;
    if (!SAFE_ANCESTORS.has(name)) {
      return { ineligible: name.startsWith('table') ? MSG_TABLE : steps ? MSG_STEPS_SHAPE : MSG_UNSUPPORTED };
    }
  }

  // Every node under the selection must be text; collect the mark sets to compare.
  const fromOffset = $from.parentOffset;
  const toOffset = $to.parentOffset;
  let raw = '';
  let mixed = false;
  let marks: readonly Mark[] | undefined;
  let offset = 0;
  for (let i = 0; i < parent.childCount; i++) {
    const child = parent.child(i);
    const start = offset;
    offset += child.nodeSize;
    if (offset <= fromOffset || start >= toOffset) continue;
    const unsupported = child.marks.find(m => !SUPPORTED_MARKS.has(m.type.name));
    if (unsupported) return { ineligible: 'Select text without the ' + unsupported.type.name + ' mark. Try a shorter selection.' };
    if (!child.isText) {
      return { ineligible: steps ? MSG_STEPS_PLAIN : MSG_UNSUPPORTED };
    }
    if (marks !== undefined && !PMMark.sameSet(marks, child.marks)) {
      if (steps) return { ineligible: MSG_STEPS_PLAIN };
      mixed = true;
    }
    marks = child.marks;
    raw += (child.text ?? '').slice(Math.max(fromOffset - start, 0), toOffset - start);
  }
  if (marks === undefined || raw.length === 0) return { ineligible: steps ? MSG_STEPS_SHAPE : MSG_NO_SELECTION };

  const { leading, text, trailing } = splitWhitespace(raw);
  if (text.length === 0) return { ineligible: steps ? MSG_STEPS_SHAPE : MSG_NO_SELECTION };
  if (text.length > AI_INPUT_CAP[feature]) return { ineligible: MSG_TOO_LONG };

  const base = { feature, from: selection.from, to: $to.pos, text, leading, trailing, doc: state.doc };
  if (!steps && /[⟪⟫]/.test(text)) return { ineligible: 'Select text without ⟪ or ⟫. Try a shorter selection.' };
  if (!steps && mixed) {
    // Never send link destinations or let the provider supply attributes.
    const spans: PMNode[] = [];
    let encoded = '';
    parent.content.cut(fromOffset + leading.length, toOffset - trailing.length).forEach(node => {
      if (!node.marks.length) encoded += node.text;
      else {
        const id = spans.push(node);
        encoded += '⟪m' + id + '⟫' + node.text + '⟪/m' + id + '⟫';
      }
    });
    if (encoded.length > AI_INPUT_CAP[feature]) return { ineligible: MSG_TOO_LONG };
    return { ...base, marks: [], encoded, spans };
  }
  if (!steps) return { ...base, marks };

  // Turn into steps: one whole, plain, top-level paragraph.
  if (parent.type.name !== 'paragraph' || $from.depth !== 1) return { ineligible: MSG_STEPS_SHAPE };
  if (fromOffset !== 0 || toOffset !== parent.content.size) return { ineligible: MSG_STEPS_SHAPE };
  if (marks.length > 0) return { ineligible: MSG_STEPS_PLAIN };
  const index = $from.index(0);
  const prev = state.doc.maybeChild(index - 1);
  const next = state.doc.maybeChild(index + 1);
  if (prev?.type.name === 'orderedList' || next?.type.name === 'orderedList') return { ineligible: MSG_STEPS_NEIGHBOUR };
  return { ...base, marks, paragraphFrom: $from.before(1), paragraphTo: $from.after(1) };
}

/** The reason an action cannot run on the current selection, or null when it can. */
export function ineligibleReason(state: EditorState, feature: AiTransformFeature): string | null {
  const result = captureSelection(state, feature);
  return 'ineligible' in result ? result.ineligible : null;
}
