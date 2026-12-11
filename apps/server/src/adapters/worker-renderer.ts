import { Worker } from 'node:worker_threads';
import type { BrowserStatus, RenderInput, RenderedPdf, Renderer } from '../ports.js';
import { PLAYWRIGHT_RENDERER_VERSION } from './playwright-renderer.js';
import type { WorkerRequest, WorkerResponse, WireImage } from './worker-protocol.js';

export interface WorkerRendererOptions {
  /** Upper bound for one render inside the worker. Default 60 s. */
  deadlineMs?: number;
  /** Launch Chromium and load the print pipeline as soon as the worker starts. */
  warm?: boolean;
}

interface Pending {
  resolve: (pdf: RenderedPdf) => void;
  reject: (error: Error) => void;
}

/** An error from the worker, keeping its name (eg RenderTimeoutError). */
class WorkerRenderError extends Error {
  constructor(override readonly name: string, message: string) {
    super(message);
  }
}

/**
 * Renderer adapter that runs PlaywrightRenderer (one Chromium, a context per job) in a worker
 * thread, so the server's event loop only moves bytes. Image bytes are read here and transferred;
 * the worker's PlaywrightRenderer checks them against their sha256 (verifiedBytes). The PDF comes
 * back transferred with its sha256. If the worker dies, pending renders reject and the next
 * render starts a new worker; `launches` keeps counting across workers.
 */
export class WorkerRenderer implements Renderer {
  readonly version = PLAYWRIGHT_RENDERER_VERSION;
  private worker: Worker | undefined;
  private readonly pending = new Map<number, Pending>();
  private nextId = 1;
  private lastStatus: BrowserStatus = { state: 'idle', launches: 0, pid: null };
  private priorLaunches = 0;
  private closing: Promise<void> | undefined;

  constructor(private readonly options: WorkerRendererOptions = {}) {
    if (options.warm) this.ensure();
  }

  private ensure(): Worker {
    if (this.worker) return this.worker;
    this.priorLaunches = this.lastStatus.launches;
    const worker = new Worker(new URL('./renderer-worker-boot.mjs', import.meta.url), {
      workerData: { deadlineMs: this.options.deadlineMs, warm: this.options.warm ?? false },
    });
    this.worker = worker;
    worker.on('message', (message: WorkerResponse) => this.onMessage(message));
    const gone = (error: Error) => {
      if (this.worker === worker) this.worker = undefined;
      this.lastStatus = { ...this.lastStatus, state: 'down', pid: null };
      for (const [id, pending] of this.pending) {
        this.pending.delete(id);
        pending.reject(error);
      }
    };
    worker.on('error', gone);
    worker.on('exit', (code) => gone(new Error(`Renderer worker exited (code ${code})`)));
    return worker;
  }

  private onMessage(message: WorkerResponse): void {
    if (message.type === 'status') {
      // Each worker counts its own launches from 0; add those of the workers before it.
      this.lastStatus = { ...message.status, launches: this.priorLaunches + message.status.launches };
      return;
    }
    if (message.type === 'closed') return;
    const pending = this.pending.get(message.id);
    if (!pending) return;
    this.pending.delete(message.id);
    if (message.type === 'result') {
      const bytes = Buffer.from(message.data.buffer, message.data.byteOffset, message.data.byteLength);
      pending.resolve({ bytes, pages: message.pages, sha256: message.sha256 });
    } else {
      pending.reject(new WorkerRenderError(message.name, message.message));
    }
  }

  async renderPdf(input: RenderInput): Promise<RenderedPdf> {
    if (this.closing) throw new Error('Renderer is closed');
    const images: WireImage[] = [];
    for (const { bytes, ...image } of input.images) {
      // Unverified here on purpose: the worker's PlaywrightRenderer hashes them (verifiedBytes).
      const buffer = await bytes();
      // Transfer without copying when the Buffer owns its whole ArrayBuffer; small ones share Node's pool.
      const owned = buffer.byteOffset === 0 && buffer.byteLength === buffer.buffer.byteLength && buffer.buffer instanceof ArrayBuffer;
      images.push({ ...image, data: owned ? new Uint8Array(buffer.buffer, 0, buffer.byteLength) : new Uint8Array(buffer) });
    }
    // close() may have started while the images were read: never spawn or feed a worker after it.
    if (this.closing) throw new Error('Renderer is closed');
    const worker = this.ensure();
    const id = this.nextId++;
    const request: WorkerRequest = { type: 'render', id, input: { ...input, images } };
    return new Promise<RenderedPdf>((resolve, reject) => {
      // Transferring detaches these buffers: RenderImage.bytes() must return a fresh Buffer per call.
      worker.postMessage(request, images.map((image) => image.data.buffer as ArrayBuffer));
      this.pending.set(id, { resolve, reject });
    });
  }

  status(): BrowserStatus {
    return this.lastStatus;
  }

  /** Close Chromium inside the worker, then the worker; terminate it if it does not finish in 10 s. */
  close(): Promise<void> {
    this.closing ??= (async () => {
      const worker = this.worker;
      if (!worker) return;
      const exited = new Promise<void>((resolve) => worker.once('exit', () => resolve()));
      worker.postMessage({ type: 'close' } satisfies WorkerRequest);
      const timer = setTimeout(() => void worker.terminate(), 10_000);
      await exited;
      clearTimeout(timer);
    })();
    return this.closing;
  }
}
