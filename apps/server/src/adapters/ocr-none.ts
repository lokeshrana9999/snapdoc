/** OCR_ADAPTER=none: smart redaction switched off. Every request answers 503 `ocr_unavailable`. */
import { OcrError, type OcrPort, type OcrResult } from '../ports.js';

export class NoneOcrAdapter implements OcrPort {
  readonly name = 'none';

  recognize(): Promise<OcrResult> {
    return Promise.reject(new OcrError('unavailable', 'OCR is turned off (OCR_ADAPTER=none)'));
  }

  close(): Promise<void> {
    return Promise.resolve();
  }
}
