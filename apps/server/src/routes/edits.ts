import type { FastifyInstance } from 'fastify';
import { EditLayerSchema, type SaveEditResponse } from '@snapdoc/contracts';
import { requireDoc, type AppContext } from '../context.js';
import { HttpError, parseDocId, parseImageName } from '../http.js';
import { findImage } from '../images.js';
import { sha256 } from '../store/files.js';

const MAX_LAYER_BYTES = 4 * 1024 * 1024;

/** JSON with object keys sorted at every depth; array order (z-order) is preserved. */
export function canonicalJson(value: unknown): string {
  return JSON.stringify(sortKeys(value));
}

function sortKeys(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(sortKeys);
  if (value !== null && typeof value === 'object') {
    const out: Record<string, unknown> = Object.create(null) as Record<string, unknown>;
    for (const key of Object.keys(value).sort()) out[key] = sortKeys((value as Record<string, unknown>)[key]);
    return out;
  }
  return value;
}

export function editRoutes(app: FastifyInstance, ctx: AppContext): void {
  const path = '/api/docs/:id/edits/:name';
  type P = { Params: { id: string; name: string } };

  app.get<P>(path, async (req, reply) => {
    const id = parseDocId(req.params.id);
    const name = parseImageName(req.params.name);
    requireDoc(ctx, id);
    const row = ctx.repo.getEdit(id, name);
    const content = row ? ctx.repo.getBlob(row.layer_sha) : undefined;
    if (!row || content === undefined) throw new HttpError(404, 'not_found', `No edits for "${name}"`);
    return reply.type('application/json; charset=utf-8').header('ETag', `"${row.layer_sha}"`).send(content);
  });

  app.put<P & { Body: unknown }>(path, async (req) => {
    const id = parseDocId(req.params.id);
    const name = parseImageName(req.params.name);
    requireDoc(ctx, id);
    // Validate the envelope only; store what the client sent so unknown types and fields survive.
    const parsed = EditLayerSchema.safeParse(req.body);
    if (!parsed.success) {
      throw new HttpError(400, 'invalid_edit_layer', parsed.error.issues[0]?.message ?? 'Invalid edit layer');
    }
    const original = findImage(ctx, id, name);
    if (!original) throw new HttpError(404, 'not_found', `No image "${name}" in "${id}"`);
    if (parsed.data.source.sha256 !== original.info.sha256) {
      throw new HttpError(422, 'source_mismatch', 'layer.source.sha256 does not match the stored original');
    }
    const { width, height } = original.info;
    if (parsed.data.source.width !== width || parsed.data.source.height !== height) {
      throw new HttpError(422, 'source_mismatch', `layer.source is ${parsed.data.source.width}x${parsed.data.source.height} but the original is ${width}x${height}`);
    }
    const crop = parsed.data.crop;
    if (crop && (crop.x < 0 || crop.y < 0 || crop.x + crop.w > width || crop.y + crop.h > height)) {
      throw new HttpError(422, 'crop_out_of_bounds', `layer.crop must lie inside the ${width}x${height} image`);
    }
    const canonical = canonicalJson(req.body);
    if (Buffer.byteLength(canonical) > MAX_LAYER_BYTES) {
      throw new HttpError(413, 'payload_too_large', 'Edit layer is too large');
    }
    const layerSha = sha256(canonical);
    const existing = ctx.repo.getEdit(id, name);
    if (existing && existing.layer_sha === layerSha) {
      const same: SaveEditResponse = { layerSha, updatedAt: existing.updated_at };
      return same;
    }
    const updatedAt = new Date().toISOString();
    ctx.repo.transaction(() => {
      ctx.repo.putBlob(layerSha, 'layer', canonical);
      ctx.repo.upsertEdit(id, name, layerSha, updatedAt);
    });
    const saved: SaveEditResponse = { layerSha, updatedAt };
    return saved;
  });

  app.delete<P>(path, async (req, reply) => {
    const id = parseDocId(req.params.id);
    const name = parseImageName(req.params.name);
    requireDoc(ctx, id);
    ctx.repo.deleteEdit(id, name);
    return reply.status(204).send();
  });
}
