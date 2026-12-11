import type { FastifyInstance } from 'fastify';
import { ImageMimeSchema, MAX_IMAGE_BYTES } from '@snapdoc/contracts';
import { parseDocId, parseImageName } from '../http.js';
import type { Deps } from '../ports.js';
import { getImage, listImages, uploadImage } from '../services/images.js';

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
