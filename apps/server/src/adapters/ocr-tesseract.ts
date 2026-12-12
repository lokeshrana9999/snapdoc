/**
 * OCR_ADAPTER=tesseract (the default): tesseract.js in a Node worker thread, English data loaded
 * from the local `@tesseract.js-data/eng` package. No network at any point: the language data,
 * the wasm core and the worker script all come from node_modules (spike S4 measured this setup:
 * worker start ~0.5 s, recognize ~2.7 s on the 2560x1440 sample).
 *
 * One worker, created on the first request and kept for the next ones; requests run one at a
 * time. A request that fails or overruns its deadline terminates the worker, so a wedged worker
 * never blocks later requests: the next one starts a fresh worker.
 */
import { mkdirSync } from 'node:fs';
import { createRequire } from 'node:module';
import { createWorker, type Worker } from 'tesseract.js';
import { OcrError, type OcrLine, type OcrPort, type OcrResult } from '../ports.js';

const require = createRequire(import.meta.url);

export interface TesseractOcrOptions {
  /** Where tesseract caches the unpacked language data. */
  cacheDir: string;
  /** Requests allowed to wait behind the running one (default 2); more get OcrError('busy'). */
  maxQueued?: number;
  /** Deadline for one recognize, worker start included (default 60 s). */
  timeoutMs?: number;
}

interface TessWord { text: string; bbox: { x0: number; y0: number; x1: number; y1: number } }
interface TessLine { words?: TessWord[] }
interface TessBlock { paragraphs?: { lines?: TessLine[] }[] }

/** tesseract's block tree -> lines of words with boxes. Exported for tests. */
export function linesFromBlocks(blocks: TessBlock[] | null | undefined): OcrLine[] {
  const lines: OcrLine[] = [];
  for (const block of blocks ?? []) {
    for (const paragraph of block.paragraphs ?? []) {
      for (const line of paragraph.lines ?? []) {
        const words = (line.words ?? [])
          .filter((w) => typeof w.text === 'string' && w.text.trim() !== '')
          .map((w) => ({
            text: w.text.trim(),
            box: { x: w.bbox.x0, y: w.bbox.y0, w: Math.max(1, w.bbox.x1 - w.bbox.x0), h: Math.max(1, w.bbox.y1 - w.bbox.y0) },
          }));
        if (words.length > 0) lines.push({ words });
      }
    }
  }
  return lines;
}

export class TesseractOcrAdapter implements OcrPort {
  readonly name = 'tesseract';
  private worker: Promise<Worker> | null = null;
  private chain: Promise<unknown> = Promise.resolve();
  private pending = 0;
  private closed = false;
  private readonly maxQueued: number;
  private readonly timeoutMs: number;

  constructor(private readonly options: TesseractOcrOptions) {
    this.maxQueued = options.maxQueued ?? 2;
    this.timeoutMs = options.timeoutMs ?? 60_000;
  }

  private start(): Promise<Worker> {
    if (!this.worker) {
      mkdirSync(this.options.cacheDir, { recursive: true });
      const eng = require('@tesseract.js-data/eng') as { langPath: string; gzip: boolean };
      this.worker = createWorker('eng', 1, {
        langPath: eng.langPath,
        gzip: eng.gzip,
        cachePath: this.options.cacheDir,
        cacheMethod: 'write',
        // Without a handler tesseract rethrows worker errors as uncaught exceptions.
        errorHandler: () => undefined,
      });
      this.worker.catch(() => {
        this.worker = null;
      });
    }
    return this.worker;
  }

  private async stop(): Promise<void> {
    const worker = this.worker;
    this.worker = null;
    if (worker) await worker.then((w) => w.terminate()).catch(() => undefined);
  }

  recognize(image: Buffer, size: { width: number; height: number }): Promise<OcrResult> {
    if (this.closed) return Promise.reject(new OcrError('unavailable', 'OCR is shut down'));
    if (this.pending > this.maxQueued) return Promise.reject(new OcrError('busy', 'OCR is busy, try again shortly'));
    this.pending++;
    const run = async (): Promise<OcrResult> => {
      let timer: NodeJS.Timeout | undefined;
      const deadline = new Promise<never>((_, reject) => {
        timer = setTimeout(() => reject(new OcrError('failed', `OCR took longer than ${this.timeoutMs} ms`)), this.timeoutMs);
      });
      try {
        const work = (async () => {
          const worker = await this.start();
          const { data } = await worker.recognize(image, {}, { blocks: true, text: false });
          return { width: size.width, height: size.height, lines: linesFromBlocks(data.blocks as TessBlock[] | null) };
        })();
        work.catch(() => undefined); // a work that loses the race rejects later, once the worker is terminated
        return await Promise.race([work, deadline]);
      } catch (error) {
        await this.stop();
        if (error instanceof OcrError) throw error;
        throw new OcrError('failed', error instanceof Error ? error.message : String(error));
      } finally {
        clearTimeout(timer);
        this.pending--;
      }
    };
    const result = this.chain.then(run, run);
    this.chain = result.catch(() => undefined);
    return result;
  }

  async close(): Promise<void> {
    this.closed = true;
    await this.stop();
  }
}
