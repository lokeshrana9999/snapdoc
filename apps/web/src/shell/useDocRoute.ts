import { useEffect, useState } from 'react';
import { DocIdSchema, type DocId } from '@snapdoc/contracts';

/** `#/doc/<id>` -> id; anything else -> null. */
export function parseDocHash(hash: string): DocId | null {
  const m = /^#\/doc\/([^/?#]+)/.exec(hash);
  if (!m?.[1]) return null;
  try {
    const parsed = DocIdSchema.safeParse(decodeURIComponent(m[1]));
    return parsed.success ? parsed.data : null;
  } catch {
    return null; // malformed percent-encoding, e.g. `#/doc/%E0%A4%A`
  }
}

/** The document id in the URL hash, kept in sync with back/forward and link clicks. */
export function useDocRoute(): DocId | null {
  const [id, setId] = useState(() => parseDocHash(window.location.hash));
  useEffect(() => {
    const onChange = () => setId(parseDocHash(window.location.hash));
    window.addEventListener('hashchange', onChange);
    return () => window.removeEventListener('hashchange', onChange);
  }, []);
  return id;
}

export const navigateToDoc = (id: DocId, { replace = false } = {}): void => {
  const hash = `#/doc/${id}`;
  if (replace) window.location.replace(hash);
  else window.location.hash = hash;
};
