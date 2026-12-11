/** Scratch probe: print how a markdown snippet is re-serialised. Usage: npx tsx spikes/s5-remark/probe.mts "<md>" */
import { parseMarkdown, stringifyMarkdown } from '../../packages/markdown/src/parse.ts';
import { markdownToPM, pmToMarkdown } from '../../packages/markdown/src/index.ts';

const md = (process.argv[2] ?? '').replace(/\\n/g, '\n');
console.log(JSON.stringify(stringifyMarkdown(parseMarkdown(md))));
console.log(JSON.stringify(pmToMarkdown(markdownToPM(md))));
