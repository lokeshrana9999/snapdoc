// @vitest-environment node
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import type { SceneElement } from '@snapdoc/flow';
import { SceneSvg } from './SceneSvg';
import { IDLE, visualGesture } from './canvas';
import { selectAiAvailable } from './useAiAvailable';

const tree = (children: SceneElement['children'], attrs: SceneElement['attrs'] = {}): SceneElement =>
  ({ tag: 'svg', attrs: { viewBox: '0 0 10 10', ...attrs }, children }) as SceneElement;

describe('SceneSvg', () => {
  it('draws allowlisted tags, spells attributes for React and keeps text as escaped text', () => {
    const node = tree([
      { tag: 'g', attrs: { 'data-node': 'a', 'stroke-width': '2' }, children: [{ tag: 'text', attrs: {}, children: [{ tag: '#text', value: 'A <b> & B' }] }] },
    ] as SceneElement['children']);
    const html = renderToStaticMarkup(createElement(SceneSvg, { node, extra: { 'data-flow-canvas': '' } }));
    expect(html).toContain('<svg');
    expect(html).toContain('data-flow-canvas=""');
    expect(html).toContain('data-node="a"');
    expect(html).toContain('stroke-width="2"');
    expect(html).toContain('A &lt;b&gt; &amp; B');
    expect(html).not.toContain('<b>');
  });

  it('extra applies to the root svg only', () => {
    const node = tree([{ tag: 'svg', attrs: {}, children: [] }] as SceneElement['children']);
    const html = renderToStaticMarkup(createElement(SceneSvg, { node, extra: { 'data-flow-canvas': '' } }));
    expect(html.match(/data-flow-canvas/g)).toHaveLength(1);
  });

  it('refuses a tag or attribute outside the allowlist, nested or not', () => {
    const bad = tree([{ tag: 'script', attrs: {}, children: [] }] as unknown as SceneElement['children']);
    expect(() => renderToStaticMarkup(createElement(SceneSvg, { node: bad }))).toThrow(/scene tag not allowed/);
    const attr = tree([{ tag: 'g', attrs: { onclick: 'x()' }, children: [] }] as unknown as SceneElement['children']);
    expect(() => renderToStaticMarkup(createElement(SceneSvg, { node: attr }))).toThrow(/scene attribute not allowed/);
    expect(() => renderToStaticMarkup(createElement(SceneSvg, { node: tree([], { onload: 'x()' } as never) }))).toThrow(/attribute not allowed/);
  });
});

describe('visualGesture', () => {
  it('shows a press below the drag threshold as idle (the same object, so React skips it)', () => {
    expect(visualGesture({ kind: 'pressing', id: 'a', origin: { x: 0, y: 0 } })).toBe(IDLE);
  });

  it('shows every other gesture as it is', () => {
    for (const g of [
      IDLE,
      { kind: 'dragging', id: 'a', origin: { x: 0, y: 0 } },
      { kind: 'connecting', from: null },
      { kind: 'renaming', id: 'a' },
      { kind: 'edge-panel', key: 'a>b' },
      { kind: 'confirm-delete', id: 'a' },
    ] as const) {
      expect(visualGesture(g)).toBe(g);
    }
  });
});

describe('selectAiAvailable', () => {
  it('is true only for an available status, so a refresh that changes nothing renders nothing', () => {
    expect(selectAiAvailable({ status: null })).toBe(false);
    expect(selectAiAvailable({ status: { available: false } })).toBe(false);
    expect(selectAiAvailable({ status: { available: true } })).toBe(true);
  });
});
