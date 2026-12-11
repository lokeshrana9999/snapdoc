import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import type { FastifyInstance } from 'fastify';
import { ImageMimeSchema, MAX_IMAGE_BYTES, srcFromImageName, type ImageInfo } from '@snapdoc/contracts';
import { pathsFor, requireDoc, type AppContext } from '../context.js';
import { HttpError, parseDocId, parseImageName } from '../http.js';
import { findImage, listImages } from '../images.js';
import {
  atomicWrite,
  contentAddressedName,
  hasValidTrailer,
  isContentAddressedName,
  MAX_IMAGE_PIXELS,
  mimeFromName,
  probeImage,
  sha256,
} from '../store/files.js';

const IMAGE_MIMES = ImageMimeSchema.options;

export function imageRoutes(app: FastifyInstance, ctx: AppContext): void {
  // Raw-body upload: hand the bytes through untouched, capped at MAX_IMAGE_BYTES.
  for (const mime of IMAGE_MIMES) {
    app.addContentTypeParser(mime, { parseAs: 'buffer', bodyLimit: MAX_IMAGE_BYTES }, (_req, body, done) => {
      done(null, body);
    });
  }

  app.get<{ Params: { id: string } }>('/api/docs/:id/images', async (req): Promise<ImageInfo[]> => {
    const id = parseDocId(req.params.id);
    requireDoc(ctx, id);
    return listImages(ctx, id);
  });

  app.post<{ Params: { id: string }; Body: Buffer }>('/api/docs/:id/images', async (req, reply) => {
    const id = parseDocId(req.params.id);
    requireDoc(ctx, id);
    const declared = (req.headers['content-type'] ?? '').split(';')[0]?.trim().toLowerCase() ?? '';
    const bytes = req.body;
    if (!Buffer.isBuffer(bytes) || bytes.length === 0) {
      throw new HttpError(415, 'unsupported_media_type', 'Request body is empty or not an image');
    }
    // Trust the bytes, not the header: the real type must be a supported image and match the header.
    const probed = probeImage(bytes);
    if (!probed) throw new HttpError(415, 'unsupported_media_type', 'Body is not a PNG, JPEG, GIF or WebP image');
    if (probed.mime !== declared) {
      throw new HttpError(415, 'media_type_mismatch', `Content-Type is ${declared} but the bytes are ${probed.mime}`);
    }

    if (probed.width * probed.height > MAX_IMAGE_PIXELS) {
      throw new HttpError(413, 'image_too_large', `Image is ${probed.width}x${probed.height}; the limit is 100 megapixels`);
    }
    if (!hasValidTrailer(bytes, probed.mime)) {
      throw new HttpError(415, 'invalid_image', 'Image file is truncated or corrupt');
    }

    const sha = sha256(bytes);
    const name = contentAddressedName(sha, probed.mime);
    const { imagesDir } = pathsFor(ctx, id);
    const target = path.join(imagesDir, name);
    const existed = existsSync(target);
    if (!existed) atomicWrite(target, bytes);
    const info: ImageInfo = {
      name,
      src: srcFromImageName(name),
      width: probed.width,
      height: probed.height,
      sha256: sha,
      editSha: ctx.repo.getEdit(id, name)?.layer_sha ?? null,
    };
    return reply.status(existed ? 200 : 201).send(info);
  });

  app.get<{ Params: { id: string; name: string } }>('/api/docs/:id/images/:name', async (req, reply) => {
    const id = parseDocId(req.params.id);
    const name = parseImageName(req.params.name);
    requireDoc(ctx, id);
    const found = findImage(ctx, id, name);
    const mime = mimeFromName(name);
    if (!found || !mime) throw new HttpError(404, 'not_found', `No image "${name}" in "${id}"`);
    const etag = `"${found.info.sha256}"`;
    reply
      .header('ETag', etag)
      .header('X-Content-Type-Options', 'nosniff')
      .header(
        'Cache-Control',
        isContentAddressedName(name) ? 'public, max-age=31536000, immutable' : 'no-cache',
      );
    if (req.headers['if-none-match']?.split(',').some((t) => t.trim().replace(/^W\//, '') === etag)) {
      return reply.status(304).send();
    }
    return reply.type(mime).send(readFileSync(found.file));
  });
}
