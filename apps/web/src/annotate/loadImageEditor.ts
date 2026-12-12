/**
 * The one place that imports the image editor modal. It brings konva, react-konva and the editing
 * UI, none of which the first paint needs, so it is a separate chunk: App loads it with React.lazy
 * when the user opens an image, and the document view starts the same import (`preloadImageEditor`)
 * when the pointer or focus reaches an "Edit screenshot" control, so the chunk is usually in by the
 * click. The import is cached by the module system: calling it again is free.
 */
export const loadImageEditor = () => import('./ImageEditor');

/** Start loading the editor without waiting for it (errors surface when it is actually opened). */
export function preloadImageEditor(): void {
  void loadImageEditor().catch(() => undefined);
}
