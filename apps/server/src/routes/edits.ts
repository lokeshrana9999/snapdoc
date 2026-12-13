import type { FastifyInstance } from 'fastify';
import { parseDocId, parseImageName } from '../http.js';
import type { Deps } from '../ports.js';
import { deleteEdit, getEdit, optionalEdit, saveEdit } from '../services/edits.js';

export function editRoutes(app: FastifyInstance, deps: Deps): void {
  const path = '/api/docs/:id/edits/:name';
  type P = { Params: { id: string; name: string } };

  app.get<P>(path, async (req, reply) => {
    const read = (req.query as { optional?: string }).optional === '1' ? optionalEdit : getEdit;
    const layer = read(deps, parseDocId(req.params.id), parseImageName(req.params.name));
    if (!layer) return reply.status(204).send();
    const { layerSha, content } = layer;
    return reply.type('application/json; charset=utf-8').header('ETag', `"${layerSha}"`).send(content);
  });

  app.put<P & { Body: unknown }>(path, async (req) =>
    saveEdit(deps, parseDocId(req.params.id), parseImageName(req.params.name), req.body),
  );

  app.delete<P>(path, async (req, reply) => {
    deleteEdit(deps, parseDocId(req.params.id), parseImageName(req.params.name));
    return reply.status(204).send();
  });
}
