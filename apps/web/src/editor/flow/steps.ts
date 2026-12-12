/**
 * Step titles for the offline "From steps" map: the document's numbered root-level headings
 * ("Step 1: Configure ...", "2. Map ..."), in order, without their numbering. Pure over a
 * ProseMirror document, so it runs in Node tests.
 */
import { isNumberedHeading, stripStepPrefix } from '@snapdoc/flow';

/** The slice of a ProseMirror node this needs: its children, each with a type name and text. */
export interface StepDoc {
  forEach(f: (node: { type: { name: string }; textContent: string }, offset: number, index: number) => void): void;
}

/**
 * Titles of the direct children of `doc` that are headings with a numbered prefix. Headings
 * nested in lists, quotes or tables, unnumbered headings, body text, images and code are
 * ignored. Not capped: the chooser states the 12-step limit and `graphFromSteps` applies it.
 */
export function collectStepTitles(doc: StepDoc): string[] {
  const titles: string[] = [];
  doc.forEach((node) => {
    if (node.type.name !== 'heading') return;
    const text = node.textContent;
    if (isNumberedHeading(text)) titles.push(stripStepPrefix(text));
  });
  return titles;
}
