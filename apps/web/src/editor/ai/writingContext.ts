import {
  AI_SUMMARY_OUTLINE_MAX, AI_SUMMARY_PROSE_MAX, AI_SUMMARY_TOO_LONG, AI_WRITE_CONTEXT_CAP,
  AiSummaryRequestSchema, AiWriteRequestSchema, writingBudget, type AiSummaryRequest, type AiWriteRequest,
} from '@snapdoc/contracts';
import type { Node as PMNode } from '@tiptap/pm/model';
import { TextSelection, type EditorState } from '@tiptap/pm/state';
import { perfCount } from '../../perf';

export const WRITING_SITE_REASON = 'Move to a plain paragraph to write here.';
export const SUMMARY_SITE_REASON = 'Move to an empty paragraph to summarise the document.';
export const SUMMARY_EMPTY_REASON = 'Add some document text before summarising.';
export const WRITING_EXCLUSIONS = 'Images, OCR, annotations, maps, code, tables and link destinations are excluded.';

export interface WritingSite {
  doc: PMNode;
  from: number;
  to: number;
  index: number;
  blockFrom: number;
  blockTo: number;
  mode: AiWriteRequest['mode'];
}

function plainParagraph(node: PMNode): boolean {
  return node.type.name === 'paragraph'
    && (node.childCount === 0 || (node.childCount === 1 && node.firstChild?.isText === true && node.firstChild.marks.length === 0));
}

export function captureWritingSite(state: EditorState): WritingSite | null {
  const { doc, selection, storedMarks } = state;
  if (!(selection instanceof TextSelection) || !selection.empty || storedMarks?.length) return null;
  const { $from, from } = selection;
  if ($from.depth !== 1 || !plainParagraph($from.parent)) return null;
  return {
    doc, from, to: from, index: $from.index(0), blockFrom: $from.before(), blockTo: $from.after(),
    mode: $from.parent.content.size === 0 ? 'blocks' : 'inline',
  };
}

/** Check the remaining content locally, without applying a transaction or projecting context. */
export function isWritingSiteAfterRemoval(state: EditorState, from: number, to: number): boolean {
  if (from < 1 || to <= from || to > state.doc.content.size) return false;
  const $from = state.doc.resolve(from);
  if ($from.depth !== 1 || $from.parent.type.name !== 'paragraph' || to > $from.end()) return false;
  const content = $from.parent.content;
  const remaining = content.cut(0, $from.parentOffset).append(content.cut(to - $from.start()));
  return plainParagraph($from.parent.copy(remaining));
}

type LocalField = keyof AiWriteRequest['context'];
export interface WriteProjection {
  mode: AiWriteRequest['mode'];
  context: AiWriteRequest['context'];
  clipped: LocalField[];
}

export type SummaryProjection = { context: AiSummaryRequest['context'] } | { reason: string };

const containers = new Set(['bulletList', 'orderedList', 'listItem', 'taskList', 'taskItem', 'blockquote']);
const leafBlocks = new Set(['paragraph', 'heading']);
const heading = (node: PMNode) => node.type.name === 'heading';
const highSurrogate = /[\uD800-\uDBFF]/;
const lowSurrogate = /[\uDC00-\uDFFF]/;

function clip(text: string, limit: number, tail = false): string {
  if (text.length <= limit) return text;
  if (tail) {
    const cut = text.length - limit;
    return text.slice(lowSurrogate.test(text[cut] ?? '') ? cut + 1 : cut);
  }
  return text.slice(0, highSurrogate.test(text[limit - 1] ?? '') ? limit - 1 : limit);
}

function* children(node: PMNode, reverse: boolean): Generator<PMNode> {
  for (let i = 0; i < node.childCount; i++) yield node.child(reverse ? node.childCount - 1 - i : i);
}

function* visiblePieces(node: PMNode, reverse: boolean): Generator<string> {
  for (const child of children(node, reverse)) {
    if (child.isText && !child.marks.some((mark) => mark.type.name === 'code')) yield child.text ?? '';
    else if (child.type.name === 'hardBreak') yield '\n';
  }
}

function* visibleBlocks(node: PMNode, reverse: boolean): Generator<Iterable<string>> {
  if (leafBlocks.has(node.type.name)) yield visiblePieces(node, reverse);
  else if (containers.has(node.type.name)) for (const child of children(node, reverse)) yield* visibleBlocks(child, reverse);
}

function* withSeparators(blocks: Iterable<Iterable<string>>): Generator<string> {
  let hasBlock = false;
  for (const block of blocks) {
    let started = false;
    for (const piece of block) {
      if (piece === '') continue;
      if (hasBlock && !started) yield '\n';
      started = true;
      yield piece;
    }
    hasBlock ||= started;
  }
}

function bounded(pieces: Iterable<string>, limit: number, reverse = false) {
  let text = '';
  for (const piece of pieces) {
    const room = limit - text.length;
    const fragment = clip(piece, room, reverse);
    text = reverse ? fragment + text : text + fragment;
    if (piece.length > room) return { text, clipped: true };
  }
  return { text, clipped: false };
}

