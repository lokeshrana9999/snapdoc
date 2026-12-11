# S5: can remark-stringify reproduce the samples byte for byte?

Decision: **yes, byte-identical.** The plan's fallback (fixed point after one normalisation) is not needed for the three samples. It is still the guarantee for constructs the codec cannot spell the way they were written (list below).

Run it: `npx tsx spikes/s5-remark/s5.mts` (add `-v` for line diffs). It parses and stringifies the three samples in three stages and compares the raw text.

| Stage | Config | 01 | 02 | 03 |
| --- | --- | --- | --- | --- |
| A | library defaults | 13 lines differ | 17 | 11 |
| B | tuned options + remark-gfm table options | 1 | 1 | 1 |
| C | shipped config (`packages/markdown/src/parse.ts`) | identical | identical | identical |

The end-to-end check is stronger than the spike: `npm run test:roundtrip` takes the same bytes through `markdownToPM` and `pmToMarkdown` (mdast to ProseMirror JSON and back), also through the shape a real `editor.getJSON()` gives, and they still match.

## What differs by default (stage A)

- `*` bullets (library default) where the samples use `-`.
- `***` for a rule where the samples use `---`.
- Tables padded to column width with long dash delimiter rows.

## Options used (stage B)

```ts
{ bullet: '-', emphasis: '*', strong: '*', fence: '`', fences: true,
  rule: '-', ruleRepetition: 3, ruleSpaces: false,
  listItemIndent: 'one', incrementListMarker: true, setext: false,
  resourceLink: true }   // [https://x](https://x) stays explicit instead of becoming <https://x>
```

Table padding is a `remark-gfm` option, not a `remark-stringify` one: `remarkGfm({ tablePipeAlign: false, tableCellPadding: true })`. That removes the column padding (rows now read `| a | b |`) but leaves one irreducible diff per table: the delimiter row is written `| - | - |` (markdown-table's minimum), the samples have `| --- | --- |`. There is no option for the dash count.

## Custom handlers (stage C)

All in `parse.ts`, passed as `handlers` to remark-stringify:

| Handler | Why |
| --- | --- |
| `table` | Own serializer: `| a | b |`, delimiter `| --- | :--- | ---: | :---: |`, no padding, an empty cell is a single space (`| a | |`). Removes the stage B diff. |
| `list` | Honours the source bullet (`-` `*` `+`) and ordered delimiter (`.` `)`), read from the source text at parse time. The library still switches marker when two lists touch. |
| `break` | Keeps the two-trailing-spaces form of a hard break (backslash is the default). |
| `link` | Keeps `<https://x>` and bare autolinks (`https://x`, `www.x.com`) as written, as long as the link text still equals the url. |
| `text` | remark-gfm escapes every `~` (`~3 h` becomes `\~3 h`). Tildes are escaped only when the text could really form strikethrough, or when one sits at the edge of the node next to another `~`. The stand-in characters used while escaping are free private-use code points, picked per call (`freeMask`), so a literal U+E000 in the text is safe. |

Source-form hints (`data.marker`, `data.form`, `data.spaces`) are added by `parseMarkdown` after parsing, from the source slice of each node, because mdast drops them.

## Not byte-identical (fixed point after the first serialisation)

These are normalised once; the output is stable (`md -> PM -> md -> PM` is a fixed point, tested in `test/normalise.test.ts`). They only matter for text that was written another way. The editor serializes only after an edit, so an untouched document is never rewritten (contract for U6: opening a document must not call `change()`).

- Setext headings (`Title` over `=====`) become ATX (`# Title`).
- `_em_` and `__strong__` become `*em*` and `**strong**`.
- `***` and `___` rules become `---`.
- Indented code and `~~~` fences become backtick fences. A `meta` after the language is kept.
- `1. 1. 1.` numbering becomes `1. 2. 3.`.
- `**[text](url)**` becomes `[**text**](url)` (PM keeps marks flat; links go outside).
- Character references (`&copy;`) become the character. A literal `&` before a letter is written `\&` (`AT\&T`), which the library does for safety.
- A task list with some items lacking a box (`- [x] a` then `- b`) gives the plain item an unchecked box.
- A heading, paragraph or list that touched the next block without a blank line gets one.
- Runs of blank lines collapse; CRLF becomes LF; a missing final newline is added.
- Adjacent link definitions (`[a]: x` then `[b]: y` on consecutive lines) get a blank line between them.
- Padded tables are written compact; short rows are padded with empty cells; a hard break or second paragraph inside a table cell is written `<br>`.
- Two `~` that could pair are written `\~`. A `~` at the edge of a text node that touches another `~` (the `~~` of a strikethrough around it, or a neighbouring one) is always written `\~`, so `~~\~a~~` and `~~go\~~~` read back as the same strikethrough, never as a code fence.
- A BOM at the start and CR / CRLF line endings are removed when parsing (`normalizeSource`), so a document is written back with LF only.
- Front matter (`---` or `+++` fence at the very start, closed by the same fence or `...`, first line holding `key:` / `key =`) is split off before parsing (remark-frontmatter is not installed) and carried as a first `rawMarkdown` block (`kind: 'frontmatter'`) with its exact text and the blank lines that followed it. A rule at the top of a document that does not look like keys is not front matter.
- A hard break at the start or end of a paragraph, heading, list item or cell is dropped (it would be written `hello\` and read back as a literal backslash); so is leading / trailing ASCII whitespace of a block (it would be written `&#x20;`). A non-breaking space is content and is kept.
- Blocks other than paragraphs in a table cell (lists, quotes, code lines) are written as their text lines joined with `<br>`.
- Library behaviour kept, as a known limit: when a user puts emphasis on punctuation and a letter follows or precedes it, `mdast-util-to-markdown` writes that letter as a numeric character reference so the emphasis still closes: `(` in italic followed by `x` is `*(*&#x78;`, `x` followed by `)` in italic is `&#x78;*)*&#x79;`, `("hi")` in bold followed by `word` is `**("hi")**&#x77;ord`. It reads back to the identical tree (tested in `test/review-fixes.test.ts`); a marked word or sentence, the normal case, is not affected.

Known limit: `list.spread` is one flag for the whole list, so a list with a blank line between only some of its items is read as loose and written with blank lines between all items. That is what CommonMark means by a loose list, so it is a different spelling of the same tree, and stable. (A blank line inside one item does not make the list loose; the item keeps its own `spread`.)

## Other findings

- `remark-parse` dominates time on large inputs: about 7 s for a 950 KiB document (sample 02 repeated 100 times); the codec itself (mdast to PM, PM to mdast) takes about 150 ms each way at that size, stringify 2.8 s. A 10 KB document is about 70 ms in total. Not a problem at the sizes here, but do not call `markdownToPM` per keystroke.
- Stress run: `npx tsx spikes/s5-remark/corpus.mts` pushes every `.md` file in the repo (plans, README, triage notes, spike results) through the codec; every file is schema-valid and a fixed point.
- `mdast-util-to-markdown` is imported directly in `parse.ts` (for `defaultHandlers`). It is a dependency of `remark-stringify`, hoisted today, but not declared in `packages/markdown/package.json`.
