import { EditLayerSchema, type SaveEditResponse } from '@snapdoc/contracts';
import { sha256 } from '../hash.js';
import type { Deps } from '../ports.js';
import { requireDoc } from './docs.js';
import { DomainError } from './errors.js';
import { requireImage } from './images.js';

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

export function optionalEdit(deps: Deps, id: string, name: string) {
  if (!deps.repo.getEdit(id, name)) {
    requireDoc(deps, id);
    requireImage(deps, id, name);
    return null;
  }
  return getEdit(deps, id, name);
}

export function getEdit(deps: Deps, id: string, name: string): { layerSha: string; content: string } {
  requireDoc(deps, id);
  const row = deps.repo.getEdit(id, name);
  const content = row ? deps.repo.getBlob(row.layer_sha) : undefined;
  if (!row || content === undefined) throw new DomainError('not_found', `No edits for "${name}"`);
  return { layerSha: row.layer_sha, content };
}

export function saveEdit(deps: Deps, id: string, name: string, layer: unknown): SaveEditResponse {
  requireDoc(deps, id);
  const saved = storeLayer(deps, id, name, layer);
  if (saved.changed) deps.changes?.changed(id);
  return { layerSha: saved.layerSha, updatedAt: saved.updatedAt };
}

/**
 * Validate an edit layer against the stored original and make it the image's current layer, without
 * the document check or change notification (the caller owns both: a save, or a seed import).
 */
export function storeLayer(deps: Deps, id: string, name: string, layer: unknown): SaveEditResponse & { changed: boolean } {
  // Validate the envelope only; store the original input to preserve unknown types and fields.
  const parsed = EditLayerSchema.safeParse(layer);
  if (!parsed.success) {
    throw new DomainError('invalid_edit_layer', parsed.error.issues[0]?.message ?? 'Invalid edit layer');
  }
  const { width, height, sha256: originalSha } = requireImage(deps, id, name).info;
  const { source, crop } = parsed.data;
  if (source.sha256 !== originalSha) {
    throw new DomainError('source_mismatch', 'layer.source.sha256 does not match the stored original');
  }
  if (source.width !== width || source.height !== height) {
    throw new DomainError('source_mismatch', `layer.source is ${source.width}x${source.height} but the original is ${width}x${height}`);
  }
  if (crop && (crop.x < 0 || crop.y < 0 || crop.x + crop.w > width || crop.y + crop.h > height)) {
    throw new DomainError('crop_out_of_bounds', `layer.crop must lie inside the ${width}x${height} image`);
  }
  const canonical = canonicalJson(layer);
  if (Buffer.byteLength(canonical) > MAX_LAYER_BYTES) {
    throw new DomainError('payload_too_large', 'Edit layer is too large');
  }
  const layerSha = sha256(canonical);
  const existing = deps.repo.getEdit(id, name);
  if (existing && existing.layer_sha === layerSha) {
    return { layerSha, updatedAt: existing.updated_at, changed: false };
  }
  const updatedAt = deps.clock.now().toISOString();
  deps.repo.transaction(() => {
    deps.repo.putBlob(layerSha, 'layer', canonical);
    deps.repo.upsertEdit(id, name, layerSha, updatedAt);
  });
  return { layerSha, updatedAt, changed: true };
}

export function deleteEdit(deps: Deps, id: string, name: string): void {
  requireDoc(deps, id);
  const had = deps.repo.getEdit(id, name) !== undefined;
  deps.repo.deleteEdit(id, name);
  if (had) deps.changes?.changed(id);
}
