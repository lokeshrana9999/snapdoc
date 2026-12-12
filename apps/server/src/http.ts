/** Error type, error handler and path-parameter validation shared by the routes. */
import type { FastifyError, FastifyInstance } from 'fastify';
import { DocIdSchema, ImageNameSchema, type ApiError, type DocId, type ImageName } from '@snapdoc/contracts';
import { DomainError, type DomainErrorCode } from './services/errors.js';

export class HttpError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message: string,
  ) {
    super(message);
  }
}

export function parseDocId(raw: unknown): DocId {
  const r = DocIdSchema.safeParse(raw);
  if (!r.success) throw new HttpError(400, 'invalid_doc_id', 'Document id must match [a-z0-9][a-z0-9-]{0,63}');
  return r.data;
}

export function parseImageName(raw: unknown): ImageName {
  const r = ImageNameSchema.safeParse(raw);
  if (!r.success) throw new HttpError(400, 'invalid_image_name', 'Image name is not a valid file name');
  return r.data;
}

const FASTIFY_CODES: Record<string, { status: number; code: string }> = {
  FST_ERR_CTP_INVALID_MEDIA_TYPE: { status: 415, code: 'unsupported_media_type' },
  FST_ERR_CTP_BODY_TOO_LARGE: { status: 413, code: 'payload_too_large' },
  FST_ERR_CTP_INVALID_JSON_BODY: { status: 400, code: 'invalid_json' },
  FST_ERR_CTP_EMPTY_JSON_BODY: { status: 400, code: 'invalid_json' },
  FST_ERR_CTP_INVALID_CONTENT_LENGTH: { status: 400, code: 'invalid_content_length' },
  FST_ERR_CTP_EMPTY_BODY: { status: 400, code: 'empty_body' },
};

const DOMAIN_STATUS: Record<DomainErrorCode, number> = {
  not_found: 404,
  invalid_body: 400,
  invalid_edit_layer: 400,
  source_mismatch: 422,
  unexportable_edit: 422,
  crop_out_of_bounds: 422,
  payload_too_large: 413,
  image_too_large: 413,
  unsupported_media_type: 415,
  media_type_mismatch: 415,
  invalid_image: 415,
  queue_full: 429,
  not_ready: 409,
  gone: 410,
  busy: 429,
  ai_unavailable: 503,
  ocr_unavailable: 503,
  ocr_failed: 502,
  forbidden: 403,
};

export function installErrorHandling(app: FastifyInstance): void {
  app.setErrorHandler((err: FastifyError | HttpError | DomainError, req, reply) => {
    let status = 500;
    let code = 'internal';
    let message = 'Internal server error';
    if (err instanceof HttpError) {
      ({ status, code, message } = { status: err.status, code: err.code, message: err.message });
    } else if (err instanceof DomainError) {
      ({ status, code, message } = { status: DOMAIN_STATUS[err.code], code: err.code, message: err.message });
    } else {
      const mapped = err.code ? FASTIFY_CODES[err.code] : undefined;
      if (mapped) {
        status = mapped.status;
        code = mapped.code;
        message = err.message;
      } else if (err.statusCode && err.statusCode >= 400 && err.statusCode < 500) {
        status = err.statusCode;
        code = 'bad_request';
        message = err.message;
      } else {
        req.log.error(err);
      }
    }
    const body: ApiError = { error: code, message };
    return reply.status(status).send(body);
  });
}
