// Raw TeX outside a code block, and inline code with a format: what Pandoc passes
// on as written. VS Code's grammars for TeX and HTML color it.

import { FORMATS, LATEX } from '../languages.js';
import { between, pattern } from '../pattern.js';
import { rawAttribute } from './attributes.js';
import { ESCAPE } from './escapes.js';
import { inMarkdown } from './where.js';

/** @typedef {import('../types.js').Grammar} Grammar */
/** @typedef {import('../types.js').Rule} Rule */

const [, TEX] = LATEX;

// A line that ends an environment never closed, so that it can't color the rest of
// the file: a heading's, a div's or a code block's. In one that is closed, TeX seldom
// has any.
const STOP = String.raw`#{1,6}[ \t]|:{3}|\x60{3}|~{3}`;

const BEGIN = String.raw`\\begin[ ]?\{([^{}\s]+)\}`;
const END = String.raw`\\end[ ]?\{\1\}`;

/**
 * A TeX environment over lines, up to the one with its `\end`, where `COMMAND` colors
 * that. Only a `while` ends what the TeX grammar has open.
 *
 * @type {Grammar}
 */
export const RAW_BLOCKS = {
  scopeName: 'raw.block.pandoc.injection',
  injectionSelector: inMarkdown({ except: ['meta.paragraph', 'markup.table'] }),
  patterns: [
    {
      begin: String.raw`(?:^|\G)[ ]{0,3}(?=${BEGIN}(?!.*${END}))`,
      while: String.raw`(?:^|\G)(?!${STOP}|.*${END})`,
      contentName: 'meta.embedded.block.latex',
      patterns: [{ include: TEX }],
    },
  ],
};

/**
 * A TeX environment on one line.
 *
 * @type {Rule}
 */
const ENVIRONMENT = {
  name: 'meta.embedded.inline.latex',
  match: pattern`${BEGIN}.{0,300}?${END}`,
  captures: { 0: { patterns: [{ include: TEX }] } },
};

// The arguments of a TeX command, one maybe not closed on its line.
const OPTION = String.raw`\[[^\[\]]*+\]`;
const ARGUMENT = pattern`\{${between('{', '}')}(?:\}|$)`;
const DEFINES = '(?:re)?new|provide|declare';

/**
 * A TeX command and its arguments. An optional one comes before those in braces, but
 * in a definition, `\newcommand{\x}[1]{#1}`: after any other command's braces Pandoc
 * reads a span, `\index{a}[a]{.term}`. An `\end` is one too, and the TeX grammar has a
 * rule for one with no `\begin`.
 *
 * @type {Rule}
 */
const COMMAND = {
  name: 'meta.embedded.inline.latex',
  match: pattern`
    \\(?<!${ESCAPE}\\)(?:
      (?i:${DEFINES})[A-Za-z]{0,40}\*?(?:(?:${OPTION})*+${ARGUMENT})++
      |[A-Za-z]++(?:\*?(?:${OPTION})*+(?:${ARGUMENT})++)?
    )
  `,
  captures: {
    0: { patterns: [{ include: `${TEX}#unbalanced-env` }, { include: TEX }] },
  },
};

/**
 * Code with a format, as VS Code matches code: `` `\clearpage`{=latex} ``.
 *
 * @type {Rule[]}
 */
const CODE = FORMATS.map(([format, grammar, language]) => ({
  name: 'markup.inline.raw.string.markdown',
  match: pattern`
    (\x60++)
    ((?:[^\x60]|(?!(?<!\x60)\1(?!\x60))\x60)*+)
    (\1)
    (?=${rawAttribute(format)})
  `,
  captures: {
    1: { name: 'punctuation.definition.raw.markdown' },
    2: {
      name: `meta.embedded.inline.${language}`,
      patterns: [{ include: grammar }],
    },
    3: { name: 'punctuation.definition.raw.markdown' },
  },
}));

/** Raw TeX and raw code in a block of text. */
export const RAW_INLINE = [ENVIRONMENT, COMMAND, ...CODE];
