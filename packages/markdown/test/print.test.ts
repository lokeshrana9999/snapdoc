import { describe, expect, it } from 'vitest';
import { referencedPrintImages, toPrintHtml } from '../src/print';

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
