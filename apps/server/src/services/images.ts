import { srcFromImageName, type ImageInfo, type ImageMime } from '@snapdoc/contracts';
import { sha256 } from '../hash.js';
import {
  contentAddressedName,
  hasValidTrailer,
  isContentAddressedName,
  MAX_IMAGE_PIXELS,
  probeImage,
} from '../image-format.js';
import type { Deps, OriginalImage } from '../ports.js';
import { requireDoc } from './docs.js';
import { DomainError } from './errors.js';

export function requireImage({ images }: Deps, id: string, name: string): OriginalImage {
  const found = images.find(id, name);
  if (!found) throw new DomainError('not_found', `No image "${name}" in "${id}"`);
  return found;
}

export function listImages(deps: Deps, id: string): ImageInfo[] {
  if (!deps.images.hasDirectory(id)) {
    if (!deps.docs.exists(id)) throw new DomainError('not_found', `No document "${id}"`);
    return [];
  }
  requireDoc(deps, id);
  const edits = deps.repo.editShas(id);
  return deps.images.list(id).map(({ info }) => ({ ...info, editSha: edits.get(info.name) ?? null }));
}

export function getImage(deps: Deps, id: string, name: string): {
  sha256: string;
  mime: ImageMime;
  immutable: boolean;
  readBytes: () => Buffer;
} {
  requireDoc(deps, id);
  const { info, mime } = requireImage(deps, id, name);
  return {
    sha256: info.sha256,
    mime,
    immutable: isContentAddressedName(name),
    readBytes: () => deps.images.read(id, name),
  };
}

export function uploadImage(deps: Deps, id: string, declared: string, bytes: unknown): {
  existed: boolean;
  info: ImageInfo;
} {
  requireDoc(deps, id);
  if (!Buffer.isBuffer(bytes) || bytes.length === 0) {
    throw new DomainError('unsupported_media_type', 'Request body is empty or not an image');
  }
  const probed = probeImage(bytes);
  if (!probed) throw new DomainError('unsupported_media_type', 'Body is not a PNG, JPEG, GIF or WebP image');
  const { mime, width, height } = probed;
  if (mime !== declared) {
    throw new DomainError('media_type_mismatch', `Content-Type is ${declared} but the bytes are ${mime}`);
  }
  if (width * height > MAX_IMAGE_PIXELS) {
    throw new DomainError('image_too_large', `Image is ${width}x${height}; the limit is 100 megapixels`);
  }
  if (!hasValidTrailer(bytes, mime)) {
    throw new DomainError('invalid_image', 'Image file is truncated or corrupt');
  }

  const sha = sha256(bytes);
  const name = contentAddressedName(sha, mime);
  const existed = deps.images.writeIfAbsent(id, name, bytes);
  return {
    existed,
    info: {
      name,
      src: srcFromImageName(name),
      width,
      height,
      sha256: sha,
      editSha: deps.repo.getEdit(id, name)?.layer_sha ?? null,
    },
  };
}
