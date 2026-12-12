/**
 * Use case: suggest redaction boxes for one image of a document. Reads the ORIGINAL bytes (never
 * the annotated result), runs them through the OcrPort, then the pure pattern pipeline.
 *
 * Results are cached by the original's sha256 (the boxes depend on nothing else), so asking twice
 * for the same pixels, or for the same file in two documents, costs one OCR run. Concurrent asks
 * for the same pixels share one run.
 */
import type { RedactionResponse } from '@snapdoc/contracts';
import { OcrError, type Deps, type OcrPort } from '../../ports.js';
import { requireDoc } from '../docs.js';
import { DomainError } from '../errors.js';
import { requireImage } from '../images.js';
import { suggestFromOcr } from './patterns.js';

const CACHE_SIZE = 32;

export class RedactionService {
  private readonly cache = new Map<string, RedactionResponse['suggestions']>();
  private readonly inFlight = new Map<string, Promise<RedactionResponse['suggestions']>>();

  constructor(
    private readonly deps: Deps,
    private readonly ocr: OcrPort,
    private readonly now: () => number = () => performance.now(),
  ) {}

  async suggest(docId: string, name: string): Promise<RedactionResponse> {
    requireDoc(this.deps, docId);
    const { info } = requireImage(this.deps, docId, name);
    const cached = this.cache.get(info.sha256);
    if (cached) {
      // Refresh recency.
      this.cache.delete(info.sha256);
      this.cache.set(info.sha256, cached);
      return { sha256: info.sha256, suggestions: cached, ms: 0 };
    }
    const started = this.now();
    let run = this.inFlight.get(info.sha256);
    if (!run) {
      run = (async () => {
        const bytes = await this.deps.images.readAsync(docId, name);
        const result = await this.ocr.recognize(bytes, { width: info.width, height: info.height });
        return suggestFromOcr({ ...result, width: info.width, height: info.height });
      })();
      this.inFlight.set(info.sha256, run);
      run.then(
        (suggestions) => this.remember(info.sha256, suggestions),
        () => undefined,
      ).finally(() => this.inFlight.delete(info.sha256));
    }
    try {
      const suggestions = await run;
      return { sha256: info.sha256, suggestions, ms: Math.round(this.now() - started) };
    } catch (error) {
      throw toDomainError(error);
    }
  }

  private remember(sha: string, suggestions: RedactionResponse['suggestions']): void {
    this.cache.set(sha, suggestions);
    while (this.cache.size > CACHE_SIZE) {
      const oldest = this.cache.keys().next().value;
      if (oldest === undefined) break;
      this.cache.delete(oldest);
    }
  }
}

function toDomainError(error: unknown): unknown {
  if (!(error instanceof OcrError)) return error;
  if (error.code === 'unavailable') return new DomainError('ocr_unavailable', error.message);
  if (error.code === 'busy') return new DomainError('busy', error.message);
  return new DomainError('ocr_failed', `OCR failed: ${error.message}`);
}
