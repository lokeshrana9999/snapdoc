/**
 * Screenshot swap (phase 7.5d Refresh): the pure logic behind the "Swap screenshot" dialog.
 *
 * Nothing here touches the DOM or the network, so it is tested in Node (swap.test.ts):
 * - which files are accepted;
 * - the plan: the old layer carried onto the new pixels, with the default placement;
 * - the request the server takes, and the restore-shaped result the editor adopts;
 * - the dialog's state machine (picking, previewing, confirming, submitting, done, failed).
 *
 * `reprojectLayer` is injected so the plan can be tested without the compositor and so a failure in
 * it shows up as a failed dialog, not a crash.
 */
import { isEmptyLayer, reprojectLayer, type LayerSource, type Placement, type ReprojectResult } from '@snapdoc/annotate';
import {
  MAX_IMAGE_BYTES,
  type EditLayer,
  type ImageInfo,
  type ReplaceImageRequest,
  type ReplaceImageResponse,
  type RestoreResponse,
} from '@snapdoc/contracts';

export type { Placement };

/** What the file picker accepts and what the swap allows (GIF is stored by the server but not swapped in). */
export const SWAP_MIME_TYPES = ['image/png', 'image/jpeg', 'image/webp'] as const;
export const SWAP_ACCEPT = SWAP_MIME_TYPES.join(',');

export const ASPECT_CAUTION = 'The new screenshot has a different shape. Check where the marks landed.';
export const NOTHING_CHANGES_NOTE = 'Nothing changes until you press Replace. If you cancel, the file you picked stays stored with this document, unused.';
export const SAME_IMAGE_NOTE = 'This is the screenshot already in the document. Pick a different file.';

export const PLACEMENTS: readonly { value: Placement; label: string; hint: string }[] = [
  { value: 'stretch', label: 'Stretch', hint: 'Marks follow the picture to the edges.' },
  { value: 'fit', label: 'Fit', hint: 'Keeps the old shape inside the new picture.' },
  { value: 'fill', label: 'Fill', hint: 'Covers the new picture, edges may go outside.' },
];

export type Reproject = (layer: EditLayer, to: LayerSource, placement: Placement) => ReprojectResult;

/** Why a picked file cannot be swapped in, or null when it can. */
export function validateSwapFile(file: { type: string; size: number }): string | null {
  if (!(SWAP_MIME_TYPES as readonly string[]).includes(file.type)) return 'Pick a PNG, JPEG or WebP image.';
  if (file.size <= 0) return 'That file is empty.';
  if (file.size > MAX_IMAGE_BYTES) return `That image is larger than ${Math.round(MAX_IMAGE_BYTES / (1024 * 1024))} MB.`;
  return null;
}

export const sourceOf = (info: Pick<ImageInfo, 'sha256' | 'width' | 'height'>): LayerSource => ({
  sha256: info.sha256,
  width: info.width,
  height: info.height,
});

/**
 * The stored layer when it can be carried over: it was drawn on the pixels the image has now and it
 * holds marks or a crop. Anything else counts as "no marks" (the document shows the plain original).
 */
export function carriedLayer(layer: EditLayer | null, info: Pick<ImageInfo, 'sha256'>): EditLayer | null {
  if (!layer || isEmptyLayer(layer) || layer.source.sha256 !== info.sha256) return null;
  return layer;
}

/** Same rule as the reprojection: aspect ratios closer than 0.5 % count as the same shape. */
export function aspectDiffers(a: { width: number; height: number }, b: { width: number; height: number }): boolean {
  const ra = a.width / a.height;
  const rb = b.width / b.height;
  return Math.abs(ra - rb) / ra > 0.005;
}

/** Stretch when the shape is unchanged, otherwise Fit (the marks keep their proportions and nothing is cut). */
export const defaultPlacement = (aspectChanged: boolean): Placement => (aspectChanged ? 'fit' : 'stretch');

export interface SwapPlan {
  from: ImageInfo;
  to: ImageInfo;
  /** The old layer being carried (null: the old image has no marks, or marks drawn on other pixels). */
  oldLayer: EditLayer | null;
  placement: Placement;
  /** The layer on the new pixels, with the marks that fall outside; null when there is nothing to carry. */
  result: ReprojectResult | null;
  aspectChanged: boolean;
  /** An aspect change with marks to place: the user must confirm before Replace. */
  needsConfirmation: boolean;
  /** The new file is byte-identical to the old original. */
  same: boolean;
}

/** Build the plan for `layer` (the old image's stored layer, or null) moving from `from` to `to`. */
export function planSwap(args: {
  from: ImageInfo;
  to: ImageInfo;
  layer: EditLayer | null;
  placement?: Placement;
  reproject?: Reproject;
}): SwapPlan {
  const { from, to, reproject = reprojectLayer } = args;
  const oldLayer = carriedLayer(args.layer, from);
  const same = from.sha256 === to.sha256;
  const target = sourceOf(to);
  if (!oldLayer) {
    const aspectChanged = aspectDiffers(from, to);
    return {
      from, to, oldLayer: null, placement: args.placement ?? defaultPlacement(aspectChanged), result: null,
      aspectChanged, needsConfirmation: false, same,
    };
  }
  // The first pass learns whether the shape changed (the reprojection owns that rule); a changed
  // shape defaults to Fit and is projected again.
  const first = reproject(oldLayer, target, args.placement ?? 'stretch');
  const placement = args.placement ?? defaultPlacement(first.aspectChanged);
  const result = placement === (args.placement ?? 'stretch') ? first : reproject(oldLayer, target, placement);
  return {
    from, to, oldLayer, placement, result,
    aspectChanged: first.aspectChanged, needsConfirmation: first.aspectChanged, same,
  };
}

