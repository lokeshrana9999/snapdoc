/**
 * The one place that imports the swap dialog (reprojection, previews, the dialog state machine).
 * Nothing needs it until a picture is chosen, so it is a separate chunk: App loads it with
 * React.lazy, and the "Swap image" button starts the same import when it is clicked, which is
 * before the file picker has even closed. The module system caches the import.
 */
export const loadSwapDialog = () => import('./SwapDialog');

/** Start loading the dialog without waiting for it (errors surface when it is actually opened). */
export function preloadSwapDialog(): void {
  void loadSwapDialog().catch(() => undefined);
}
