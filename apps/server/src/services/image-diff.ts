/** What restoring a version does to one image's edits: item counts and changes by id. Pure. */
import type { EditLayer, ImageChange } from '@snapdoc/contracts';
import { canonicalJson } from './edits.js';

function countByType(layer: EditLayer | null): Record<string, number> {
  const counts: Record<string, number> = {};
  for (const item of layer?.items ?? []) counts[item.type] = (counts[item.type] ?? 0) + 1;
  return counts;
}

/** Compare the current layer with the version's; null when restoring would not change the image. */
export function imageChange(name: string, current: EditLayer | null, version: EditLayer | null): ImageChange | null {
  const now = new Map((current?.items ?? []).map((item) => [item.id, canonicalJson(item)]));
  const then = new Map((version?.items ?? []).map((item) => [item.id, canonicalJson(item)]));
  let added = 0;
  let changed = 0;
  for (const [id, json] of then) {
    const before = now.get(id);
    if (before === undefined) added++;
    else if (before !== json) changed++;
  }
  let removed = 0;
  for (const id of now.keys()) if (!then.has(id)) removed++;
  const cropChanged = canonicalJson(current?.crop ?? null) !== canonicalJson(version?.crop ?? null);
  if (added === 0 && removed === 0 && changed === 0 && !cropChanged) return null;
  return { name, before: countByType(current), after: countByType(version), added, removed, changed, cropChanged };
}
