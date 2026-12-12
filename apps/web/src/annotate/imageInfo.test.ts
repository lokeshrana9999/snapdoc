import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { DocId, ImageInfo, ImageName } from '@snapdoc/contracts';

const listeners = new Set<(id: DocId) => void>();
const listImages = vi.fn<(id: DocId) => Promise<ImageInfo[]>>();

vi.mock('../api', () => ({
  listImages: (id: DocId) => listImages(id),
  onImagesChanged: (fn: (id: DocId) => void) => {
    listeners.add(fn);
    return () => listeners.delete(fn);
  },
}));

const { getImageInfo, invalidateImageInfo, INFO_TTL_MS } = await import('./imageInfo');
const { publishEdit } = await import('./editVersion');

const DOC = 'doc1' as DocId;
const OTHER = 'doc2' as DocId;
const info = (name: string, sha = 'a'): ImageInfo =>
  ({ name: name as ImageName, src: `/img/${name}`, sha256: sha, width: 10, height: 10, editSha: null }) as unknown as ImageInfo;

/** What a document change in this tab tells the cache (api.ts calls every listener). */
const imagesChanged = (id: DocId) => listeners.forEach((fn) => fn(id));

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date('2026-12-13T10:00:00Z'));
  invalidateImageInfo();
  listImages.mockReset();
  listImages.mockImplementation(async () => [info('a.png'), info('b.png'), info('c.png')]);
});
afterEach(() => vi.useRealTimers());

describe('getImageInfo', () => {
  it('images that mount at once share one request', async () => {
    const all = await Promise.all(['a.png', 'b.png', 'c.png'].map((n) => getImageInfo(DOC, n as ImageName)));
    expect(all.map((i) => i.name)).toEqual(['a.png', 'b.png', 'c.png']);
    expect(listImages).toHaveBeenCalledTimes(1);
  });

  it('later waves read the completed index: still one request', async () => {
    await getImageInfo(DOC, 'a.png' as ImageName);
    vi.advanceTimersByTime(3000);
    const b = await getImageInfo(DOC, 'b.png' as ImageName);
    const c = await getImageInfo(DOC, 'c.png' as ImageName);
    expect([b.name, c.name]).toEqual(['b.png', 'c.png']);
    expect(listImages).toHaveBeenCalledTimes(1);
  });

  it('keeps one index per document', async () => {
    await getImageInfo(DOC, 'a.png' as ImageName);
    await getImageInfo(OTHER, 'a.png' as ImageName);
    expect(listImages.mock.calls.map((c) => c[0])).toEqual([DOC, OTHER]);
  });

  it('expires: after the time limit the list is asked again', async () => {
    await getImageInfo(DOC, 'a.png' as ImageName);
    vi.advanceTimersByTime(INFO_TTL_MS - 1);
    await getImageInfo(DOC, 'a.png' as ImageName);
    expect(listImages).toHaveBeenCalledTimes(1);
    vi.advanceTimersByTime(2);
    await getImageInfo(DOC, 'a.png' as ImageName);
    expect(listImages).toHaveBeenCalledTimes(2);
  });

  it('a name the index does not know is asked again (an upload from elsewhere); a name that is not there throws', async () => {
    await getImageInfo(DOC, 'a.png' as ImageName);
    listImages.mockImplementation(async () => [info('a.png'), info('new.png')]);
    expect((await getImageInfo(DOC, 'new.png' as ImageName)).name).toBe('new.png');
    expect(listImages).toHaveBeenCalledTimes(2);
    await expect(getImageInfo(DOC, 'nope.png' as ImageName)).rejects.toThrow('Image nope.png not found');
  });

  it('an upload, a swap or a restore (api.ts tells the cache) drops the index', async () => {
    await getImageInfo(DOC, 'a.png' as ImageName);
    listImages.mockImplementation(async () => [info('a.png', 'changed')]);
    imagesChanged(DOC);
    expect((await getImageInfo(DOC, 'a.png' as ImageName)).sha256).toBe('changed');
    expect(listImages).toHaveBeenCalledTimes(2);
  });

  it('a change to another document leaves this one alone', async () => {
    await getImageInfo(DOC, 'a.png' as ImageName);
    imagesChanged(OTHER);
    await getImageInfo(DOC, 'b.png' as ImageName);
    expect(listImages).toHaveBeenCalledTimes(1);
  });

  it('a published edit layer drops the index (the edit hash changed)', async () => {
    await getImageInfo(DOC, 'a.png' as ImageName);
    publishEdit(DOC, 'a.png' as ImageName, null);
    await getImageInfo(DOC, 'a.png' as ImageName);
    expect(listImages).toHaveBeenCalledTimes(2);
  });

  it('a request that was on its way when the index was dropped answers its callers but is not stored', async () => {
    let release!: (list: ImageInfo[]) => void;
    listImages.mockImplementationOnce(() => new Promise<ImageInfo[]>((resolve) => (release = resolve)));
    const before = getImageInfo(DOC, 'a.png' as ImageName);
    imagesChanged(DOC); // e.g. a swap finished while the list was on its way
    release([info('a.png', 'old')]);
    expect((await before).sha256).toBe('old');
    // Not stored: the next caller asks again and gets the current list.
    listImages.mockImplementation(async () => [info('a.png', 'new')]);
    expect((await getImageInfo(DOC, 'a.png' as ImageName)).sha256).toBe('new');
    expect(listImages).toHaveBeenCalledTimes(2);
  });

  it('a failed request is not remembered: the next caller tries again', async () => {
    listImages.mockImplementationOnce(async () => {
      throw new Error('offline');
    });
    await expect(getImageInfo(DOC, 'a.png' as ImageName)).rejects.toThrow('offline');
    expect((await getImageInfo(DOC, 'a.png' as ImageName)).name).toBe('a.png');
    expect(listImages).toHaveBeenCalledTimes(2);
  });
});
