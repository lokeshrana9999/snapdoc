/**
 * Print mapping of `snapdoc-flow` fences: scene tree -> HAST -> escaped HTML. `scene` is mocked
 * with a hand-built tree so these tests do not depend on layout; the real geometry is checked
 * in the flow-pdf suite (apps/server/test/pdf/flow.pdf-suite.ts).
 */
import { toHtml } from 'hast-util-to-html';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { scene, type SceneElement } from '@snapdoc/flow';
import { referencedPrintImages, sceneToHast, toPrintHtml } from '../src/print';
import { PRINT_CSS } from '../src/print/css';

vi.mock('@snapdoc/flow', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@snapdoc/flow')>();
  return { ...actual, scene: vi.fn() };
});

const text = (value: string) => ({ tag: '#text', value }) as const;
const WICKED = '<script>alert(1)</script>';

const HAND: SceneElement = {
  tag: 'svg',
  attrs: {
    xmlns: 'http://www.w3.org/2000/svg',
    viewBox: '0 0 800 160',
    width: '100%',
    role: 'img',
    'aria-label': 'Process map',
    'font-family': 'Inter, sans-serif',
    'text-anchor': 'middle',
  },
  children: [
    { tag: 'title', attrs: {}, children: [text('Process map')] },
    { tag: 'desc', attrs: {}, children: [text(`${WICKED} leads to End.`)] },
    {
      tag: 'g',
      attrs: { 'data-part': 'nodes' },
      children: [
        {
          tag: 'g',
          attrs: { 'data-node': 'a', 'data-kind': 'step', transform: 'translate(100 80)' },
          children: [
            { tag: 'rect', attrs: { x: -76, y: -34, width: 152, height: 68, rx: 12, fill: '#FFFFFF', stroke: '#637373', 'stroke-width': 1.5, 'stroke-linejoin': 'round' }, children: [] },
            { tag: 'text', attrs: { y: -14, 'font-size': 9, 'font-weight': 700, 'letter-spacing': 1.2, fill: '#637373' }, children: [text('STEP')] },
            { tag: 'text', attrs: { y: 8, 'font-size': 14, 'font-weight': 600, 'dominant-baseline': 'central', fill: '#202F32' }, children: [text(WICKED)] },
          ],
        },
        { tag: 'path', attrs: { d: 'M176 80H224', fill: 'none', stroke: '#637373', 'stroke-linecap': 'round' }, children: [] },
      ],
    },
  ],
};

const SOURCE = '{"v":1,"nodes":[{"id":"a","kind":"step","label":"A","x":100,"y":80}],"edges":[]}';
const fence = (body: string, info = 'snapdoc-flow') => `\`\`\`${info}\n${body}\n\`\`\``;
const print = (markdown: string) => toPrintHtml(markdown, { title: 'Doc', imageUrl: (name) => '/assets/' + name });

beforeEach(() => {
  vi.mocked(scene).mockReset();
  vi.mocked(scene).mockReturnValue(HAND);
});

describe('sceneToHast', () => {
  it('writes SVG attribute names, not camelCase property names', () => {
    const html = toHtml(sceneToHast(HAND));
    for (const attr of [
      'xmlns="http://www.w3.org/2000/svg"', 'viewBox="0 0 800 160"', 'width="100%"', 'role="img"',
      'aria-label="Process map"', 'font-family="Inter, sans-serif"', 'text-anchor="middle"',
      'data-part="nodes"', 'data-node="a"', 'data-kind="step"', 'transform="translate(100 80)"',
      'stroke-width="1.5"', 'stroke-linejoin="round"', 'stroke-linecap="round"', 'font-size="14"',
      'font-weight="600"', 'letter-spacing="1.2"', 'dominant-baseline="central"', 'd="M176 80H224"',
    ]) expect(html).toContain(attr);
    expect(html).not.toMatch(/strokeWidth|textAnchor|fontFamily|fontSize|dataNode|ariaLabel|viewbox/);
    expect(html).toContain('<title>Process map</title><desc>');
  });

  it('escapes text content and never emits a raw node', () => {
    const tree = sceneToHast(HAND);
    const html = toHtml(tree);
    expect(html).toContain('&#x3C;script>alert(1)&#x3C;/script>');
    expect(html).not.toContain('<script');
    expect(JSON.stringify(tree)).not.toContain('"type":"raw"');
  });

  it.each(['script', 'foreignObject', 'a', 'style', 'image'])('refuses the tag %s', (tag) => {
    expect(() => sceneToHast({ tag, attrs: {}, children: [] } as unknown as SceneElement)).toThrow(/not allowed/);
  });

  it.each(['onload', 'onclick', 'href', 'xlink:href', 'style', 'class', 'id'])('refuses the attribute %s', (name) => {
    expect(() => sceneToHast({ tag: 'g', attrs: { [name]: 'x' }, children: [] } as unknown as SceneElement)).toThrow(/not allowed/);
  });
});

