/**
 * Generated documents for `npm run test:perf`, written to a temp seed folder the perf server loads
 * through `extraSeedDirs`. Deterministic: the same files on every run.
 *
 * - perf-long: 100 headings and about 2,000 blocks (paragraphs, lists, fenced code)
 * - perf-shots: 50 screenshots, every third with an edit layer (rectangles and masks)
 * - perf-maps: 10 process maps
 * - perf-annot: one 2560x1440 screenshot with 200 annotation items, a mosaic blur on top in the middle
 */
import { createHash } from 'node:crypto';
import { copyFileSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { imageSize } from 'image-size';
import { flowFence, SEED_GRAPH } from '../e2e/flow-helpers.js';
import { REPO_ROOT } from '../e2e/harness.js';

export const LONG = '20-perf-long';
export const SHOTS = '21-perf-shots';
export const MAPS = '22-perf-maps';
export const ANNOT = '23-perf-annot';
export const ANNOT_IMAGE = 'busy-screen.png';

const SAMPLES = path.join(REPO_ROOT, 'assignment', 'samples');
const PICTURES = [
  path.join(SAMPLES, '01-sso-onboarding-guide', 'images', 'workspace-security-settings.png'),
  path.join(SAMPLES, '01-sso-onboarding-guide', 'images', 'role-permissions-matrix.png'),
  path.join(SAMPLES, '03-checkout-visual-audit', 'images', 'billing-redaction-screen.png'),
];

const WORDS = 'the admin opens settings then picks a role and saves the change so every member of the workspace sees the new policy at once'.split(' ');
/** A sentence of `n` words, varied by `seed`. */
const sentence = (seed: number, n = 24): string => {
  const out: string[] = [];
  for (let i = 0; i < n; i++) out.push(WORDS[(seed * 7 + i * 3) % WORDS.length]!);
  const s = out.join(' ');
  return `${s[0]!.toUpperCase()}${s.slice(1)}.`;
};

function layerFor(file: string, items: unknown[]): string {
  const bytes = readFileSync(file);
  const size = imageSize(bytes);
  return JSON.stringify(
    { schema: 1, source: { sha256: createHash('sha256').update(bytes).digest('hex'), width: size.width, height: size.height }, crop: null, items },
    null,
    2,
  );
}

function writeDoc(root: string, id: string, markdown: string): string {
  const dir = path.join(root, id);
  mkdirSync(path.join(dir, 'images'), { recursive: true });
  writeFileSync(path.join(dir, 'document.md'), markdown);
  return dir;
}

function longDoc(): string {
  const parts = ['# Perf: long document', '', sentence(1), ''];
  for (let s = 1; s <= 99; s++) {
    parts.push(`## Section ${s}: ${sentence(s, 4).slice(0, -1)}`, '');
    for (let b = 0; b < 19; b++) {
      const seed = s * 31 + b;
      if (b === 6) parts.push(`- ${sentence(seed, 8)}`, `- ${sentence(seed + 1, 8)}`, `- ${sentence(seed + 2, 8)}`, '');
      else if (b === 12 && s % 5 === 0) parts.push('```ts', `const step${s} = ${s};`, `export function run${s}() { return step${s} * 2; }`, '```', '');
      else parts.push(sentence(seed, 18 + (seed % 12)), '');
    }
  }
  return parts.join('\n');
}

function shotsDoc(dir: string): string {
  const parts = ['# Perf: fifty screenshots', '', sentence(2), ''];
  mkdirSync(path.join(dir, 'edits'), { recursive: true });
  for (let i = 1; i <= 50; i++) {
    const name = `shot-${String(i).padStart(2, '0')}.png`;
    const src = PICTURES[i % PICTURES.length]!;
    copyFileSync(src, path.join(dir, 'images', name));
    if (i % 3 === 0) {
      const items = [
        { id: `r${i}`, type: 'rect', box: { x: 40, y: 40, w: 300, h: 160 }, style: { color: '#e5484d', width: 4 } },
        { id: `m${i}`, type: 'mask', box: { x: 400, y: 120, w: 260, h: 60 } },
      ];
      writeFileSync(path.join(dir, 'edits', `${name}.json`), layerFor(src, items));
    }
    parts.push(`## Step ${i}`, '', sentence(i * 5), '', `![Screenshot ${i}](./images/${name})`, '');
  }
  return parts.join('\n');
}

function mapsDoc(): string {
  const parts = ['# Perf: ten process maps', '', sentence(3), ''];
  for (let i = 1; i <= 10; i++) parts.push(`## Map ${i}`, '', sentence(i * 11), '', flowFence(SEED_GRAPH), sentence(i * 13), '');
  return parts.join('\n');
}

function annotDoc(dir: string): string {
  const src = PICTURES[2]!; // 2560 x 1440
  copyFileSync(src, path.join(dir, 'images', ANNOT_IMAGE));
  const items: unknown[] = [];
  for (let i = 0; i < 199; i++) {
    const x = 40 + ((i * 97) % 2300);
    const y = 40 + ((i * 53) % 1250);
    const kind = i % 4;
    if (kind === 0) items.push({ id: `i${i}`, type: 'rect', box: { x, y, w: 120, h: 60 }, style: { color: '#e5484d', width: 3 } });
    else if (kind === 1) items.push({ id: `i${i}`, type: 'arrow', from: { x, y }, to: { x: x + 140, y: y + 50 }, style: { color: '#2f80ed', width: 4 } });
    else if (kind === 2) items.push({ id: `i${i}`, type: 'mask', box: { x, y, w: 90, h: 30 } });
    else items.push({ id: `i${i}`, type: 'blur', box: { x, y, w: 110, h: 40 }, mode: 'mosaic' });
  }
  // On top, centred: a click in the middle of the canvas selects it and shows the Block size slider.
  items.push({ id: 'centre', type: 'blur', box: { x: 980, y: 520, w: 600, h: 400 }, mode: 'mosaic', block: 16 });
  mkdirSync(path.join(dir, 'edits'), { recursive: true });
  writeFileSync(path.join(dir, 'edits', `${ANNOT_IMAGE}.json`), layerFor(src, items));
  return ['# Perf: busy annotation', '', sentence(4), '', `![A busy screen](./images/${ANNOT_IMAGE})`, ''].join('\n');
}

/** Write all four documents under `root` (a seed folder). */
export function writeDatasets(root: string): void {
  writeDoc(root, LONG, longDoc());
  const shots = writeDoc(root, SHOTS, '');
  writeFileSync(path.join(shots, 'document.md'), shotsDoc(shots));
  writeDoc(root, MAPS, mapsDoc());
  const annot = writeDoc(root, ANNOT, '');
  writeFileSync(path.join(annot, 'document.md'), annotDoc(annot));
}
