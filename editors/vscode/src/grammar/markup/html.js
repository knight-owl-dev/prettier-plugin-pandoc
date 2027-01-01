// Blocks that start with HTML. VS Code's rules give them no scope: these match one
// first, as VS Code does, and name it. They end where VS Code's do.

import { HTML_VERBATIM, inMarkdown } from './where.js';

/** @typedef {import('../types.js').Grammar} Grammar */

const IN_HTML = 'meta.html.pandoc';

// Where a tag whose text is no Markdown starts, and where its closing one ended.
const VERBATIM = String.raw`<(?:script|style|pre|textarea)(?:\s|$|>)`;
const VERBATIM_END = String.raw`(?i)(?<=</(?:script|style|pre|textarea)>)`;

/**
 * The block, up to an empty line, with the code blocks VS Code takes for text there.
 * And what VS Code reads past an empty line, up to the closing tag: a `<pre>` or the
 * like that starts a block and goes on past its line.
 *
 * @type {Grammar}
 */
export const HTML = {
  scopeName: 'html.pandoc.injection',
  injectionSelector: inMarkdown({
    except: `meta.paragraph | markup.heading | markup.table | ${IN_HTML}`,
  }),
  patterns: [
    {
      name: HTML_VERBATIM,
      begin: String.raw`(?i)(?:^|\G)(?=[ ]{0,3}<(?:script|style|pre)(?:\s|$|>)(?!.*?</(?:script|style|pre)>))`,
      end: VERBATIM_END,
      patterns: [{ include: 'text.html.markdown#html' }],
    },
    {
      name: IN_HTML,
      begin: String.raw`(?i)(?:^|\G)[ ]{0,3}(?=</?[a-z]+[^\s/&gt;]*(?:\s|$|/?>))`,
      while: String.raw`^(?!\s*$)`,
      patterns: [
        {
          name: HTML_VERBATIM,
          begin: `(?i)(?=${VERBATIM})`,
          end: VERBATIM_END,
          patterns: [{ include: 'text.html.derivative' }],
        },
        { include: 'text.html.markdown#fenced_code_block' },
        { include: 'text.html.derivative' },
      ],
    },
  ],
};

/**
 * Code in the block: matched, and left plain, so nothing in it is taken for markup.
 * It starts at the first backtick of a run and takes them all, or a long run is slow.
 *
 * @type {Grammar}
 */
export const HTML_CODE = {
  scopeName: 'code.html.pandoc.injection',
  injectionSelector: inMarkdown({ scope: IN_HTML }),
  patterns: [{ match: String.raw`(?<!\x60)(\x60++).*?(?<!\x60)\1(?!\x60)` }],
};
