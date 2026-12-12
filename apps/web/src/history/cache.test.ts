// @vitest-environment node
import { describe, expect, it } from 'vitest';
import type { VersionDetail } from '@snapdoc/contracts';
import { createCachedProducer, createSerialQueue, imageKey, previewKey, SizedLru } from './cache';

type Image = NonNullable<VersionDetail['images']>[number];

const layer = { items: [] } as unknown as NonNullable<Image['layer']>;
const image = (over: Partial<Image> = {}): Image => ({
  name: 'a.png' as Image['name'],
  sha256: 'orig-1',
  layerSha: 'layer-1',
  layer,
  originalMatches: true,
  ...over,
});

describe('SizedLru', () => {
  it('drops the least recently used entry past the count', () => {
    const lru = new SizedLru(2, 1000);
    lru.set('a', '1');
    lru.set('b', '2');
    expect(lru.get('a')).toBe('1'); // a is now the most recent
    lru.set('c', '3');
    expect(lru.get('b')).toBeUndefined();
    expect(lru.get('a')).toBe('1');
    expect(lru.get('c')).toBe('3');
  });

  it('is bounded by the total length of its values, and keeps nothing larger than the budget', () => {
    const lru = new SizedLru(10, 10);
    lru.set('a', '123456');
    lru.set('b', '1234');
    expect(lru.size).toBe(2);
    lru.set('c', '12'); // 12 > 10: the oldest goes
    expect(lru.get('a')).toBeUndefined();
    expect(lru.size).toBe(2);
    lru.set('huge', 'x'.repeat(11));
    expect(lru.get('huge')).toBeUndefined();
    expect(lru.get('b')).toBe('1234'); // a value over budget evicts nobody
    lru.set('b', '1'); // replacing frees the old size
    expect(lru.get('b')).toBe('1');
  });
});

describe('cache keys', () => {
  it('change with anything the picture depends on: original, layer, match, size, document', () => {
    const base = imageKey('doc', image(), 240);
    expect(imageKey('doc', image(), 240)).toBe(base);
    expect(imageKey('doc', image({ sha256: 'orig-2' }), 240)).not.toBe(base);
    expect(imageKey('doc', image({ layerSha: 'layer-2' }), 240)).not.toBe(base);
    expect(imageKey('doc', image({ originalMatches: false }), 240)).not.toBe(base);
    expect(imageKey('doc', image(), 1400)).not.toBe(base);
    expect(imageKey('other', image(), 240)).not.toBe(base);
    expect(imageKey('doc', image({ name: 'b.png' as Image['name'] }), 240)).not.toBe(base);
  });

  it('has no key for a layer without a hash (drawn every time rather than risk another layer)', () => {
    expect(imageKey('doc', image({ layerSha: null }), 240)).toBeNull();
    expect(imageKey('doc', image({ layer: null, layerSha: null }), 240)).not.toBeNull();
  });

  it('a preview page is keyed by version, title and every image; any unkeyable image makes it unkeyable', () => {
    const detail = (images: Image[] | null, id = 'v1'): VersionDetail =>
      ({ version: { id, manifestSha: 'm' }, images, markdown: '', diff: { lines: [], added: 0, removed: 0, truncated: false }, imageChanges: [] }) as unknown as VersionDetail;
    const key = previewKey('doc', detail([image()]), 'Title', 1400);
    expect(previewKey('doc', detail([image()]), 'Title', 1400)).toBe(key);
    expect(previewKey('doc', detail([image()], 'v2'), 'Title', 1400)).not.toBe(key);
    expect(previewKey('doc', detail([image()]), 'Other', 1400)).not.toBe(key);
    expect(previewKey('doc', detail([image({ layerSha: 'layer-2' })]), 'Title', 1400)).not.toBe(key);
    expect(previewKey('doc', detail([image({ originalMatches: false })]), 'Title', 1400)).not.toBe(key);
    expect(previewKey('doc', detail([image({ layerSha: null })]), 'Title', 1400)).toBeNull();
    expect(previewKey('doc', detail(null), 'Title', 1400)).not.toBeNull();
  });
});

