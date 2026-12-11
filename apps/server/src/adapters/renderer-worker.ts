/**
 * Worker-thread side of WorkerRenderer. Runs PlaywrightRenderer here so that print HTML
 * (markdown, highlighting), Playwright's protocol parsing of multi-MB messages, the PDF
 * post-step and its hash never block the server's event loop.
 */
import { parentPort, workerData } from 'node:worker_threads';
import { sha256 } from '../hash.js';
import type { RenderInput } from '../ports.js';
import { PlaywrightRenderer } from './playwright-renderer.js';
import type { WorkerRequest, WorkerResponse, WireInput } from './worker-protocol.js';

const port = parentPort;
if (!port) throw new Error('renderer-worker must run in a worker thread');
const { deadlineMs, warm } = workerData as { deadlineMs?: number; warm?: boolean };
const renderer = new PlaywrightRenderer({ deadlineMs });

const post = (message: WorkerResponse, transfer: ArrayBuffer[] = []): void => port.postMessage(message, transfer);

let lastStatus = '';
function reportStatus(): void {
  const status = renderer.status();
  const json = JSON.stringify(status);
  if (json === lastStatus) return;
  lastStatus = json;
  post({ type: 'status', status });
}
// The browser can die between renders (crash, kill); keep the parent's view fresh.
setInterval(reportStatus, 200).unref();

function toInput(wire: WireInput): RenderInput {
  return {
    ...wire,
    images: wire.images.map(({ data, ...image }) => {
      const bytes = Buffer.from(data.buffer, data.byteOffset, data.byteLength);
      return { ...image, bytes: async () => bytes };
    }),
  };
}

port.on('message', (message: WorkerRequest) => {
  if (message.type === 'render') {
    void (async () => {
      try {
        const pdf = await renderer.renderPdf(toInput(message.input));
        const data = new Uint8Array(pdf.bytes);
        post({ type: 'result', id: message.id, data, pages: pdf.pages, sha256: sha256(pdf.bytes) }, [data.buffer]);
      } catch (error) {
        post({
          type: 'error', id: message.id,
          name: error instanceof Error ? error.name : 'Error',
          message: error instanceof Error ? error.message : String(error),
        });
      } finally {
        reportStatus();
      }
    })();
  } else if (message.type === 'close') {
    void renderer.close().catch(() => undefined).finally(() => {
      reportStatus();
      post({ type: 'closed' });
      port.close();
    });
  }
});

if (warm) {
  void renderer.warm().catch(() => undefined).finally(reportStatus);
}
reportStatus();
