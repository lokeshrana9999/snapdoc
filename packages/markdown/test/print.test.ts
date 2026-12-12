import { describe, expect, it } from 'vitest';
import { cssString, printCss } from '../src/print/css';
import { footerText, referencedPrintImages, toPrintHtml } from '../src/print';

const print = (markdown: string) => toPrintHtml(markdown, { title: '<Review>', imageUrl: (name) => '/assets/' + name });

describe('print HTML', () => {
  it('keeps an italic-only caption inside the figure and leaves other paragraphs alone', async () => {
    const html = await print('![Tall][tall]\n\n*Caption with **detail***\n\n![Other](./images/b.png)\n\n*Italic* and plain\n\n[tall]: ./images/a.png');
    expect(html).toContain('<title>&#x3C;Review></title>');
    expect(html).toContain('<figure><img src="/assets/a.png" alt="Tall"><figcaption><em>Caption with <strong>detail</strong></em></figcaption></figure>');
    expect(html).toContain('<figure><img src="/assets/b.png" alt="Other"></figure>\n<p><em>Italic</em> and plain</p>');
  });

  it('keeps the start of a restarted ordered list and highlights code on the server', async () => {
    const html = await print('1. One\n\n```bash\necho hello\n```\n\n2. Two');
    expect(html).toContain('<ol start="2">');
    expect(html).toMatch(/<pre class="shiki github-light short-code"[^>]*><code><span class="line"><span style="color:[^"]+">echo<\/span>/);
  });

  it('renders task glyphs and semantic table headings', async () => {
    const html = await print('- [x] Yes\n- [ ] No\n\n| Heading |\n| --- |\n| Body |');
    expect(html).toContain('class="task-glyph checked" role="img" aria-label="Completed"');
    expect(html).toContain('class="task-glyph" role="img" aria-label="Incomplete"');
    expect(html).not.toContain('<input');
    expect(html).toMatch(/<thead>\s*<tr>\s*<th>Heading<\/th>/);
    expect(html).toMatch(/<tbody>\s*<tr>\s*<td>Body<\/td>/);
  });

  it('resolves each local image once and renders raw HTML and remote images without loading them', async () => {
    const markdown = '![A](./images/a.png) ![Again][a] ![Remote](https://example.com/remote.png)\n\n[a]: ./images/a.png\n\n<script>alert(1)</script>';
    expect(referencedPrintImages(markdown)).toEqual(['a.png']);
    const html = await print(markdown);
    expect(html).toContain('<span>Remote</span>');
    expect(html).toContain('&#x3C;script>alert(1)');
    expect(html).not.toContain('https://example.com/remote.png');
  });
});

describe('Paper: brand line, title block and footer', () => {
  const meta = {
    brand: 'snapdoc', title: 'SSO onboarding', owner: 'IT Operations', revision: 'r7 · 3f2a9c1', date: '12 Dec 2026',
  };
  const paper = (markdown: string, over: Partial<typeof meta> = {}) =>
    toPrintHtml(markdown, { title: 'T', imageUrl: () => undefined, meta: { ...meta, ...over } });

  it('prints the footer as one string with the page counters, identical for every page', async () => {
    const html = await paper('# SSO onboarding\n\nBody');
    expect(html).toContain('content: "snapdoc · SSO onboarding · r7 · 3f2a9c1 · 12 Dec 2026 — Page " counter(page) " of " counter(pages);');
    expect(footerText(meta)).toBe('snapdoc · SSO onboarding · r7 · 3f2a9c1 · 12 Dec 2026');
  });

  it('puts the brand line first and the title block under the document title, without making headings', async () => {
    const html = await paper('# SSO onboarding\n\nBody\n\n## Next');
    const body = html.slice(html.indexOf('<body>'));
    expect(body).toMatch(/^<body><p class="brand-line">snapdoc<\/p>\n?<h1>SSO onboarding<\/h1><div class="doc-meta">/);
    expect(body).toContain('<small>Owner</small>IT Operations');
    expect(body).toContain('<small>Version</small>r7 · 3f2a9c1');
    expect(body).toContain('<small>Updated</small>12 Dec 2026');
    expect((body.match(/<h[1-6]/g) ?? []).length).toBe(2);
  });

  it('carries the title itself, as a paragraph, when the document does not open with a title', async () => {
    const html = await paper('Some intro\n\n# Later title', { title: 'Later title' });
    const body = html.slice(html.indexOf('<body>'));
    expect(body).toMatch(/^<body><p class="brand-line">snapdoc<\/p><p class="doc-title">Later title<\/p><div class="doc-meta">/);
    expect(body.indexOf('doc-meta')).toBeLessThan(body.indexOf('Some intro'));
  });

  it('clips a long footer title with an ellipsis but never the title block', async () => {
    const title = 'A very long document title that keeps going well past the width of a footer line';
    const lead = footerText({ ...meta, title });
    expect(lead).toBe(`snapdoc · ${[...title].slice(0, 47).join('')}… · r7 · 3f2a9c1 · 12 Dec 2026`);
    const html = await paper(`# ${title}\n\nBody`, { title });
    expect(html).toContain(`<h1>${title}</h1>`);
  });

  it('keeps metadata from leaving its CSS string or the style element', async () => {
    const hostile = 'x" } </style><script>alert(1)</script> \\ end';
    const html = await paper('# Hi\n\nBody', { title: hostile, owner: hostile });
    expect(html.match(/<\/style>/g)).toHaveLength(1);
    expect(html).not.toContain('<script>alert(1)');
    expect(cssString(hostile)).toBe('"x\\" } \\3c /style\\3e \\3c script\\3e alert(1)\\3c /script\\3e  \\\\ end"');
  });

  it('prints only "Page X of Y" and no paper blocks without metadata', async () => {
    const html = await print('# Hi\n\nBody');
    expect(html).toContain('content: "Page " counter(page) " of " counter(pages);');
    expect(html).not.toContain('class="brand-line"');
    expect(html).not.toContain('class="doc-meta"');
  });

  it('keeps A4 with 16 mm side margins', () => {
    expect(printCss(meta)).toContain('size: A4; margin: 18mm 16mm 20mm 16mm;');
  });
});
