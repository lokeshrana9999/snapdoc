// Public surface of the image annotation UI (unit U8). The editor shell imports only from here.
// `ImageEditor` is NOT exported here: it pulls in konva, react-konva and the whole editing UI, so it
// is loaded on demand through `loadImageEditor` (see loadImageEditor.ts). Exporting it from this
// barrel would put it back in the initial chunk through ImageView's read-only imports.
export type { ImageEditorProps } from './ImageEditor';
export { loadImageEditor, preloadImageEditor } from './loadImageEditor';
export { AnnotatedImage } from './AnnotatedImage';
export type { AnnotatedImageProps } from './AnnotatedImage';
export { useEditVersion } from './editVersion';
