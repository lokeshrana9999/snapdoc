import type { EditLayer, ReplaceImageResponse, RestoreResponse } from '@snapdoc/contracts';

/** What the server wrote, in the shape of a restore, so the editor adopts it by the restore path. */
export function asRestoreResult(response: ReplaceImageResponse, layer: EditLayer | null): RestoreResponse {
  return {
    changed: true,
    rev: response.rev,
    updatedAt: response.updatedAt,
    markdown: response.markdown,
    version: response.version,
    undoVersionId: response.undoVersionId,
    images: [{ name: response.replace.to, layer }],
  };
}
