import type { EditLayer } from '@snapdoc/contracts';
import { drawableItem, textFont, textLines, type TextItem } from '@snapdoc/annotate';
import { compose, readSourcePixels } from '@snapdoc/annotate/compose';

/**
 * Annotation text in exports uses only fonts the adapter serves from local files: every
 * @fontsource/inter subset, then JetBrains Mono for the few symbols Inter lacks. No system
 * family is named, so installed fonts never decide pixels for any glyph these faces cover.
 */
export const EXPORT_FONT_FAMILY = 'Inter, "JetBrains Mono"';

function createCanvas(width: number, height: number): HTMLCanvasElement {
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  return canvas;
}

/**
 * Canvas text never waits for a web font: a face that is not loaded yet is drawn with a
 * fallback. Load the faces whose unicode ranges cover each label's actual text first.
 */
async function loadLabelFonts(layer: EditLayer): Promise<void> {
  const env = { fontFamily: EXPORT_FONT_FAMILY };
  const loads: Promise<unknown>[] = [];
  for (const item of layer.items) {
    const drawable = drawableItem(item);
    if (drawable?.type !== 'text') continue;
    const { size, text } = drawable as TextItem;
    const font = textFont(size, env);
    for (const line of textLines(text)) if (line) loads.push(document.fonts.load(font, line));
  }
  await Promise.all(loads);
}

/** Browser entry, bundled by the adapter. The source stays in the compositing page. */
export async function flatten(url: string, layer: EditLayer): Promise<string> {
  // The export service refuses these layers; refuse here too so an item compose() would skip
  // can never leave original pixels in a flattened image.
  const skipped = layer.items.find((item) => !drawableItem(item));
  if (skipped) throw new Error(`Undrawable edit item "${skipped.id}" (${skipped.type})`);
  await loadLabelFonts(layer);
  const response = await fetch(url);
  if (!response.ok) throw new Error('Could not load the original image for compositing');
  const image = await createImageBitmap(await response.blob());
  try {
    const source = readSourcePixels(image, image.width, image.height, createCanvas);
    const canvas = compose({ image, source, layer, createCanvas, fontFamily: EXPORT_FONT_FAMILY }) as HTMLCanvasElement;
    const png = canvas.toDataURL('image/png');
    if (!png.startsWith('data:image/png;base64,')) throw new Error('Could not encode the flattened image');
    return png;
  } finally {
    image.close();
  }
}