/** The same swap with another placement. */
export function replan(plan: SwapPlan, placement: Placement, reproject: Reproject = reprojectLayer): SwapPlan {
  if (!plan.oldLayer) return { ...plan, placement };
  return { ...plan, placement, result: reproject(plan.oldLayer, sourceOf(plan.to), placement) };
}

/** "2 marks fall outside the new screenshot", or null when every mark stays inside. */
export function offImageText(offImage: readonly string[]): string | null {
  const n = offImage.length;
  if (n === 0) return null;
  return `${n} ${n === 1 ? 'mark falls' : 'marks fall'} outside the new screenshot.`;
}

/** The body for POST /api/docs/:id/images/:name/replace. The layer's source must be the new image. */
export function buildReplaceRequest(plan: SwapPlan, baseRev: number): ReplaceImageRequest {
  const layer = plan.result?.layer ?? null;
  if (layer && layer.source.sha256 !== plan.to.sha256) {
    throw new Error('The marks were not moved onto the new screenshot.');
  }
  return { to: plan.to.name, layer, baseRev };
}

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

// ---------------------------------------------------------------------------------------------
// Dialog state machine
// ---------------------------------------------------------------------------------------------

export type SwapPhase = 'picking' | 'previewing' | 'confirming' | 'submitting' | 'done' | 'failed';

export interface SwapState {
  phase: SwapPhase;
  plan: SwapPlan | null;
  /** The user clicked a placement (a deliberate look at where the marks land). */
  placementPicked: boolean;
  /** The user ticked "Looks right". */
  looksRight: boolean;
  error: string | null;
  /** Bumps on each retry of a failed load, so the loader runs again. */
  attempt: number;
}

export type SwapEvent =
  | { type: 'loaded'; plan: SwapPlan }
  | { type: 'loadFailed'; message: string }
  | { type: 'placementPicked'; plan: SwapPlan }
  | { type: 'looksRight'; checked: boolean }
  | { type: 'submit' }
  | { type: 'submitted' }
  | { type: 'submitFailed'; message: string }
  | { type: 'retry' };

export const initialSwapState: SwapState = { phase: 'picking', plan: null, placementPicked: false, looksRight: false, error: null, attempt: 0 };

/** An aspect change must be confirmed by picking a placement or ticking "Looks right". */
export const isConfirmed = (state: Pick<SwapState, 'plan' | 'placementPicked' | 'looksRight'>): boolean =>
  !state.plan?.needsConfirmation || state.placementPicked || state.looksRight;

/** Where a loaded plan rests: previewing, or confirming while an aspect change is unconfirmed. */
const resting = (state: SwapState): SwapPhase => (isConfirmed(state) ? 'previewing' : 'confirming');

export function swapReducer(state: SwapState, event: SwapEvent): SwapState {
  switch (event.type) {
    case 'loaded': {
      if (state.phase !== 'picking') return state;
      const next = { ...state, plan: event.plan, error: null };
      return { ...next, phase: resting(next) };
    }
    case 'loadFailed':
      return state.phase === 'picking' ? { ...state, phase: 'failed', plan: null, error: event.message } : state;
    case 'placementPicked': {
      if (state.phase !== 'previewing' && state.phase !== 'confirming') return state;
      const next = { ...state, plan: event.plan, placementPicked: true };
      return { ...next, phase: resting(next) };
    }
    case 'looksRight': {
      if (state.phase !== 'previewing' && state.phase !== 'confirming') return state;
      const next = { ...state, looksRight: event.checked };
      return { ...next, phase: resting(next) };
    }
    case 'submit':
      return canReplace(state) ? { ...state, phase: 'submitting', error: null } : state;
    case 'submitted':
      return state.phase === 'submitting' ? { ...state, phase: 'done' } : state;
    case 'submitFailed':
      return state.phase === 'submitting' ? { ...state, phase: 'failed', error: event.message } : state;
    case 'retry':
      if (state.phase !== 'failed') return state;
      // A failed load starts over; a failed submit returns to where the user was.
      return state.plan ? { ...state, phase: resting(state), error: null } : { ...initialSwapState, attempt: state.attempt + 1 };
    default:
      return state;
  }
}

/** Replace is available: a plan exists, it is a different image, and any aspect change was confirmed. */
export function canReplace(state: SwapState): boolean {
  return state.phase === 'previewing' && state.plan !== null && !state.plan.same && isConfirmed(state);
}

/** Cancel and Escape work in every phase except while the server is writing. */
export const canCancel = (state: SwapState): boolean => state.phase !== 'submitting';
