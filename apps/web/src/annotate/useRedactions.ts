/**
 * "Suggest redactions": asks the server to OCR the ORIGINAL image and pattern-match it, then puts
 * the boxes in the editor store as suggestions. Nothing is drawn into the layer until the user
 * accepts (store.acceptSuggestions). A response for other pixels than the layer's source is
 * dropped (the image changed while OCR ran).
 */
import { useCallback, useEffect, useRef } from 'react';
import type { DocId, ImageName, RedactionKind } from '@snapdoc/contracts';
import { ApiError, suggestRedactions } from '../api';
import type { EditorStore } from './store';

export const KIND_LABEL: Record<RedactionKind, string> = {
  email: 'Email address',
  iban: 'IBAN',
  card: 'Card number',
  tax_id: 'Tax ID',
  secret: 'Key or secret',
  phone: 'Phone number',
};

export function redactionErrorMessage(error: unknown): string {
  if (error instanceof ApiError) {
    if (error.code === 'ocr_unavailable') return 'Text recognition is turned off on this server.';
    if (error.code === 'busy') return 'Text recognition is busy. Try again in a moment.';
    if (error.code === 'not_found') return 'This image is no longer on the server.';
  }
  return 'Could not scan the image for sensitive text.';
}

export function useRedactions(store: EditorStore, docId: DocId, name: ImageName): () => Promise<void> {
  const abort = useRef<AbortController | null>(null);
  useEffect(() => () => abort.current?.abort(), []);

  return useCallback(async () => {
    if (store.getState().redaction.status === 'scanning') return;
    abort.current?.abort();
    const controller = new AbortController();
    abort.current = controller;
    store.getState().setRedaction({ status: 'scanning' });
    try {
      const res = await suggestRedactions(docId, name, controller.signal);
      if (controller.signal.aborted) return;
      const source = store.getState().history.present.source;
      if (res.sha256 !== source.sha256) {
        store.getState().setRedaction({ status: 'error', message: 'The image changed while it was scanned. Try again.' });
        return;
      }
      store.getState().setRedaction({ status: 'ready', suggestions: res.suggestions, found: res.suggestions.length });
    } catch (error) {
      if (controller.signal.aborted) return;
      store.getState().setRedaction({ status: 'error', message: redactionErrorMessage(error) });
    }
  }, [store, docId, name]);
}