function titleOf(doc: PMNode): PMNode | undefined {
  for (const child of children(doc, false)) if (heading(child) && child.attrs.level === 1) return child;
}

function* nearby(site: WritingSite, reverse: boolean): Generator<Iterable<string>> {
  const step = reverse ? -1 : 1;
  for (let i = site.index + step; i >= 0 && i < site.doc.childCount; i += step) {
    const block = site.doc.child(i);
    if (heading(block)) return;
    yield* visibleBlocks(block, reverse);
  }
}

export function projectWriting(site: WritingSite): WriteProjection {
  perfCount('ai:writingProjection');
  const { doc, index, from, blockFrom } = site;
  let preceding: PMNode | undefined;
  for (let i = index - 1; i >= 0; i--) {
    const block = doc.child(i);
    if (heading(block)) {
      preceding = block;
      break;
    }
  }
  const title = titleOf(doc);
  const line = doc.child(index).textContent;
  const offset = from - blockFrom - 1;
  const cap = AI_WRITE_CONTEXT_CAP;
  const fields = {
    title: bounded(title ? visiblePieces(title, false) : [], cap.title),
    heading: bounded(preceding ? visiblePieces(preceding, false) : [], cap.heading),
    prefix: bounded([line.slice(0, offset)], cap.prefix, true),
    suffix: bounded([line.slice(offset)], cap.suffix),
    before: bounded(withSeparators(nearby(site, true)), cap.before, true),
    after: bounded(withSeparators(nearby(site, false)), cap.after),
  };
  return {
    mode: site.mode,
    context: {
      title: fields.title.text, heading: fields.heading.text, prefix: fields.prefix.text, suffix: fields.suffix.text,
      before: fields.before.text, after: fields.after.text,
    },
    clipped: (Object.keys(fields) as LocalField[]).filter((field) => fields[field].clipped),
  };
}

export function projectSummary(site: WritingSite): SummaryProjection {
  if (site.mode !== 'blocks') return { reason: SUMMARY_SITE_REASON };
  perfCount('ai:writingProjection');
  const outline: string[] = [];
  let title: string | undefined;
  let overflow = false;
  let seenProse = false;
  function* summaryBlocks(): Generator<Iterable<string>> {
    for (const block of children(site.doc, false)) {
      if (heading(block)) {
        const label = bounded(visiblePieces(block, false), AI_WRITE_CONTEXT_CAP.heading);
        if (label.clipped || outline.length === AI_SUMMARY_OUTLINE_MAX) {
          overflow = true;
          return;
        }
        if (block.attrs.level === 1) title ??= label.text;
        outline.push(label.text);
        yield [`[${outline.length}]`];
      } else {
        for (const pieces of visibleBlocks(block, false)) {
          yield (function* () {
            for (const piece of pieces) {
              seenProse ||= piece.trim() !== '';
              yield piece;
            }
          })();
        }
      }
    }
  }
  const prose = bounded(withSeparators(summaryBlocks()), AI_SUMMARY_PROSE_MAX);
  if (overflow || prose.clipped) return { reason: AI_SUMMARY_TOO_LONG };
  if (!seenProse) return { reason: SUMMARY_EMPTY_REASON };
  const context = { title: title ?? '', outline, prose: prose.text };
  return writingBudget({ feature: 'summarize', instruction: '', context }).fits ? { context } : { reason: AI_SUMMARY_TOO_LONG };
}

const budgetTrimOrder: LocalField[] = ['after', 'before', 'title', 'heading', 'suffix', 'prefix'];

export function writeRequest(projection: WriteProjection, instruction: string) {
  const parsed = AiWriteRequestSchema.safeParse({
    feature: 'write', mode: projection.mode, instruction, context: projection.context,
  });
  if (!parsed.success) return null;
  const request = parsed.data;
  const clipped = new Set(projection.clipped);
  for (const field of budgetTrimOrder) {
    if (writingBudget(request).fits) break;
    const original = request.context[field];
    if (!original) continue;
    const tail = field === 'before' || field === 'prefix';
    let low = 0;
    let high = original.length - 1;
    request.context[field] = '';
    if (writingBudget(request).fits) {
      while (low < high) {
        const mid = Math.ceil((low + high) / 2);
        request.context[field] = clip(original, mid, tail);
        if (writingBudget(request).fits) low = mid;
        else high = mid - 1;
      }
      request.context[field] = clip(original, low, tail);
    }
    clipped.add(field);
  }
  return writingBudget(request).fits ? { request, clipped: [...clipped] } : null;
}

export function summaryRequest(projection: SummaryProjection, instruction: string): AiSummaryRequest | null {
  if ('reason' in projection) return null;
  const parsed = AiSummaryRequestSchema.safeParse({ feature: 'summarize', instruction, context: projection.context });
  return parsed.success && writingBudget(parsed.data).fits ? parsed.data : null;
}
