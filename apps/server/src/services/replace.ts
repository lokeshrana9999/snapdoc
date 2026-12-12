/**
 * Screenshot swap (phase 7.5d Refresh): point every reference to image `name` at the already
 * uploaded image `to`, store the (client-reprojected) edit layer for `to`, and record the swap.
 *
 * One transaction, shaped like restoreVersion (versions.ts): a "before" snapshot first (its id is
 * the undo), then the layer, the text (rev + 1) and a `manual` version carrying `replace` stats;
 * the markdown file is written last, so a failure leaves the disk untouched. The old original and
 * its edit layer are never modified, because restoring an older version needs them.
 */
import {
  imageNameFromSrc,
  type DocDetail,
  type ImageReplaceStats,
  type ReplaceImageRequest,
  type ReplaceImageResponse,
} from '@snapdoc/contracts';
import { parseMarkdown } from '@snapdoc/markdown';
import { sha256 } from '../hash.js';
import type { Deps, DocRow } from '../ports.js';
import { deriveTitle } from '../title.js';
import { loadRequiredDoc, storeOriginal, type LoadedDoc } from './docs.js';
import { saveEdit } from './edits.js';
import { DomainError } from './errors.js';
import { requireImage } from './images.js';
import { currentImages, printImageNames, recordSnapshot, snapshotOf } from './manifest.js';
import { toSummary } from './versions.js';

export const REPLACE_LABEL = 'Replaced screenshot';

export type ReplaceImageResult =
  | { kind: 'replaced'; response: ReplaceImageResponse }
  | { kind: 'conflict'; current: DocDetail; conflictVersionId: string }
  /** The markdown has no (rewritable) reference to `name`: HTTP 422. */
  | { kind: 'unreferenced' };

// ------------------------------------------------------------------ finding the references

interface Node {
  type: string;
  url?: string;
  value?: string;
  identifier?: string;
  children?: Node[];
  position?: { start: { offset?: number }; end: { offset?: number } };
}

const escapeRegExp = (text: string): string => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/**
 * Index in the text as parsed (BOM dropped, CRLF and lone CR as LF: normalizeSource) back to the
 * index in the text as written, so only the reference itself changes and the rest stays byte for byte.
 */
function sourceIndex(source: string): number[] {
  const map: number[] = [];
  for (let i = source.charCodeAt(0) === 0xfeff ? 1 : 0; i < source.length; i++) {
    if (source[i] === '\r' && source[i + 1] === '\n') continue;
    map.push(i);
  }
  map.push(source.length);
  return map;
}

interface Span { start: number; end: number }

/**
 * Where `./images/<name>` is written as a reference in the markdown, using the one markdown
 * parser (the same mdast tree the print path reads): inline images, the definitions that image
 * references use, and `<img src>` in raw HTML nodes. Code blocks and prose are never touched.
 */
function referenceSpans(markdown: string, name: string): Span[] {
  const root = parseMarkdown(markdown) as unknown as Node;
  const index = sourceIndex(markdown);
  const target = escapeRegExp(`./images/${name}`);
  const inline = new RegExp(`\\]\\(\\s*<?(${target})(?=[>\\s)])`);
  const definition = new RegExp(`^\\s*\\[[^\\]]*\\]:\\s*<?(${target})(?=[>\\s]|$)`);
  const html = new RegExp(`(<img\\b[^>]*?\\bsrc\\s*=\\s*["']?)(${target})(?=["'\\s>/])`, 'gi');

  const usedByImageReference = new Set<string>();
  const nodes: Node[] = [];
  const walk = (node: Node): void => {
    if (node.type === 'imageReference' && node.identifier) usedByImageReference.add(node.identifier);
    if (node.type === 'image' || node.type === 'definition' || node.type === 'html') nodes.push(node);
    for (const child of node.children ?? []) walk(child);
  };
  walk(root);

  const spans: Span[] = [];
  for (const node of nodes) {
    const from = node.position?.start.offset;
    const to = node.position?.end.offset;
    if (from === undefined || to === undefined) continue;
    const start = index[from]!;
    const text = markdown.slice(start, index[to]!);
    const add = (at: number, group: string): void => {
      spans.push({ start: start + at, end: start + at + group.length });
    };
    if (node.type === 'image') {
      if (!node.url || imageNameFromSrc(node.url) !== name) continue;
      const found = inline.exec(text);
      if (found) add(found.index + found[0].length - found[1]!.length, found[1]!);
    } else if (node.type === 'definition') {
      if (!node.identifier || !usedByImageReference.has(node.identifier)) continue;
      if (!node.url || imageNameFromSrc(node.url) !== name) continue;
      const found = definition.exec(text);
      if (found) add(found[0].length - found[1]!.length, found[1]!);
    } else {
      for (const found of text.matchAll(html)) add(found.index + found[1]!.length, found[2]!);
    }
  }
  return spans.sort((a, b) => a.start - b.start);
}

