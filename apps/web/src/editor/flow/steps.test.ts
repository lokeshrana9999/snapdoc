// @vitest-environment node
/** Step titles for "From steps": numbered root headings only, in order, prefixes stripped. */
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { graphFromSteps, MAX_STEPS } from '@snapdoc/flow';
import { docOf, schema } from '../ai/testing';
import { collectStepTitles } from './steps';

const titlesOf = (md: string) => collectStepTitles(docOf(md));

describe('collectStepTitles', () => {
  it('reads the first sample: three titles, prefixes stripped, in order', () => {
    const md = readFileSync(new URL('../../../../../assignment/samples/01-sso-onboarding-guide/document.md', import.meta.url), 'utf8');
    expect(titlesOf(md)).toEqual([
      'Configure Identity Provider Metadata',
      'Map SAML Attributes & Group Precedence',
      'Verify Role Permissions & Enforce SSO',
    ]);
  });

  it('keeps document order, whatever the heading level or numbering style', () => {
    expect(titlesOf('# 1. First\n\n### Step 2 - Second\n\n## 3) Third\n\n## Step 4: Fourth\n')).toEqual(['First', 'Second', 'Third', 'Fourth']);
  });

  it('ignores unnumbered headings', () => {
    expect(titlesOf('# Guide\n\n## Prerequisites\n\n## Step 1: Do it\n\n### Checklist\n\n## 2024 plans\n')).toEqual(['Do it']);
  });

  it('ignores a number with nothing after it', () => {
    expect(titlesOf('## 1.\n\n## Step 2: Real\n')).toEqual(['Real']);
  });

  it('ignores headings that are not direct children of the document', () => {
    const md = ['## Step 1: Root', '', '> ## Step 2: Quoted', '', '- ## Step 3: Listed', '', '## Step 4: Root again', ''].join('\n');
    expect(titlesOf(md)).toEqual(['Root', 'Root again']);
  });

  it('ignores body text, code and images that merely look like steps', () => {
    const md = ['Step 1: just a sentence', '', '```', '## Step 2: in code', '```', '', '![Step 3: alt](./images/0123456789abcdef.png)', '', '1. Step 4: a list item', '', '## Step 5: Real', ''].join('\n');
    expect(titlesOf(md)).toEqual(['Real']);
  });

  it('returns nothing for a document with no numbered headings', () => {
    expect(titlesOf('# Title\n\nSome text.\n')).toEqual([]);
  });

  it('is not capped: more than twelve come back, and the map takes the first twelve', () => {
    const md = Array.from({ length: 15 }, (_, i) => `## Step ${i + 1}: Task ${i + 1}`).join('\n\n');
    const titles = titlesOf(md);
    expect(titles).toHaveLength(15);
    expect(titles[14]).toBe('Task 15');
    expect(graphFromSteps(titles)!.nodes).toHaveLength(MAX_STEPS);
  });

  it('reads the text of a heading with marks and joins it into one line', () => {
    expect(titlesOf('## Step 1: Set **SSO** to `required`\n')).toEqual(['Set SSO to required']);
  });

  it('works on a plain ProseMirror node built from JSON', () => {
    const doc = schema.nodeFromJSON({
      type: 'doc',
      content: [
        { type: 'heading', attrs: { level: 2 }, content: [{ type: 'text', text: 'Step 1:  Spaced   out' }] },
        { type: 'paragraph', content: [{ type: 'text', text: 'Step 2: body' }] },
      ],
    });
    expect(collectStepTitles(doc)).toEqual(['Spaced out']);
  });
});
