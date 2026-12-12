/**
 * Phase 6 done-when: "a new tool is one file plus one index line".
 *
 * Copies this package's src/ to a scratch folder, adds ONE tool file and ONE line to
 * tools/index.ts, then imports the copy and checks that the registry, hotkeys, toolbar order,
 * presets, fail-closed handling and compose() all pick the tool up with no other edit. Also checks
 * that the web editor's toolbar and hotkey code name no tool type (they read the registry).
 */
import { cpSync, mkdirSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { createCanvas } from '@napi-rs/canvas';
import { afterAll, describe, expect, it } from 'vitest';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const SRC = path.resolve(HERE, '../src');
// Inside the package so '@snapdoc/contracts' and 'zod' resolve from the workspace node_modules.
const SCRATCH = path.resolve(HERE, '.extend-tmp', `run-${process.pid}-${Date.now()}`);

const DOT_TOOL = `import { z } from 'zod';
import { defineTool } from '../define';
import { PtSchema, translatePt } from './common';

const schema = z.looseObject({ id: z.string().min(1), type: z.literal('dot'), at: PtSchema, r: z.number().positive(), color: z.string() });
export type DotItem = z.infer<typeof schema>;

export const dot = defineTool<DotItem>({
  type: 'dot',
  order: 65,
  label: 'Dot',
  hotkey: 'D',
  handles: 'point',
  schema,
  create: ({ id, from, defaults }) => ({ id, type: 'dot', at: { ...from }, r: defaults.strokeWidth * 3, color: defaults.color }),
  draw(ctx, item) {
    ctx.save();
    ctx.beginPath();
    ctx.arc(item.at.x, item.at.y, item.r, 0, Math.PI * 2);
    ctx.fillStyle = item.color;
    ctx.fill();
    ctx.restore();
  },
  bounds: (item) => ({ x: item.at.x - item.r, y: item.at.y - item.r, w: item.r * 2, h: item.r * 2 }),
  translate: (item, dx, dy) => ({ ...item, at: translatePt(item.at, dx, dy) }),
  restyle: (item, style) => ({ ...item, color: style.color }),
});
`;
const INDEX_LINE = "export { dot, type DotItem } from './dot';";

function filesUnder(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const full = path.join(dir, name);
    return statSync(full).isDirectory() ? filesUnder(full) : [full];
  });
}

afterAll(() => {
  rmSync(path.resolve(HERE, '.extend-tmp'), { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
});

describe('adding a tool takes one file plus one index line', () => {
  it('a copy of src/ with tools/dot.ts and one line in tools/index.ts registers, binds, orders, restyles and draws the tool', async () => {
    mkdirSync(SCRATCH, { recursive: true });
    const copy = path.join(SCRATCH, 'src');
    cpSync(SRC, copy, { recursive: true });
    const before = new Map(filesUnder(copy).map((f) => [path.relative(copy, f), readFileSync(f, 'utf8')]));

    // The whole change: one new file, one appended line.
    writeFileSync(path.join(copy, 'tools', 'dot.ts'), DOT_TOOL);
    const indexPath = path.join(copy, 'tools', 'index.ts');
    writeFileSync(indexPath, `${readFileSync(indexPath, 'utf8').trimEnd()}\n${INDEX_LINE}\n`);

    // Prove the change is exactly that.
    const after = new Map(filesUnder(copy).map((f) => [path.relative(copy, f), readFileSync(f, 'utf8')]));
    const added = [...after.keys()].filter((k) => !before.has(k));
    const changed = [...after.keys()].filter((k) => before.has(k) && before.get(k) !== after.get(k));
    expect(added).toEqual([path.join('tools', 'dot.ts')]);
    expect(changed).toEqual([path.join('tools', 'index.ts')]);
    const oldLines = before.get(path.join('tools', 'index.ts'))!.trimEnd().split('\n');
    const newLines = after.get(path.join('tools', 'index.ts'))!.trimEnd().split('\n');
    expect(newLines.slice(0, oldLines.length)).toEqual(oldLines);
    expect(newLines.slice(oldLines.length)).toEqual([INDEX_LINE]);

    const lib = (await import(pathToFileURL(path.join(copy, 'index.ts')).href)) as typeof import('../src/index');

    // Registry, hotkey and toolbar order.
    expect(lib.getTool('dot')?.label).toBe('Dot');
    expect(lib.isKnown('dot')).toBe(true);
    expect(lib.getToolByHotkey('d')?.type).toBe('dot');
    expect(lib.tools.map((t) => t.type)).toEqual(['rect', 'ellipse', 'arrow', 'text', 'blur', 'mask', 'step', 'dot', 'spotlight']);

    // create() -> compose() draws it.
    const W = 60;
    const H = 40;
    const image = createCanvas(W, H);
    const ictx = image.getContext('2d');
    ictx.fillStyle = '#ffffff';
    ictx.fillRect(0, 0, W, H);
    const source = { width: W, height: H, data: ictx.getImageData(0, 0, W, H).data };
    const item = lib.getTool('dot')!.create({ id: 'd1', from: { x: 30, y: 20 }, to: { x: 30, y: 20 }, defaults: { color: '#0000ff', strokeWidth: 2, fontSize: 10 } })!;
    expect(lib.drawableItem(item)).toBe(item);
    const out = lib.compose({ image, source, layer: { schema: 1, source: { sha256: 'x', width: W, height: H }, crop: null, items: [item] }, createCanvas });
    const at = (x: number, y: number) => [...out.getContext('2d').getImageData(x, y, 1, 1).data];
    expect(at(30, 20)).toEqual([0, 0, 255, 255]);
    expect(at(2, 2)).toEqual([255, 255, 255, 255]);

    // Presets go through the new tool's restyle, malformed items are skipped (no failClosed).
    expect(lib.applyPreset(item, lib.getPreset('highlight')!, lib.defaultsForImage(W))).toMatchObject({ color: '#f5a524' });
    expect(lib.drawableItem({ ...item, r: -1 })).toBeNull();
  });

  it('the web toolbar and hotkeys name no tool type: they read the registry', () => {
    const web = path.resolve(HERE, '../../../apps/web/src/annotate');
    const types = ['rect', 'ellipse', 'arrow', 'text', 'blur', 'mask', 'step', 'spotlight'];
    for (const file of ['Toolbar.tsx', 'useHotkeys.ts']) {
      const source = readFileSync(path.join(web, file), 'utf8');
      for (const t of types) {
        expect(source, `${file} mentions '${t}'`).not.toMatch(new RegExp(`['"\`]${t}['"\`]`));
        expect(source, `${file} keys something by ${t}`).not.toMatch(new RegExp(`^\\s*${t}\\s*:`, 'm'));
      }
    }
  });
});
