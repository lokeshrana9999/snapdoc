import { isWellFormedUnicode, type AiWritingMode } from '@snapdoc/contracts';
import { markdownToPM, parseMarkdown, validateWriting, type PMDoc } from '@snapdoc/markdown';
import { Fragment, Node as PMNode, Slice, type Schema } from '@tiptap/pm/model';
import { Selection, TextSelection, type EditorState } from '@tiptap/pm/state';
import { perfNow, perfTime } from '../../perf';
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
  const trailing = (trailingWord.test(text) || /[.!?,;:)]$/.test(text)) && leadingWord.test(after) ? ' ' : '';
  const inserted = leading + text + trailing;
  if (site.doc.child(site.index).childCount === 1 && !isLiteralParagraph(before + inserted + after)) return null;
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

type InsertionResult = PreparedInsertion | { invalid: string };

function proposeInsertion(state: EditorState, site: WritingSite, mode: AiWritingMode, answer: string):
{ prepared: PreparedInsertion; proposed: PMNode } | { invalid: string } {
  if (state.doc !== site.doc) return { invalid: INSERT_STALE };
  const validated = validateWriting(mode, answer);
  if (!validated.ok || (mode === 'inline') !== (site.mode === 'inline')) return { invalid: INSERT_UNSAFE };
  try {
    const { schema } = state;
    const prepared = mode === 'inline' ? prepareInline(schema, site, validated.text) : prepareBlocks(schema, site, validated.text);
    if (prepared) {
      const proposed = site.doc.replace(prepared.from, prepared.to, new Slice(prepared.content, 0, 0));
      proposed.check();
      return { prepared, proposed };
    }
  } catch {
    // The installed schema or codec cannot represent the proposed insertion.
  }
  return { invalid: INSERT_UNSAFE };
}

/** Verify exactly the proposed document, including all existing neighbours, away from the view. */
export function prepareInsertion(state: EditorState, site: WritingSite, mode: AiWritingMode, answer: string): InsertionResult {
  const proposal = proposeInsertion(state, site, mode, answer);
  if ('invalid' in proposal) return proposal;
  const { proposed, prepared } = proposal;
  try {
    const blocks: PMNode[] = [];
    proposed.forEach((block) => blocks.push(block));
    if (proposed.eq(roundTrip(state.schema, blocks))) return prepared;
  } catch {
    // The checked proposal must survive serialization and parsing.
  }
  return { invalid: INSERT_UNSAFE };
}

interface CodecReply {
  decoded: PMDoc;
  durationMs: number;
}

function verifyInWorker(proposed: PMDoc, signal: AbortSignal): Promise<CodecReply | null> {
  return new Promise((resolve) => {
    signal.throwIfAborted();
    const worker = new Worker(new URL('./insertion.worker.ts', import.meta.url), { type: 'module' });
    let settled = false;
    const finish = (reply: CodecReply | null) => {
      if (settled) return;
      settled = true;
      clearTimeout(deadline);
      signal.removeEventListener('abort', abort);
      worker.terminate();
      resolve(reply);
    };
    const abort = () => finish(null);
    // The server deadline has ended. Bound even a worker that never posts a reply.
    const deadline = setTimeout(abort, 15_000);
    signal.addEventListener('abort', abort, { once: true });
    worker.onmessage = (event: MessageEvent<CodecReply | null>) => finish(event.data);
    worker.onerror = () => finish(null);
    worker.onmessageerror = () => finish(null);
    try {
      worker.postMessage(proposed);
    } catch {
      finish(null);
    }
  });
}

/** Run the full Markdown codec off the editor thread and verify the returned document with its schema. */
export async function prepareInsertionAsync(
  state: EditorState, site: WritingSite, mode: AiWritingMode, answer: string, signal: AbortSignal,
): Promise<InsertionResult> {
  if (typeof Worker === 'undefined') return prepareInsertion(state, site, mode, answer);
  const start = perfNow();
  const proposal = proposeInsertion(state, site, mode, answer);
  if ('invalid' in proposal) return proposal;
  const { prepared, proposed } = proposal;
  try {
    const pending = verifyInWorker(proposed.toJSON() as PMDoc, signal);
    const beforeWorkerMs = perfNow() - start;
    const result = await pending;
    if (result && !signal.aborted) {
      const afterWorker = perfNow();
      const equal = proposed.eq(PMNode.fromJSON(state.schema, result.decoded));
      perfTime('ai:prepareInsertion', beforeWorkerMs + perfNow() - afterWorker);
      perfTime('ai:insertionCodec', result.durationMs);
      if (equal) return prepared;
    }
  } catch {
    // An unavailable worker or failed validation leaves Accept disabled.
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
