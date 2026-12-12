/** Words for the history drawer. Pure, so it is tested without a DOM. */
import type { DiffLine, ImageChange, VersionSummary } from '@snapdoc/contracts';

const KIND_LABEL: Record<VersionSummary['kind'], string> = {
  auto: 'Auto-saved',
  manual: 'Saved version',
  export: 'Exported PDF',
  restore: 'Restored',
  import: 'Imported',
  conflict: 'Rejected save',
};

const LABEL_TEXT: Record<string, string> = {
  idle: 'after a pause in editing',
  'image edit': 'after an image edit',
  'before restore': 'before a restore',
  imported: 'as first opened',
  'edited on disk': 'edited outside the app',
  export: '',
};

/** Title of a timeline entry, eg "Auto-saved after an image edit". */
export function versionTitle(v: Pick<VersionSummary, 'kind' | 'label'>): string {
  const base = KIND_LABEL[v.kind];
  if (!v.label) return base;
  if (v.kind === 'manual') return v.label;
  if (v.kind === 'restore') return 'Restored an earlier version';
  const known = LABEL_TEXT[v.label];
  if (known !== undefined) return known ? `${base} ${known}` : base;
  return `${base}: ${v.label}`;
}

const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

/** "312 words · 2 of 3 images edited". */
export function statsLine(v: Pick<VersionSummary, 'stats' | 'hasImages'>): string {
  if (!v.stats) return v.hasImages ? '' : 'Text only';
  const parts = [plural(v.stats.words, 'word')];
  if (v.stats.images > 0) parts.push(`${v.stats.editedImages} of ${plural(v.stats.images, 'image')} edited`);
  return parts.join(' · ');
}

/** "just now", "5 min ago", "3 h ago", else a date and time. */
export function relativeTime(iso: string, now: number = Date.now()): string {
  const then = Date.parse(iso);
  const seconds = Math.round((now - then) / 1000);
  if (seconds < 45) return 'just now';
  if (seconds < 3600) return `${Math.max(1, Math.round(seconds / 60))} min ago`;
  if (seconds < 6 * 3600) return `${Math.round(seconds / 3600)} h ago`;
  return new Date(then).toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' });
}

const TOOL_NAMES: Record<string, [string, string]> = {
  rect: ['rectangle', 'rectangles'],
  ellipse: ['ellipse', 'ellipses'],
  arrow: ['arrow', 'arrows'],
  text: ['text label', 'text labels'],
  blur: ['blur', 'blurs'],
};

function toolCount(type: string, n: number): string {
  const [one, many] = TOOL_NAMES[type] ?? [`${type} item`, `${type} items`];
  return `${n} ${n === 1 ? one : many}`;
}

/** Item counts as words: "1 blur, 2 arrows", or "no edits". */
export function countsText(counts: Record<string, number>): string {
  const parts = Object.entries(counts).filter(([, n]) => n > 0).map(([type, n]) => toolCount(type, n));
  return parts.length ? parts.join(', ') : 'no edits';
}

/** What restoring does to one image, eg "now 1 blur; in this version 2 blurs, 1 arrow (crop changes)". */
export function imageChangeText(change: ImageChange): string {
  const verbs: string[] = [];
  if (change.added) verbs.push(`brings back ${plural(change.added, 'item')}`);
  if (change.removed) verbs.push(`removes ${plural(change.removed, 'item')}`);
  if (change.changed) verbs.push(`moves or restyles ${plural(change.changed, 'item')}`);
  if (change.cropChanged) verbs.push('changes the crop');
  return `Restore ${verbs.join(', ')}: now ${countsText(change.before)}; this version has ${countsText(change.after)}.`;
}

export type DiffRow = DiffLine | { op: 'skip'; count: number };

/** Keep `context` unchanged lines around each change and fold the rest into "skip" rows. */
export function foldDiff(lines: readonly DiffLine[], context = 2): DiffRow[] {
  const keep = new Array<boolean>(lines.length).fill(false);
  lines.forEach((line, i) => {
    if (line.op === 'eq') return;
    for (let j = Math.max(0, i - context); j <= Math.min(lines.length - 1, i + context); j++) keep[j] = true;
  });
  const rows: DiffRow[] = [];
  let skipped = 0;
  lines.forEach((line, i) => {
    if (keep[i]) {
      if (skipped) rows.push({ op: 'skip', count: skipped });
      skipped = 0;
      rows.push(line);
    } else skipped++;
  });
  if (skipped) rows.push({ op: 'skip', count: skipped });
  return rows;
}