describe('createSerialQueue', () => {
  it('runs tasks one at a time, in order, with a turn of the event loop before each', async () => {
    const log: string[] = [];
    const queue = createSerialQueue(async () => void log.push('yield'));
    const results = await Promise.all([
      queue(async () => {
        log.push('a:start');
        await Promise.resolve();
        log.push('a:end');
        return 1;
      }),
      queue(async () => {
        log.push('b:start');
        return 2;
      }),
    ]);
    expect(results).toEqual([1, 2]);
    expect(log).toEqual(['yield', 'a:start', 'a:end', 'yield', 'b:start']);
  });

  it('a failing task does not stop the ones behind it', async () => {
    const queue = createSerialQueue(async () => undefined);
    const failing = queue(async () => {
      throw new Error('boom');
    });
    const after = queue(async () => 'ok');
    await expect(failing).rejects.toThrow('boom');
    await expect(after).resolves.toBe('ok');
  });
});

describe('createCachedProducer', () => {
  it('draws once per key: a second ask is a cache hit, concurrent asks share one flight', async () => {
    const producer = createCachedProducer(new SizedLru(10, 1000));
    let calls = 0;
    const produce = async () => {
      calls++;
      return 'png';
    };
    const [a, b] = await Promise.all([producer.run('k', produce), producer.run('k', produce)]);
    expect([a, b]).toEqual(['png', 'png']);
    expect(calls).toBe(1);
    await expect(producer.run('k', produce)).resolves.toBe('png');
    expect(calls).toBe(1);
    expect(producer.peek('k')).toBe('png');
    // Another layer of the same image is another key: drawn again.
    await producer.run('k2', produce);
    expect(calls).toBe(2);
  });

  it('does not keep nothing-to-show or failures', async () => {
    const producer = createCachedProducer(new SizedLru(10, 1000));
    let calls = 0;
    await producer.run('none', async () => (calls++, undefined));
    await producer.run('none', async () => (calls++, undefined));
    expect(calls).toBe(2);
    await expect(producer.run('bad', async () => Promise.reject(new Error('x')))).rejects.toThrow('x');
    await expect(producer.run('bad', async () => 'fine')).resolves.toBe('fine');
  });

  it('without a key it always draws and keeps nothing', async () => {
    const producer = createCachedProducer(new SizedLru(10, 1000));
    let calls = 0;
    const produce = async () => (calls++, 'x');
    await producer.run(null, produce);
    await producer.run(null, produce);
    expect(calls).toBe(2);
  });

  it('skips queued work once every caller has left, but not while one still waits', async () => {
    const producer = createCachedProducer(new SizedLru(10, 1000));
    const queue = createSerialQueue(async () => undefined);
    let drawn = 0;
    const draw = (wanted: () => boolean) => queue(async () => (wanted() ? (drawn++, 'png') : undefined));

    const first = new AbortController();
    const second = new AbortController();
    const blocker = queue(async () => 'busy'); // something ahead in line
    const a = producer.run('shared', draw, first.signal);
    const b = producer.run('shared', draw, second.signal);
    first.abort(); // one of two leaves: the drawing still has a caller
    await blocker;
    await expect(Promise.all([a, b])).resolves.toEqual(['png', 'png']);
    expect(drawn).toBe(1);

    const gone = new AbortController();
    const blocker2 = queue(async () => 'busy');
    const c = producer.run('lonely', draw, gone.signal);
    gone.abort(); // the only caller leaves while the drawing waits in line
    await blocker2;
    await expect(c).resolves.toBeUndefined();
    expect(drawn).toBe(1); // never drawn
    expect(producer.peek('lonely')).toBeUndefined();
    // Asking again later draws it (the skipped flight is not joined).
    await expect(producer.run('lonely', draw)).resolves.toBe('png');
    expect(drawn).toBe(2);
  });

  it('a caller whose signal is already aborted does not hold a drawing alive', async () => {
    const producer = createCachedProducer(new SizedLru(10, 1000));
    const queue = createSerialQueue(async () => undefined);
    let drawn = 0;
    const gone = new AbortController();
    gone.abort();
    const result = await producer.run('k', (wanted) => queue(async () => (wanted() ? (drawn++, 'png') : undefined)), gone.signal);
    expect(result).toBeUndefined();
    expect(drawn).toBe(0);
  });
});
