import type { FlowGraph } from './model';
import type { SceneElement, SceneOptions } from './types';

/** Stub: implemented by the scene slice. */
export function scene(_graph: FlowGraph, _options: SceneOptions = {}): SceneElement {
  throw new Error('scene: not implemented');
}
