import { place } from './layout';
import type { FlowGraph } from './model';
import type { Layout, SceneElement, SceneOptions } from './types';

/** Stub: implemented by the scene slice. */
export function sceneFromLayout(_layout: Layout, _options: SceneOptions = {}): SceneElement {
  throw new Error('scene: not implemented');
}

export function scene(graph: FlowGraph, options: SceneOptions = {}): SceneElement {
  return sceneFromLayout(place(graph), options);
}
