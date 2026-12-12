// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { centreOf, labelFits, serialize, type FlowGraph } from '@snapdoc/flow';
import { applyDraft, summarise, MAX_ERROR_LINES, MSG_VERSION } from './sourceDraft';

const a = centreOf(0, 0);
const b = centreOf(1, 0);
const graph: FlowGraph = {
  v: 1,
  nodes: [
    { id: 'start', kind: 'start', label: 'Claim received', ...a },
    { id: 'review', kind: 'step', label: 'Review claim', ...b },
  ],
  edges: [{ from: 'start', to: 'review' }],
};
const original = serialize(graph);

describe('applyDraft', () => {
  it('accepts a valid edited diagram and returns the draft untouched', () => {
    const draft = original.replace('Review claim', 'Check claim');
    expect(applyDraft(draft, original)).toEqual({ kind: 'ready', source: draft });
  });

  it('treats identical text as unchanged, even for a source that is not valid', () => {
    expect(applyDraft(original, original)).toEqual({ kind: 'unchanged' });
    expect(applyDraft('{"v":9}', '{"v":9}')).toEqual({ kind: 'unchanged' });
  });

  it('rejects text that is not JSON', () => {
    const out = applyDraft('{ nope', original);
    expect(out.kind).toBe('invalid');
    if (out.kind === 'invalid') {
      expect(out.errors[0]).toMatch(/not valid JSON/);
      expect(out.message).toBe(out.errors.join('\n'));
    }
  });

  it('rejects schema errors with the contract messages', () => {
    const draft = JSON.stringify({ v: 1, nodes: [], edges: [] });
    const out = applyDraft(draft, original);
    expect(out.kind).toBe('invalid');
    if (out.kind === 'invalid') expect(out.errors.join(' ')).toMatch(/1-12 nodes/);
  });

  it('rejects a label that does not fit two lines', () => {
    const label = 'W'.repeat(32);
    expect(labelFits(label)).toBe(false);
    const draft = original.replace('Review claim', label);
    const out = applyDraft(draft, original);
    expect(out.kind).toBe('invalid');
    if (out.kind === 'invalid') expect(out.errors).toEqual(['node 2: label does not fit on two lines']);
  });

  it('says this Snapdoc writes version 1 only for a future version', () => {
    const out = applyDraft('{"v":2,"nodes":[],"edges":[]}', original);
    expect(out).toEqual({ kind: 'invalid', errors: [MSG_VERSION], message: MSG_VERSION });
    expect(MSG_VERSION).toBe('This Snapdoc writes version 1 only.');
  });

  it('caps the error list at five lines plus "and N more"', () => {
    const nodes = Array.from({ length: 9 }, (_, i) => ({ id: `n${i}`, kind: 'step', label: 'W'.repeat(32), ...centreOf(i % 4, Math.floor(i / 4)) }));
    const out = applyDraft(JSON.stringify({ v: 1, nodes, edges: [] }), original);
    expect(out.kind).toBe('invalid');
    if (out.kind === 'invalid') {
      expect(out.errors).toHaveLength(MAX_ERROR_LINES + 1);
      expect(out.errors.at(-1)).toBe('and 4 more');
      expect(out.message.split('\n')).toHaveLength(MAX_ERROR_LINES + 1);
    }
  });

  it('keeps the user\'s bytes exactly: CRLF, extra spaces, trailing newline', () => {
    const draft = `{  "v": 1,\r\n  "nodes": [ {"id":"a","kind":"step","label":"Only   step","x":${a.x},"y":${a.y}} ],\r\n  "edges": []  }\r\n`;
    const out = applyDraft(draft, original);
    expect(out).toEqual({ kind: 'ready', source: draft });
    if (out.kind === 'ready') expect(out.source).toBe(draft);
  });
});

describe('summarise', () => {
  it('counts nodes and edges when the draft parses', () => {
    expect(summarise(original)).toEqual({ ok: true, text: '2 nodes, 1 edge' });
  });

  it('shows the first error when it does not', () => {
    const out = summarise('{ nope');
    expect(out.ok).toBe(false);
    expect(out.text).toMatch(/not valid JSON/);
  });

  it('names the version limit for a future version', () => {
    expect(summarise('{"v":3,"nodes":[],"edges":[]}')).toEqual({ ok: false, text: MSG_VERSION });
  });
});
