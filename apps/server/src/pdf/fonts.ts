import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';

const fontStyles = [
  ['inter', '400.css'],
  ['inter', '400-italic.css'],
  // 600 is the weight of flow node labels (packages/flow NODE_LABEL_WEIGHT).
  ['inter', '600.css'],
  ['inter', '700.css'],
  ['jetbrains-mono', '400.css'],
] as const;

interface FontAssets {
  css: string;
  files: Map<string, string>;
}

let assets: Promise<FontAssets> | undefined;

/** Preserve Fontsource's unicode ranges and serve only the WOFF2 files named by its CSS. */
export function printFonts(): Promise<FontAssets> {
  return assets ??= loadFonts();
}

async function loadFonts(): Promise<FontAssets> {
  const files = new Map<string, string>();
  const styles = await Promise.all(fontStyles.map(async ([font, style]) => {
    const url = import.meta.resolve(`@fontsource/${font}/${style}`);
    const css = await readFile(new URL(url), 'utf8');
    return css.replace(/url\(\.\/files\/([\w-]+\.woff2)\) format\('woff2'\)[^;]*/g, (_match, file: string) => {
      const pathname = `/fonts/${file}`;
      files.set(pathname, fileURLToPath(new URL(`./files/${file}`, url)));
      return `url('${pathname}') format('woff2')`;
    });
  }));
  return { css: styles.join('\n'), files };
}
