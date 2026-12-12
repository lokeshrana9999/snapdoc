/**
 * Worker lifecycle of the tesseract adapter, with createWorker mocked: no engine, no worker
 * threads. Covers the review findings: no worker after close(), and a worker that never finishes
 * starting must not wedge the queue or shutdown.
 */
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';

const createWorker = vi.fn();
vi.mock('tesseract.js', () => ({ createWorker: (...args: unknown[]) => createWorker(...args) }));

const { TesseractOcrAdapter } = await import('../src/adapters/ocr-tesseract.js');
const { OcrError } = await import('../src/ports.js');

const cacheDir = path.join(tmpdir(), 'snapdoc-ocr-lifecycle');
const size = { width: 10, height: 10 };
const img = Buffer.from('x');

function fakeWorker(recognize: () => Promise<unknown> = async () => ({ data: { blocks: [] } })) {
  return { recognize: vi.fn(recognize), terminate: vi.fn(async () => undefined) };
}

afterEach(() => createWorker.mockReset());

describe('tesseract adapter lifecycle', () => {
  it('a request queued before close() never starts a worker', async () => {
    let finish!: () => void;
    const first = fakeWorker(() => new Promise((r) => (finish = () => r({ data: { blocks: [] } }))));
    createWorker.mockResolvedValueOnce(first);
    const ocr = new TesseractOcrAdapter({ cacheDir });
    const a = ocr.recognize(img, size);
    const b = ocr.recognize(img, size); // queued behind a
    await vi.waitFor(() => expect(first.recognize).toHaveBeenCalled());
    const closing = ocr.close();
    finish();
    await a.catch(() => undefined);
    await expect(b).rejects.toMatchObject({ code: 'unavailable' });
    await closing;
    expect(createWorker).toHaveBeenCalledTimes(1);
    expect(first.terminate).toHaveBeenCalled();
  });

  it('a worker that never finishes starting times out without wedging the queue or close()', async () => {
    createWorker.mockReturnValueOnce(new Promise(() => undefined)); // thread died while starting
    const healthy = fakeWorker();
    createWorker.mockResolvedValueOnce(healthy);
    const ocr = new TesseractOcrAdapter({ cacheDir, timeoutMs: 50, maxQueued: 0 });

    const hung = ocr.recognize(img, size);
    await expect(hung).rejects.toBeInstanceOf(OcrError);
    await expect(hung).rejects.toMatchObject({ code: 'failed' });

    // The slot was freed and a fresh worker serves the next request.
    await expect(ocr.recognize(img, size)).resolves.toMatchObject({ lines: [] });
    expect(createWorker).toHaveBeenCalledTimes(2);

    const t0 = Date.now();
    await ocr.close();
    expect(Date.now() - t0).toBeLessThan(1_000);
    expect(healthy.terminate).toHaveBeenCalled();
  });

  it('close() gives up on a hung start after a bounded wait', async () => {
    createWorker.mockReturnValueOnce(new Promise(() => undefined));
    const ocr = new TesseractOcrAdapter({ cacheDir, timeoutMs: 10_000 });
    const pending = ocr.recognize(img, size);
    await vi.waitFor(() => expect(createWorker).toHaveBeenCalled());
    const t0 = Date.now();
    await ocr.close();
    expect(Date.now() - t0).toBeLessThan(3_000);
    pending.catch(() => undefined);
  });
});
