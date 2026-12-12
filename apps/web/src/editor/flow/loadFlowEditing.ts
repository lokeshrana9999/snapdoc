/**
 * The map's editing layers, loaded on demand. A document without maps needs none of them, and a map
 * shown for reading needs only its drawing (SceneSvg, eager). The block's shell (FlowView) lazy-loads
 * the canvas, the source panel and the AI review through these, so each is one import, cached by the
 * module system. Their stylesheets stay eager (imported by FlowView) so a layer never shows unstyled
 * and the cascade keeps its order.
 */
export const loadFlowCanvas = () => import('./FlowCanvas');
export const loadSourcePanel = () => import('./SourcePanel');
export const loadFlowReview = () => import('./FlowReview');
export const loadFlowInsert = () => import('./FlowInsert');

const ignore = (): void => undefined;

/** The layers a selected map can open next (Source, Change map): fetch them while the user is on the block. */
export function preloadMapLayers(): void {
  void loadSourcePanel().catch(ignore);
  void loadFlowReview().catch(ignore);
}

/** The `/flow` chooser, fetched when the slash menu opens (before the command is picked). */
export function preloadFlowInsert(): void {
  void loadFlowInsert().catch(ignore);
}
