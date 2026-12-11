import type { Editor } from '@tiptap/core';

/** `example.com/x` becomes `https://example.com/x`; anything with a scheme, `#`, `/` or `mailto:` is left alone. */
export function normaliseHref(raw: string): string {
  const value = raw.trim();
  if (/^[a-z][a-z0-9+.-]*:/i.test(value) || /^[#/.]/.test(value)) return value;
  return /^[^\s/]+\.[a-z]{2,}(\/|$|\?|#)/i.test(value) ? `https://${value}` : value;
}

const OPENABLE = new Set(['http:', 'https:', 'mailto:', 'tel:']);

/** The absolute URL a Ctrl+click may open, or null (empty, in-page `#`, or a scheme like `javascript:`). */
export function safeOpenHref(href: string | null): string | null {
  const value = href?.trim();
  if (!value || value.startsWith('#')) return null;
  try {
    const url = new URL(value, window.location.href);
    return OPENABLE.has(url.protocol) ? url.href : null;
  } catch {
    return null;
  }
}

/** Mod-K / toolbar: ask for a URL and apply it to the selection (or the link under the caret). */
export function promptLink(editor: Editor): void {
  const previous = (editor.getAttributes('link').href as string | undefined) ?? '';
  const answer = window.prompt('Link URL (leave empty to remove the link)', previous);
  if (answer === null) return;
  const href = normaliseHref(answer);
  const chain = editor.chain().focus();
  if (!href) {
    chain.extendMarkRange('link').unsetLink().run();
  } else if (editor.state.selection.empty && !editor.isActive('link')) {
    chain.insertContent({ type: 'text', text: href, marks: [{ type: 'link', attrs: { href } }] }).run();
  } else {
    chain.extendMarkRange('link').setLink({ href }).run();
  }
}
