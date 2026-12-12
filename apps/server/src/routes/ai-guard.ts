/**
 * Local-only guard for every /api/ai/* route. The AI endpoints spend the user's Claude allowance
 * and send text to a third party, so a web page the user happens to visit must not be able to
 * call them: the peer must be loopback, the Host must be a local name on this server's port
 * (defeats DNS rebinding), and a POST needs the custom header plus a same-origin Origin (a
 * cross-origin page cannot set the header without a CORS preflight, which is never answered).
 * No CORS headers are sent anywhere.
 */
import type { FastifyRequest } from 'fastify';
import { AI_HEADER } from '@snapdoc/contracts';
import { DomainError } from '../services/errors.js';

/** The Vite dev server proxies /api from this port with the browser's Host and Origin intact. */
export const VITE_DEV_PORT = 5173;

const HOST = /^(localhost|127\.0\.0\.1|\[::1\])(?::(\d{1,5}))?$/i;

export interface GuardInput {
  method: string;
  headers: Record<string, string | string[] | undefined>;
  remoteAddress: string | undefined;
  localPort: number | undefined;
}

export function isLoopback(address: string | undefined): boolean {
  if (!address) return false;
  const a = address.toLowerCase();
  return a === '::1' || /^127\.\d{1,3}\.\d{1,3}\.\d{1,3}$/.test(a) || /^::ffff:127\.\d{1,3}\.\d{1,3}\.\d{1,3}$/.test(a);
}

const single = (value: string | string[] | undefined): string | undefined =>
  Array.isArray(value) ? (value.length === 1 ? value[0] : undefined) : value;

/** Why the request is refused, or undefined when it may proceed. Pure, for tests. */
export function aiGuardFailure(input: GuardInput): string | undefined {
  if (!isLoopback(input.remoteAddress)) return 'AI endpoints only accept local connections';

  const host = single(input.headers.host);
  const parsed = host === undefined ? null : HOST.exec(host);
  if (!parsed) return 'Unexpected Host header';
  const port = parsed[2] === undefined ? 80 : Number(parsed[2]);
  if (port !== input.localPort && port !== VITE_DEV_PORT) return 'Unexpected Host header';

  return input.method === 'POST' ? crossOriginFailure(input.headers) : undefined;
}

/**
 * The cross-site half of the guard: the custom header (a cross-origin page cannot set it without
 * a CORS preflight, which is never answered) plus a same-origin Origin when one is sent.
 */
export function crossOriginFailure(headers: GuardInput['headers']): string | undefined {
  if (single(headers[AI_HEADER]) !== '1') return `Missing ${AI_HEADER} header`;
  if (headers.origin !== undefined) {
    const origin = single(headers.origin);
    const host = single(headers.host) ?? '';
    // 'null' (opaque origin), another site, https, or another port all fail this comparison.
    if (origin === undefined || origin.toLowerCase() !== `http://${host.toLowerCase()}`) {
      return 'Cross-origin request refused';
    }
  }
  return undefined;
}

/**
 * onRequest hook for POST routes that cost real compute but spend nothing and send nothing to a
 * third party (OCR): a page the user visits must not be able to queue work, nothing more.
 */
export async function sameOriginPost(req: FastifyRequest): Promise<void> {
  const failure = crossOriginFailure(req.headers);
  if (failure) throw new DomainError('forbidden', failure);
}

/** onRequest hook (runs before the body is read). Throws DomainError('forbidden') -> 403. */
export async function aiGuard(req: FastifyRequest): Promise<void> {
  const failure = aiGuardFailure({
    method: req.method,
    headers: req.headers,
    remoteAddress: req.socket.remoteAddress,
    localPort: req.socket.localPort,
  });
  if (failure) throw new DomainError('forbidden', failure);
}
