import type { FastifyInstance } from 'fastify';
import { parseDocId, parseImageName } from '../http.js';
import type { RedactionService } from '../services/redact/suggest.js';

/** POST: OCR is compute, and the answer is not a resource to cache in the browser. */
export function redactionRoutes(app: FastifyInstance, service: RedactionService): void {
  app.post<{ Params: { id: string; name: string } }>('/api/docs/:id/images/:name/redactions', async (req) =>
    service.suggest(parseDocId(req.params.id), parseImageName(req.params.name)),
  );
}
