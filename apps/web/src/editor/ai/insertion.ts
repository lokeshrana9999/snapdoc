import { isWellFormedUnicode, type AiWritingMode } from '@snapdoc/contracts';
import { markdownToPM, parseMarkdown, validateWriting } from '@snapdoc/markdown';
import { Fragment, Node as PMNode, Slice, type Schema } from '@tiptap/pm/model';
import { Selection, TextSelection, type EditorState } from '@tiptap/pm/state';
import { dispatchAccepted, markAccepted, roundTrip, type ReplacementTarget } from './replacement';
import type { WritingSite } from './writingContext';

export const INSERT_UNSAFE = 'Cannot safely insert this reply.';
export const INSERT_STALE = 'Document changed. Draft closed.';

interface PreparedRange {
  doc: PMNode;
  from: number;
  to: number;
  content: Fragment;
}

export type PreparedInsertion = PreparedRange & (
  | { kind: 'write_inline'; before: string; inserted: string; after: string }
  | { kind: 'write_blocks' }
);

const isList = (node: PMNode | null | undefined) =>
  node?.type.name === 'orderedList' || node?.type.name === 'bulletList' || node?.type.name === 'taskList';
const leadingWord = /^[\p{L}\p{N}]/u;
const trailingWord = /[\p{L}\p{N}]$/u;

function isLiteralParagraph(text: string): boolean {
  const literal = text.trim();
  if (!isWellFormedUnicode(literal)) return false;
  const blocks = parseMarkdown(literal).children;
  const paragraph = blocks[0];
  const first = paragraph?.type === 'paragraph' ? paragraph.children[0] : undefined;
  return blocks.length === 1 && paragraph?.type === 'paragraph' && paragraph.children.length === 1
    && first?.type === 'text' && first.value === literal;
}

function prepareInline(schema: Schema, site: WritingSite, text: string): PreparedInsertion | null {
  const line = site.doc.child(site.index).textContent;
  const offset = site.from - site.blockFrom - 1;
  const before = line.slice(0, offset);
  const after = line.slice(offset);
  const leading = trailingWord.test(before) && leadingWord.test(text) ? ' ' : '';
  const trailing = trailingWord.test(text) && leadingWord.test(after) ? ' ' : '';
  const inserted = leading + text + trailing;
  if (!isLiteralParagraph(before + inserted + after)) return null;
  return {
    kind: 'write_inline', doc: site.doc, from: site.from, to: site.to, content: Fragment.from(schema.text(inserted)),
    before, inserted, after,
  };
}

function prepareBlocks(schema: Schema, site: WritingSite, text: string): PreparedInsertion | null {
  const decoded = PMNode.fromJSON(schema, markdownToPM(text));
  decoded.check();
  const { content } = decoded;
  const { doc, index, blockFrom, blockTo } = site;
  if ((isList(content.firstChild) && isList(doc.maybeChild(index - 1)))
    || (isList(content.lastChild) && isList(doc.maybeChild(index + 1)))) return null;
  return { kind: 'write_blocks', doc, from: blockFrom, to: blockTo, content };
}

/** Verify exactly the proposed document, including all existing neighbours, away from the view. */
export function prepareInsertion(state: EditorState, site: WritingSite, mode: AiWritingMode, answer: string):
PreparedInsertion | { invalid: string } {
  if (state.doc !== site.doc) return { invalid: INSERT_STALE };
  const validated = validateWriting(mode, answer);
  if (!validated.ok || (mode === 'inline') !== (site.mode === 'inline')) return { invalid: INSERT_UNSAFE };
  try {
    const { schema } = state;
    const prepared = mode === 'inline' ? prepareInline(schema, site, validated.text) : prepareBlocks(schema, site, validated.text);
    if (prepared) {
      const proposed = site.doc.replace(prepared.from, prepared.to, new Slice(prepared.content, 0, 0));
      proposed.check();
      const blocks: PMNode[] = [];
      proposed.forEach((block) => blocks.push(block));
      if (proposed.eq(roundTrip(schema, blocks))) return prepared;
    }
  } catch {
    // The installed schema or codec cannot represent the proposed insertion.
  }
  return { invalid: INSERT_UNSAFE };
}

export function applyInsertion(view: ReplacementTarget, prepared: PreparedInsertion): boolean {
  return dispatchAccepted(view, prepared.doc, (state) => {
    const tr = state.tr.replaceWith(prepared.from, prepared.to, prepared.content);
    const end = tr.doc.resolve(prepared.from + prepared.content.size);
    tr.setSelection(prepared.kind === 'write_inline' ? TextSelection.create(tr.doc, end.pos) : Selection.near(end, -1));
    return markAccepted(tr);
  });
}
