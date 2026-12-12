import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { VersionDetailSchema, VersionSummarySchema, api, type DocSummary } from '@snapdoc/contracts';
import { DOC3, makeEnv, sampleImage, type TestEnv } from './helpers.js';

const IMAGE = 'billing-redaction-screen.png';
const DOC = 'zz-seeded-guide';

let env: TestEnv | undefined;
afterEach(async () => { await env?.close(); env = undefined; });

/** A seed folder with one document, its image, and the given files under edits/. */
function seedFolder(edits: Record<string, string>): string {
  const root = mkdtempSync(path.join(tmpdir(), 'snapdoc-seed-'));
  const dir = path.join(root, DOC);
  mkdirSync(path.join(dir, 'images'), { recursive: true });
  mkdirSync(path.join(dir, 'edits'), { recursive: true });
  writeFileSync(path.join(dir, 'document.md'), `# Seeded guide\n\nA shipped screenshot:\n\n![Billing](./images/${IMAGE})\n`);
  writeFileSync(path.join(dir, 'images', IMAGE), sampleImage(DOC3, IMAGE));
  for (const [name, json] of Object.entries(edits)) writeFileSync(path.join(dir, 'edits', name), json);
  return root;
}

async function layerFor(): Promise<{ width: number; height: number; sha256: string }> {
  const images = (await env!.app.inject(`/api/docs/${DOC3}/images`)).json() as { name: string; width: number; height: number; sha256: string }[];
  return images.find((image) => image.name === IMAGE)!;
}

describe('extra seed folders and shipped edit layers', () => {
  it('lists the extra seed document beside the samples and imports its layer before the first version', async () => {
    env = await makeEnv();
    const info = await layerFor();
    await env.close();
    const layer = {
      schema: 1,
      source: { sha256: info.sha256, width: info.width, height: info.height },
      crop: null,
      items: [{ id: 's1', type: 'step', at: { x: 120, y: 90 }, n: 1, size: 28, color: '#6551bf' }],
    };
    env = await makeEnv({ extraSeedDirs: [seedFolder({ [`${IMAGE}.json`]: JSON.stringify(layer) })] });

    const docs = (await env.app.inject('/api/docs')).json<DocSummary[]>();
    expect(docs.map((d) => d.id)).toContain(DOC);
    const edit = await env.app.inject(`/api/docs/${DOC}/edits/${IMAGE}`);
    expect(edit.statusCode, edit.body).toBe(200);
    expect(edit.json()).toEqual(layer);

    // The first version (the import) already carries the layer, so restoring it keeps the marks.
    const versions = VersionSummarySchema.array().parse((await env.app.inject(api.versions(DOC))).json());
    expect(versions).toHaveLength(1);
    const detail = VersionDetailSchema.parse((await env.app.inject(api.version(DOC, versions[0]!.id))).json());
    expect(detail.images?.find((image) => image.name === IMAGE)?.layer).toEqual(layer);
  });

  it('skips a seed layer that is not JSON or does not match its image, and still opens the document', async () => {
    env = await makeEnv({
      extraSeedDirs: [seedFolder({
        [`${IMAGE}.json`]: JSON.stringify({ schema: 1, source: { sha256: 'f'.repeat(64), width: 1, height: 1 }, crop: null, items: [] }),
        'missing.png.json': '{ not json',
      })],
    });
    const doc = await env.app.inject(`/api/docs/${DOC}`);
    expect(doc.statusCode).toBe(200);
    expect((await env.app.inject(`/api/docs/${DOC}/edits/${IMAGE}`)).statusCode).toBe(404);
  });

  it('imports once: a later boot does not overwrite edits made in the app', async () => {
    env = await makeEnv();
    const info = await layerFor();
    await env.close();
    const seeded = { schema: 1, source: { sha256: info.sha256, width: info.width, height: info.height }, crop: null, items: [] };
    env = await makeEnv({ extraSeedDirs: [seedFolder({ [`${IMAGE}.json`]: JSON.stringify(seeded) })] });
    await env.app.inject(`/api/docs/${DOC}`);
    const edited = { ...seeded, items: [{ id: 'r1', type: 'rect', box: { x: 10, y: 10, w: 50, h: 40 }, style: { color: '#e5484d', width: 4 } }] };
    expect((await env.app.inject({ method: 'PUT', url: `/api/docs/${DOC}/edits/${IMAGE}`, payload: edited })).statusCode).toBe(200);
    await env.reboot();
    expect((await env.app.inject(`/api/docs/${DOC}/edits/${IMAGE}`)).json()).toEqual(edited);
  });
});
