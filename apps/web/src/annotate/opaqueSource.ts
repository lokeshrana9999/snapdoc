/**
 * Whether every pixel of the source is fully opaque.
 *
 * The editor may paint the original on a Konva layer of its own, below the annotations, only
 * when this is true: a blur over a transparent source replaces the pixels under it with
 * `clearRect`, which on a separate layer would let the original show through the blur.
 * Opaque sources never take that path (see tools/blur.ts), so the split changes no pixel.
 */
import type { SourcePixels } from '@snapdoc/annotate';

export function isOpaqueSource(source: Pick<SourcePixels, 'width' | 'height' | 'data'>): boolean {
  const { data } = source;
  const length = source.width * source.height * 4;
  if (data.length < length) return false; // not the pixels we were told about: fail closed
  for (let i = 3; i < length; i += 4) if (data[i] !== 255) return false;
  return true;
}
