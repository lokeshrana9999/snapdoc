/**
 * The one content address of a document state, shared by exports (phase 4) and version history
 * (phase 5): the text's sha plus, for every image the print path draws, the original's sha256 and
 * the edit layer's sha. Equal manifest shas mean the same document, text and pixels.
 */
import type { VersionKind, VersionStats } from '@snapdoc/contracts';
import { referencedPrintImages } from '@snapdoc/markdown/print';
import { sha256 } from '../hash.js';
import type { Deps, VersionRow } from '../ports.js';

export interface ManifestImage {
  name: string;
  /** sha256 of the original; null when the file is missing (history only: exports refuse). */
  sha256: string | null;
  layerSha: string | null;
}

interface Manifest {
  schema: 1;
  docId: string;
  mdSha: string;
  images: ManifestImage[];
}

export interface Snapshot {
  mdSha: string;
  manifestSha: string;
  /** Sorted by name; stored as the version's edits_json. */
  images: ManifestImage[];
  stats: VersionStats;
}

/** Image names per markdown text: parsing is the costly part of a commit, and the same text recurs. */
const imageNamesByText = new Map<string, readonly string[]>();
export function printImageNames(markdown: string): readonly string[] {
  const key = sha256(markdown);
  let names = imageNamesByText.get(key);
  if (!names) {
    names = referencedPrintImages(markdown);
    if (imageNamesByText.size >= 64) imageNamesByText.delete(imageNamesByText.keys().next().value!);
    imageNamesByText.set(key, names);
  }
  return names;
}

const byName = (a: ManifestImage, b: ManifestImage): number => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0);

export function countWords(markdown: string): number {
  return markdown.split(/\s+/).filter((word) => /[\p{L}\p{N}]/u.test(word)).length;
}

/** Hash a document state. The image list is sorted, so its order in the text does not matter. */
export function snapshotOf(docId: string, markdown: string, images: readonly ManifestImage[]): Snapshot {
  const mdSha = sha256(markdown);
  const sorted = images.map(({ name, sha256: imageSha, layerSha }) => ({ name, sha256: imageSha, layerSha })).sort(byName);
  const manifest: Manifest = { schema: 1, docId, mdSha, images: sorted };
  return {
    mdSha,
    manifestSha: sha256(JSON.stringify(manifest)),
    images: sorted,
    stats: { words: countWords(markdown), images: sorted.length, editedImages: sorted.filter((i) => i.layerSha).length },
  };
}

/**
 * The images the text draws (plus `extra` names) as they are now, without the export checks:
 * history must never refuse.
 */
export function currentImages(
  deps: Pick<Deps, 'repo' | 'images'>, docId: string, markdown: string, extra: readonly string[] = [],
): ManifestImage[] {
  return [...new Set([...printImageNames(markdown), ...extra])].map((name) => ({
    name,
    sha256: deps.images.find(docId, name)?.info.sha256 ?? null,
    layerSha: deps.repo.getEdit(docId, name)?.layer_sha ?? null,
  }));
}

export interface RecordOptions {
  docId: string;
  /** Text as shown; hashed into the manifest. */
  markdown: string;
  /** Blob already holding the text (kind 'md' or 'raw-b64'): the version's md_sha. */
  textSha: string;
  kind: VersionKind;
  label?: string | null;
  parentId?: string | null;
  /** 'latest': reuse the newest version when it has the same manifest. Default 'latest'. */
  dedupe?: 'latest' | 'none';
  /**
   * Images to snapshot even if the text does not draw them. A "before restore" version lists the
   * images the restore will touch, so restoring it (the undo) puts every one of them back.
   */
  extraImages?: readonly string[];
}

/** Newest version that has a manifest: rejected saves (text-only) never block a dedupe. */
function newestSnapshot(versions: Deps['versions'], docId: string): VersionRow | undefined {
  return versions.list(docId, 20).find((row) => row.manifest_sha !== null);
}

/**
 * Insert a version of the document's current state (text plus current edit layers), in one
 * transaction with the dedupe check. Returns the new row, or the newest row when it already has
 * this exact content.
 */
export function recordSnapshot(deps: Pick<Deps, 'repo' | 'versions' | 'images' | 'ids' | 'clock'>, opts: RecordOptions): { row: VersionRow; created: boolean } {
  const { repo, versions, ids, clock } = deps;
  return repo.transaction(() => {
    const snap = snapshotOf(opts.docId, opts.markdown, currentImages(deps, opts.docId, opts.markdown, opts.extraImages));
    if ((opts.dedupe ?? 'latest') === 'latest') {
      const latest = newestSnapshot(versions, opts.docId);
      if (latest && latest.manifest_sha === snap.manifestSha) return { row: latest, created: false };
    }
    const id = ids.uuid();
    versions.insert({
      id,
      docId: opts.docId,
      parentId: opts.parentId ?? null,
      kind: opts.kind,
      label: opts.label ?? null,
      mdSha: opts.textSha,
      manifestSha: snap.manifestSha,
      editsJson: JSON.stringify(snap.images),
      statsJson: JSON.stringify(snap.stats),
      createdAt: clock.now().toISOString(),
    });
    return { row: versions.get(id)!, created: true };
  });
}
