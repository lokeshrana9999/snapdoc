// Public surface of @snapdoc/markdown. Unit U2 fills in the codec and blocks.
// Target API (keep these names):
//   markdownToPM(md: string): PMDoc
//   pmToMarkdown(doc: PMDoc): string
//   parseMarkdown(md: string): Root            (mdast)
//   stringifyMarkdown(root: Root): string
//   blocks, marks                              (the registries)
//   extensions: AnyExtension[]                 (every Tiptap extension the editor needs)
export * from './define';
