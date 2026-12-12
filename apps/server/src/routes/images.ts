import type { FastifyInstance } from 'fastify';
import {
  ImageMimeSchema,
  MAX_IMAGE_BYTES,
  ReplaceImageRequestSchema,
  etagForRev,
  type ReplaceImageResponse,
  type SaveConflict,
} from '@snapdoc/contracts';
import { HttpError, parseDocId, parseImageName } from '../http.js';
import type { Deps } from '../ports.js';
import { getImage, listImages, uploadImage } from '../services/images.js';
import { replaceImage } from '../services/replace.js';

export function imageRoutes(app: FastifyInstance, deps: Deps): void {
  // Raw-body upload: hand the bytes through untouched, capped at MAX_IMAGE_BYTES.
  for (const mime of ImageMimeSchema.options) {
    app.addContentTypeParser(mime, { parseAs: 'buffer', bodyLimit: MAX_IMAGE_BYTES }, (_req, body, done) => {
      done(null, body);
    });
  }

  app.get<{ Params: { id: string } }>('/api/docs/:id/images', async (req) =>
    listImages(deps, parseDocId(req.params.id)),
  );

  app.post<{ Params: { id: string }; Body: unknown }>('/api/docs/:id/images', async (req, reply) => {
    const id = parseDocId(req.params.id);
    const declared = (req.headers['content-type'] ?? '').split(';')[0]?.trim().toLowerCase() ?? '';
    const { existed, info } = uploadImage(deps, id, declared, req.body);
    return reply.status(existed ? 200 : 201).send(info);
  });

  // Screenshot swap: the new image is already uploaded; layers can be large, so the body limit matches an edit layer.
  app.post<{ Params: { id: string; name: string }; Body: unknown }>(
    '/api/docs/:id/images/:name/replace',
    { bodyLimit: 5 * 1024 * 1024 },
    async (req, reply) => {
      const id = parseDocId(req.params.id);
      const name = parseImageName(req.params.name);
      const parsed = ReplaceImageRequestSchema.safeParse(req.body);
      if (!parsed.success) {
        throw new HttpError(400, 'invalid_body', 'Body must be {"to": image name, "layer": edit layer | null, "baseRev": number}');
      }
      const result = replaceImage(deps, id, name, parsed.data);
      if (result.kind === 'conflict') {
        const body: SaveConflict = { error: 'conflict', current: result.current, conflictVersionId: result.conflictVersionId };
        return reply.status(409).header('ETag', etagForRev(result.current.rev)).send(body);
      }
      if (result.kind === 'unreferenced') {
        throw new HttpError(422, 'not_referenced', `The document does not reference "${name}"`);
      }
      const body: ReplaceImageResponse = result.response;
      return reply.header('ETag', etagForRev(body.rev)).send(body);
    },
  );

  app.get<{ Params: { id: string; name: string } }>('/api/docs/:id/images/:name', async (req, reply) => {
    const image = getImage(deps, parseDocId(req.params.id), parseImageName(req.params.name));
    const etag = `"${image.sha256}"`;
    reply
      .header('ETag', etag)
      .header('X-Content-Type-Options', 'nosniff')
      .header('Cache-Control', image.immutable ? 'public, max-age=31536000, immutable' : 'no-cache');
    if (req.headers['if-none-match']?.split(',').some((t) => t.trim().replace(/^W\//, '') === etag)) {
      return reply.status(304).send();
    }
    return reply.type(image.mime).send(image.readBytes());
  });
}
