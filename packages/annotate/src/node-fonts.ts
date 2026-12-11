/**
 * Node-only: make text rendering host-independent for @napi-rs/canvas (tests, PDF raster).
 * Registers the Inter files shipped by @fontsource/inter under the family name "Inter",
 * which DEFAULT_FONT_FAMILY lists first. Not exported from index.ts (the browser never
 * imports this); use `@snapdoc/annotate/node-fonts`.
 *
 * Only the latin subset is bundled, which is what the samples and tests use.
 */
import { existsSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { GlobalFonts } from '@napi-rs/canvas';

// Regular only: the text tool draws one weight. Registering the 600 file under the same
// family made @napi-rs/canvas pick it for 400 requests too (measured), so it is left out.
const FILES: Array<[file: string, family: string]> = [['inter-latin-400-normal.woff2', 'Inter']];

function findInterDir(): string {
  let dir = dirname(fileURLToPath(import.meta.url));
  for (;;) {
    const candidate = join(dir, 'node_modules', '@fontsource', 'inter', 'files');
    if (existsSync(candidate)) return candidate;
    const parent = resolve(dir, '..');
    if (parent === dir) throw new Error('@fontsource/inter not found in any parent node_modules');
    dir = parent;
  }
}

let registered = false;

/** Idempotent. Returns the family name registered. Throws if the font files are missing. */
export function registerNodeFonts(): string {
  if (!registered) {
    const dir = findInterDir();
    for (const [file, family] of FILES) {
      if (!GlobalFonts.registerFromPath(join(dir, file), family)) {
        throw new Error(`could not register font ${file}`);
      }
    }
    registered = true;
  }
  return 'Inter';
}
