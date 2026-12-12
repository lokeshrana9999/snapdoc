/**
 * The document title the server stores, derived on the client so a saved edit can patch the
 * document list without asking the server for it again.
 *
 * KEEP IN STEP WITH `apps/server/src/title.ts` (`deriveTitle`): the server runs the same rule over
 * the same markdown on every write, so both sides must give the same answer. The server wins when
 * they ever differ: the next list fetch (page load, Retry) replaces whatever was patched here.
 */

/** Title of a document: its first H1 outside code fences, else the doc id. */
export function deriveTitle(markdown: string, fallback: string): string {
  let fence: string | null = null;
  for (const raw of markdown.split('\n')) {
    const line = raw.endsWith('\r') ? raw.slice(0, -1) : raw;
    const f = /^ {0,3}(`{3,}|~{3,})/.exec(line);
    if (f && f[1]) {
      const marker = f[1];
      if (fence === null) fence = marker;
      else if (marker[0] === fence[0] && marker.length >= fence.length) fence = null;
      continue;
    }
    if (fence !== null) continue;
    const h = /^ {0,3}#[ \t]+(.*?)(?:[ \t]+#+)?[ \t]*$/.exec(line);
    if (h && h[1]) return h[1];
  }
  return fallback;
}
