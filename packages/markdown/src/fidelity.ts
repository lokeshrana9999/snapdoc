import { Extension } from '@tiptap/core';

/**
 * Extra, non-rendered attributes that carry source-form facts through the editor
 * (list spread, bullet marker, table alignment...). They never appear in the DOM; they
 * exist so `markdown -> PM -> markdown` can reproduce the source.
 *
 * `types` are node or mark names; `defaults` maps attribute name to its default value.
 */
export function fidelityAttributes(name: string, types: string[], defaults: Record<string, unknown>) {
  return Extension.create({
    name: `fidelity-${name}`,
    addGlobalAttributes() {
      return [
        {
          types,
          attributes: Object.fromEntries(
            Object.entries(defaults).map(([key, value]) => [
              key,
              { default: value, rendered: false, keepOnSplit: false, parseHTML: () => null },
            ]),
          ),
        },
      ];
    },
  });
}
