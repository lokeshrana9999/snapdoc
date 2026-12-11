import { drawableItem } from '@snapdoc/annotate';
import { EditLayerSchema } from '@snapdoc/contracts';
import { referencedPrintImages } from '@snapdoc/markdown/print';
import { sha256 } from '../hash.js';
import type { Deps, RenderedPdf } from '../ports.js';
import { loadDoc } from './docs.js';
import { DomainError } from './errors.js';
import { requireImage } from './images.js';

export async function renderDocPdf(deps: Deps, docId: string): Promise<RenderedPdf> {
  const doc = loadDoc(deps, docId);
  if (!doc) throw new DomainError('not_found', `No document "${docId}"`);
  if (!deps.renderer) throw new Error('No PDF renderer configured');

  const images = referencedPrintImages(doc.markdown).map((name) => {
    const { info, mime } = requireImage(deps, docId, name);
    const edit = deps.repo.getEdit(docId, name);
    const stored = edit && deps.repo.getBlob(edit.layer_sha);
    if (edit && stored === undefined) throw new Error(`Missing edit layer for "${name}"`);
    const layer = stored === undefined ? null : EditLayerSchema.parse(JSON.parse(stored));
    if (layer && (layer.source.sha256 !== info.sha256 ||
      layer.source.width !== info.width || layer.source.height !== info.height)) {
      throw new DomainError('source_mismatch', `Edit layer for "${name}" does not match its original`);
    }
    // Export fails closed: the editor keeps items it cannot draw, but a PDF must never ship
    // pixels that an undrawable item (unknown type, boxless blur) was meant to cover.
    for (const item of layer?.items ?? []) {
      if (!drawableItem(item)) {
        throw new DomainError('unexportable_edit',
          `Image "${name}" has an edit this build cannot export: item "${String(item.id)}" (type "${String(item.type)}")`);
      }
    }
    return {
      ...info,
      mime,
      layer,
      bytes: async () => {
        const bytes = deps.images.read(docId, name);
        if (sha256(bytes) !== info.sha256) throw new Error(`Image "${name}" changed during export`);
        return bytes;
      },
    };
  });
  return deps.renderer.renderPdf({
    docId, markdown: doc.markdown, images, createdAt: doc.row.updated_at, options: { pageSize: 'A4' },
  });
}
