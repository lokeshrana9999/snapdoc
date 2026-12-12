export type DomainErrorCode =
  | 'not_found'
  | 'invalid_body'
  | 'invalid_edit_layer'
  | 'source_mismatch'
  | 'unexportable_edit'
  | 'crop_out_of_bounds'
  | 'payload_too_large'
  | 'image_too_large'
  | 'unsupported_media_type'
  | 'media_type_mismatch'
  | 'invalid_image'
  | 'queue_full'
  | 'not_ready'
  | 'gone'
  | 'busy'
  | 'ai_unavailable'
  | 'ocr_unavailable'
  | 'ocr_failed'
  | 'forbidden';

export class DomainError extends Error {
  constructor(readonly code: DomainErrorCode, message: string) {
    super(message);
  }
}
