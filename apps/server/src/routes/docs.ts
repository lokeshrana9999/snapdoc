import { randomUUID } from 'node:crypto';
import type { FastifyInstance } from 'fastify';
import {
  api,
  etagForRev,
  revFromIfMatch,
  SaveDocRequestSchema,
  type DocDetail,
  type DocSummary,
  type SaveConflict,
  type SaveDocResponse,
} from '@snapdoc/contracts';
import { listLiveDocs, loadDoc, pathsFor, storeOriginal, type AppContext } from '../context.js';
import { HttpError, parseDocId } from '../http.js';
import type { DocRow } from '../store/db.js';
import { atomicWrite, sha256 } from '../store/files.js';
import { deriveTitle } from '../title.js';

function summary(row: DocRow): DocSummary {
  return { id: row.id, title: row.title, rev: row.rev, updatedAt: row.updated_at };
}

export function docsRoutes(app: FastifyInstance, ctx: AppContext): void {
  app.get(api.docs(), async (): Promise<DocSummary[]> => listLiveDocs(ctx).map(summary));

  app.get<{ Params: { id: string } }>('/api/docs/:id', async (req, reply) => {
    const id = parseDocId(req.params.id);
    const doc = loadDoc(ctx, id);
    if (!doc) throw new HttpError(404, 'not_found', `No document "${id}"`);
    reply.header('ETag', etagForRev(doc.row.rev)).header('Cache-Control', 'no-cache');
    if (revFromIfMatch(req.headers['if-none-match']) === doc.row.rev) return reply.status(304).send();
    const body: DocDetail = { ...summary(doc.row), markdown: doc.markdown };
    return body;
  });

  app.put<{ Params: { id: string }; Body: unknown }>('/api/docs/:id', async (req, reply) => {
    const id = parseDocId(req.params.id);
    const header = req.headers['if-match'];
    if (header === undefined || header === '') {
      throw new HttpError(428, 'precondition_required', 'If-Match header with the revision you edited from is required');
    }
    const baseRev = revFromIfMatch(header);
    if (baseRev === null) throw new HttpError(400, 'invalid_if_match', 'If-Match must look like "<rev>"');
    const parsed = SaveDocRequestSchema.safeParse(req.body);
    if (!parsed.success) throw new HttpError(400, 'invalid_body', 'Body must be {"markdown": string}');
    const { markdown } = parsed.data;
    // A lone surrogate cannot be written as UTF-8; it would silently become U+FFFD.
    if (!markdown.isWellFormed()) {
      throw new HttpError(400, 'invalid_body', 'markdown contains unpaired surrogate code units');
    }

    const current = loadDoc(ctx, id);
    if (!current) throw new HttpError(404, 'not_found', `No document "${id}"`);

    // "Unchanged" is judged against what the client received. For a file that is not valid UTF-8
    // that is the lossy text, so saving it back untouched must not rewrite (and convert) the file.
    const bytes = Buffer.from(markdown, 'utf8');
    const unchanged = current.lossy ? markdown === current.markdown : bytes.equals(current.bytes);
    if (unchanged) {
      // Also covers a retry after a lost response, where the client's rev is already one behind.
      const same: SaveDocResponse = { rev: current.row.rev, updatedAt: current.row.updated_at, written: false };
      return reply.header('ETag', etagForRev(same.rev)).send(same);
    }

    // Stale revision: keep the rejected text as a conflict version so neither side is lost.
    if (baseRev !== current.row.rev) {
      const mdSha = sha256(bytes);
      const versionId = ctx.repo.transaction(() => {
        const existing = ctx.repo.findVersion(id, mdSha, 'conflict');
        if (existing) return existing;
        const created = randomUUID();
        ctx.repo.putBlob(mdSha, 'md', markdown);
        ctx.repo.insertVersion({
          id: created,
          docId: id,
          kind: 'conflict',
          label: `rejected at rev ${baseRev}`,
          mdSha,
          createdAt: new Date().toISOString(),
        });
        return created;
      });
      const detail: DocDetail = { ...summary(current.row), markdown: current.markdown };
      const body: SaveConflict = { error: 'conflict', current: detail, conflictVersionId: versionId };
      return reply.status(409).header('ETag', etagForRev(current.row.rev)).send(body);
    }

    const now = new Date().toISOString();
    const next: DocRow = {
      id,
      title: deriveTitle(markdown, id),
      rev: current.row.rev + 1,
      md_sha: sha256(bytes),
      updated_at: now,
    };
    ctx.repo.transaction(() => {
      // The text being replaced always survives in the blob store (raw bytes if it was not UTF-8).
      const oldSha = storeOriginal(ctx, current.bytes, current.lossy);
      if (current.lossy && !ctx.repo.findVersion(id, oldSha, 'import')) {
        ctx.repo.insertVersion({
          id: randomUUID(),
          docId: id,
          kind: 'import',
          label: 'original file was not valid UTF-8',
          mdSha: oldSha,
          createdAt: now,
        });
      }
      atomicWrite(pathsFor(ctx, id).markdown, bytes);
      ctx.repo.updateDoc(next);
    });
    const saved: SaveDocResponse = { rev: next.rev, updatedAt: now, written: true };
    return reply.header('ETag', etagForRev(next.rev)).send(saved);
  });
}
