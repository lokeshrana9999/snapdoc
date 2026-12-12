import type { FastifyInstance } from 'fastify';
import { parseDocId, parseImageName } from '../http.js';
import type { RedactionService } from '../services/redact/suggest.js';
import { sameOriginPost } from './ai-guard.js';

/**
 * POST: OCR is compute, and the answer is not a resource to cache in the browser. Same-origin only,
 * so a page the user happens to visit cannot queue up to a minute of OCR per request.
 */
export function redactionRoutes(app: FastifyInstance, service: RedactionService): void {
  app.post<{ Params: { id: string; name: string } }>(
    '/api/docs/:id/images/:name/redactions',
    { onRequest: sameOriginPost },
    async (req) => service.suggest(parseDocId(req.params.id), parseImageName(req.params.name)),
  );
}
