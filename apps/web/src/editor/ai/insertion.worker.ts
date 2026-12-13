import { markdownToPM, pmToMarkdown, type PMDoc } from '@snapdoc/markdown';

self.onmessage = ({ data }: MessageEvent<PMDoc>) => {
  try {
    const start = performance.now();
    const decoded = markdownToPM(pmToMarkdown(data));
    self.postMessage({ decoded, durationMs: performance.now() - start });
  } catch {
    self.postMessage(null);
  }
};