describe('print HTML for snapdoc-flow', () => {
  it('prints a valid diagram as a flow figure holding the paper-palette scene', async () => {
    const html = await print(`# Doc\n\n${fence(SOURCE)}\n\nAfter.`);
    expect(scene).toHaveBeenCalledTimes(1);
    const [graph, options] = vi.mocked(scene).mock.calls[0]!;
    expect(graph.nodes.map((n) => n.id)).toEqual(['a']);
    expect(options).toEqual({ palette: 'paper', title: 'Process map' });
    expect(html).toContain('<figure class="flow"><svg ');
    expect(html).toContain('viewBox="0 0 800 160"');
    expect(html).toContain('width="100%"');
    expect(html).toMatch(/<title>Process map<\/title>\s*<desc>/);
    expect(html).not.toContain('<pre');
    expect(html).toContain('<p>After.</p>');
  });

  it('shows a label that looks like HTML as literal text', async () => {
    const html = await print(fence(SOURCE));
    expect(html).toContain('&#x3C;script>alert(1)&#x3C;/script>');
    expect(html).not.toContain('<script');
    expect(html).not.toContain('<b>');
  });

  it('has no animation, transition, reveal, hover or focus rules in the page', async () => {
    const html = await print(fence(SOURCE));
    expect(html).not.toMatch(/animation|transition|data-reveal|:hover|:focus|tabindex|<foreignObject|innerHTML|onload=/i);
    expect(PRINT_CSS).toContain('figure.flow');
    expect(PRINT_CSS).toMatch(/figure\.flow \{[^}]*break-inside: avoid/);
    expect(PRINT_CSS).toMatch(/figure\.flow svg \{[^}]*width: 100%/);
    expect(PRINT_CSS).toMatch(/figure\.flow text \{[^}]*font-kerning: none/);
  });

  it('is not an image figure: no image reference, no caption grouping', async () => {
    const markdown = `![A](./images/a.png)\n\n*Caption*\n\n${fence(SOURCE)}\n\n*Not a caption*`;
    expect(referencedPrintImages(markdown)).toEqual(['a.png']);
    expect(referencedPrintImages(fence(SOURCE))).toEqual([]);
    const html = await print(markdown);
    expect(html).toContain('<figure><img src="/assets/a.png" alt="A"><figcaption><em>Caption</em></figcaption></figure>');
    expect(html).toContain('</figure>\n<p><em>Not a caption</em></p>');
    expect(html.match(/<figcaption>/g)).toHaveLength(1);
  });

  describe('falls back to escaped code', () => {
    const expectCode = (html: string) => {
      expect(html).toContain('<pre class="short-code"><code class="language-snapdoc-flow">');
      expect(html).not.toContain('<figure class="flow"');
      expect(html).not.toContain('<svg');
      expect(html).not.toContain('shiki');
    };

    it('for text that is not JSON', async () => {
      const html = await print(fence('not json <i>'));
      expectCode(html);
      expect(html).toContain('not json &#x3C;i>');
      expect(scene).not.toHaveBeenCalled();
    });

    it('for a future version, keeping every field and escaping its label', async () => {
      const future = '{"v":2,"nodes":[{"id":"a","kind":"step","label":"<b>Future</b>","x":100,"y":80}],"edges":[],"extra":true}';
      const html = await print(fence(future));
      expectCode(html);
      expect(html).toContain('&#x3C;b>Future&#x3C;/b>');
      expect(html).toContain('"extra":true');
      expect(html).not.toContain('<b>');
      expect(scene).not.toHaveBeenCalled();
    });

    it('for a version 1 object that breaks the contract', async () => {
      expectCode(await print(fence('{"v":1,"nodes":[],"edges":[]}')));
      expectCode(await print(fence(SOURCE.replace('"edges":[]', '"edges":[],"note":"x"'))));
      expect(scene).not.toHaveBeenCalled();
    });

    it('for a fence with metadata, even when the body is valid', async () => {
      expectCode(await print(fence(SOURCE, 'snapdoc-flow draft')));
      expect(scene).not.toHaveBeenCalled();
    });

    it('when the scene cannot be built', async () => {
      vi.mocked(scene).mockImplementation(() => { throw new Error('place: boom'); });
      const html = await print(fence(SOURCE));
      expectCode(html);
      expect(html).toContain('{"v":1,"nodes"');
    });

    it('when the scene holds something outside the allowlist', async () => {
      vi.mocked(scene).mockReturnValue({ tag: 'svg', attrs: { onload: 'x' }, children: [] } as unknown as SceneElement);
      expectCode(await print(fence(SOURCE)));
    });
  });

  it('still highlights ordinary code with Shiki', async () => {
    const html = await print('```js\nconst x = 1;\n```\n\n```\nplain\n```');
    expect(html).toMatch(/<pre class="shiki github-light short-code"/);
    expect(html).toContain('<pre class="short-code"><code>plain\n</code></pre>');
    expect(scene).not.toHaveBeenCalled();
  });
});