/** The markdown with every `./images/<name>` reference pointing at `to`, and how many were rewritten. */
export function rewriteReferences(markdown: string, name: string, to: string): { markdown: string; references: number } {
  const spans = referenceSpans(markdown, name);
  let out = markdown;
  for (const span of [...spans].reverse()) {
    out = `${out.slice(0, span.start)}./images/${to}${out.slice(span.end)}`;
  }
  return { markdown: out, references: spans.length };
}

// ------------------------------------------------------------------ the use case

export function replaceImage(deps: Deps, docId: string, name: string, request: ReplaceImageRequest): ReplaceImageResult {
  const { repo, versions, docs, clock, ids } = deps;
  const { to, layer, baseRev } = request;

  const result = repo.transaction((): ReplaceImageResult => {
    const current: LoadedDoc = loadRequiredDoc(deps, docId);
    const from = requireImage(deps, docId, name).info;
    const next = requireImage(deps, docId, to).info;
    if (name === to) throw new DomainError('invalid_body', '"to" must be a different image than the one replaced');

    const rewritten = rewriteReferences(current.markdown, name, to);

    if (baseRev !== current.row.rev) {
      // Same as a stale save: keep the swapped text as a `conflict` version, so the intent is not lost.
      const bytes = Buffer.from(rewritten.markdown, 'utf8');
      const mdSha = sha256(bytes);
      const conflictVersionId = versions.find(docId, mdSha, 'conflict') ?? (() => {
        const id = ids.uuid();
        repo.putBlob(mdSha, 'md', rewritten.markdown);
        versions.insert({
          id, docId, kind: 'conflict', label: `rejected swap at rev ${baseRev}`, mdSha, createdAt: clock.now().toISOString(),
        });
        return id;
      })();
      return {
        kind: 'conflict',
        current: { id: current.row.id, title: current.row.title, rev: current.row.rev, updatedAt: current.row.updated_at, markdown: current.markdown },
        conflictVersionId,
      };
    }

    // A reference written in a form the rewrite does not know would stay behind: refuse it.
    if (rewritten.references === 0 || printImageNames(rewritten.markdown).includes(name)) return { kind: 'unreferenced' };

    // Before-snapshot (the undo). It also lists `to`, so undoing puts back whatever layer `to` had.
    const beforeSha = storeOriginal(deps, current.bytes, current.lossy);
    const before = recordSnapshot(deps, {
      docId, markdown: current.markdown, textSha: beforeSha, kind: 'auto', label: 'before screenshot swap', extraImages: [to],
    }).row;

    // Taken after the before-snapshot, so the swap sorts newer than its undo even on one tick.
    const now = clock.now().toISOString();

    // The layer goes through the same validation as PUT /edits/:name (source, crop, size).
    if (layer) saveEdit(deps, docId, to, layer);
    else repo.deleteEdit(docId, to);

    const bytes = Buffer.from(rewritten.markdown, 'utf8');
    const row: DocRow = {
      id: docId, title: deriveTitle(rewritten.markdown, docId), rev: current.row.rev + 1, md_sha: sha256(bytes), updated_at: now,
    };
    repo.updateDoc(row);

    const textSha = storeOriginal(deps, bytes, false);
    const replace: ImageReplaceStats = {
      from: name, to, fromSha: from.sha256, toSha: next.sha256, edits: layer?.items.length ?? 0,
    };
    const snap = snapshotOf(docId, rewritten.markdown, currentImages(deps, docId, rewritten.markdown));
    const versionId = ids.uuid();
    versions.insert({
      id: versionId,
      docId,
      parentId: before.id,
      kind: 'manual',
      label: REPLACE_LABEL,
      mdSha: textSha,
      manifestSha: snap.manifestSha,
      editsJson: JSON.stringify(snap.images),
      statsJson: JSON.stringify({ ...snap.stats, replace }),
      createdAt: now,
    });

    // The file goes last: if anything above throws, nothing on disk has changed.
    docs.writeMarkdown(docId, bytes);
    return {
      kind: 'replaced',
      response: {
        rev: row.rev,
        updatedAt: now,
        markdown: rewritten.markdown,
        version: toSummary(versions.get(versionId)!),
        undoVersionId: before.id,
        replace,
        references: rewritten.references,
      },
    };
  });
  if (result.kind === 'replaced') deps.changes?.changed(docId);
  return result;
}
