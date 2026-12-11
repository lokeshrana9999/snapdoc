import type { FastifyInstance } from 'fastify';
import { Readable } from 'node:stream';
import {
  api,
  etagForRev,
  revFromIfMatch,
  SaveDocRequestSchema,
  type SaveConflict,
  type SaveDocResponse,
} from '@snapdoc/contracts';
import { HttpError, parseDocId } from '../http.js';
import type { Deps } from '../ports.js';
import { getDoc, listLiveDocs, saveDoc } from '../services/docs.js';
import { renderDocPdf } from '../services/export.js';

export function docsRoutes(app: FastifyInstance, deps: Deps): void {
  app.get(api.docs(), async () => listLiveDocs(deps));

  app.get<{ Params: { id: string } }>('/api/docs/:id/export.pdf', async (req, reply) => {
    const id = parseDocId(req.params.id);
    const pdf = await renderDocPdf(deps, id);
    return reply.type('application/pdf')
      .header('Content-Disposition', `attachment; filename="${id}.pdf"`)
      .header('Content-Length', pdf.bytes.length)
      .header('Cache-Control', 'no-store')
      .send(Readable.from([pdf.bytes]));
  });

  app.get<{ Params: { id: string } }>('/api/docs/:id', async (req, reply) => {
    const doc = getDoc(deps, parseDocId(req.params.id));
    reply.header('ETag', etagForRev(doc.rev)).header('Cache-Control', 'no-cache');
    if (revFromIfMatch(req.headers['if-none-match']) === doc.rev) return reply.status(304).send();
    return doc;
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

    const result = saveDoc(deps, { id, baseRev, markdown: parsed.data.markdown });
    if (result.kind === 'conflict') {
      const body: SaveConflict = { error: 'conflict', current: result.current, conflictVersionId: result.conflictVersionId };
      return reply.status(409).header('ETag', etagForRev(result.current.rev)).send(body);
    }
    const body: SaveDocResponse = { rev: result.rev, updatedAt: result.updatedAt, written: result.kind === 'saved' };
    return reply.header('ETag', etagForRev(result.rev)).send(body);
  });
}
