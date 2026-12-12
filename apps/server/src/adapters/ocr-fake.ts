/**
 * OCR_ADAPTER=fake, and the adapter every unit test injects: never runs an OCR engine. It answers
 * with a fixed set of lines (by default the words S4 read on sample 03's billing screen, so the
 * redaction flow can be demoed and tested without tesseract), scaled to the image passed in.
 */
import { OcrError, type OcrLine, type OcrPort, type OcrResult } from '../ports.js';

const w = (text: string, x: number, y: number, width: number, height: number) => ({ text, box: { x, y, w: width, h: height } });

/** Sample 03 (`billing-redaction-screen.png`, 2560x1440): the three targets plus surrounding text, boxes as S4 found them. */
export const SAMPLE03_LINES: OcrLine[] = [
  { words: [w('Account', 576, 300, 120, 22), w('Owner', 702, 300, 90, 22)] },
  { words: [w('Bank', 576, 380, 70, 22), w('Routing', 652, 380, 110, 22), w('/', 768, 380, 10, 22), w('IBAN', 784, 380, 70, 22)] },
  {
    words: [
      w('DE89', 576, 425, 62, 19), w('3704', 646, 425, 62, 19), w('0044', 716, 425, 62, 19),
      w('0532', 786, 425, 62, 19), w('0130', 856, 425, 62, 19), w('00', 926, 425, 53, 19),
    ],
  },
  { words: [w('Tax', 576, 610, 50, 22), w('ID', 632, 610, 30, 22)] },
  { words: [w('AABCN4821K', 574, 652, 150, 40)] },
  { words: [w('ERP', 576, 980, 50, 22), w('Webhook', 632, 980, 120, 22), w('Key', 758, 980, 50, 22)] },
  { words: [w('erp_secret_7f3a91cob2e8441d', 575, 1021, 355, 22)] },
];
export const SAMPLE03_SIZE = { width: 2560, height: 1440 } as const;

export interface FakeOcrOptions {
  /** Lines to return, in the coordinates of `size`. Default: SAMPLE03_LINES. */
  lines?: OcrLine[];
  /** Size the lines were written for; they are scaled to each image. Default SAMPLE03_SIZE. */
  size?: { width: number; height: number };
  /** Fail every call with this code (to test error mapping). */
  fail?: OcrError['code'];
  /** Delay before answering, ms. Default 0. */
  delayMs?: number;
}

export class FakeOcrAdapter implements OcrPort {
  readonly name = 'fake';
  calls = 0;
  private closed = false;

  constructor(private readonly options: FakeOcrOptions = {}) {}

  async recognize(_image: Buffer, size: { width: number; height: number }): Promise<OcrResult> {
    this.calls++;
    if (this.closed) throw new OcrError('unavailable', 'OCR is shut down');
    if (this.options.delayMs) await new Promise((r) => setTimeout(r, this.options.delayMs));
    if (this.options.fail) throw new OcrError(this.options.fail);
    const from = this.options.size ?? SAMPLE03_SIZE;
    const sx = size.width / from.width;
    const sy = size.height / from.height;
    const lines = (this.options.lines ?? SAMPLE03_LINES).map((line) => ({
      words: line.words.map((word) => ({
        text: word.text,
        box: { x: word.box.x * sx, y: word.box.y * sy, w: word.box.w * sx, h: word.box.h * sy },
      })),
    }));
    return { width: size.width, height: size.height, lines };
  }

  close(): Promise<void> {
    this.closed = true;
    return Promise.resolve();
  }
}
