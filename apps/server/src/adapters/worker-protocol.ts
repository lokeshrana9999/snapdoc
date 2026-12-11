/** Messages between WorkerRenderer (server thread) and renderer-worker (worker thread). */
import type { BrowserStatus, RenderImage, RenderInput } from '../ports.js';

export interface WireImage extends Omit<RenderImage, 'bytes'> {
  /** Original bytes, unchecked; the worker verifies them against sha256. Transferred, not copied. */
  data: Uint8Array;
}

export interface WireInput extends Omit<RenderInput, 'images'> {
  images: WireImage[];
}

export type WorkerRequest =
  | { type: 'render'; id: number; input: WireInput }
  | { type: 'close' };

export type WorkerResponse =
  | { type: 'result'; id: number; data: Uint8Array; pages: number; sha256: string }
  | { type: 'error'; id: number; name: string; message: string }
  | { type: 'status'; status: BrowserStatus }
  | { type: 'closed' };
