import type { EditLayer } from '@snapdoc/contracts';
import type { Projection } from './define';
import type { LayerSource } from './layer';

/**
 * Screenshot swap (phase 7.5d Refresh): carry an edit layer from the old original onto a new one.
 *
 * - `stretch`: map the full old image onto the full new image (x and y scale independently).
 * - `fit`: keep the aspect ratio; the old image is scaled to fit inside the new one, centred.
 * - `fill`: keep the aspect ratio; the old image is scaled to cover the new one, centred.
 *
 * Marks are reprojected against UNCROPPED pixels (the crop is a window, never an item origin): the
 * crop box maps through the same projection and is clamped to the new image (null stays null).
 * Items are mapped with their tool's `project`, or translated by their bounds' centre when the tool
 * has none. Unknown item types are carried over unchanged. Pure: never mutates `layer`.
 */
export type Placement = 'stretch' | 'fit' | 'fill';

export interface ReprojectResult {
  layer: EditLayer;
  /** True when old and new aspect ratios differ by more than 0.5 %: the UI must ask to confirm. */
  aspectChanged: boolean;
  /** Items whose projected bounds fall entirely outside the new image (kept, but flagged). */
  offImage: string[];
}

export function projectionFor(from: LayerSource, to: LayerSource, placement: Placement): Projection {
  void from; void to; void placement;
  throw new Error('projectionFor: not implemented');
}

export function reprojectLayer(layer: EditLayer, to: LayerSource, placement: Placement): ReprojectResult {
  void layer; void to; void placement;
  throw new Error('reprojectLayer: not implemented');
}
