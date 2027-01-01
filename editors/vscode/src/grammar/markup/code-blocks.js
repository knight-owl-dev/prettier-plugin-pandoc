// Code blocks with attributes right after the fence. VS Code's own rules take the
// whole line for a language's name, and nothing can be added inside it, so these
// match the block instead. VS Code's keep a block that names its language first:
// ```` ```lua {.numberLines} ````.

import { pattern } from '../pattern.js';
import {
  attributes,
  BRACE,
  CLOSED,
  OPEN,
  RAW,
  RAW_ATTRIBUTE,
} from './attributes.js';
import { inMarkdown } from './where.js';

/** @typedef {import('../types.js').Grammar} Grammar */
/** @typedef {import('../types.js').Rule} Rule */

// The languages VS Code colors by a class, `{.python .numberLines}`: the classes,
// the grammar, and the name VS Code has for the language. VS Code goes by how
// a class starts, `.python3` too, and so takes JSON for JavaScript and Ruby for R:
// those have their own here. The first to match is the one.
/** @type {[string, string, string][]} */
const LANGUAGES = [
  [String.raw`bash[\w\-]*`, 'source.shell', 'shellscript'],
  ['jsonc', 'source.json.comments', 'jsonc'],
  [String.raw`json[\w\-]*`, 'source.json', 'json'],
  [String.raw`js[\w\-]*`, 'source.js', 'javascript'],
  [String.raw`julia[\w\-]*`, 'source.julia', 'julia'],
  [String.raw`python[\w\-]*`, 'source.python', 'python'],
  ['r', 'source.r', 'r'],
  ['ruby', 'source.ruby', 'ruby'],
  [String.raw`rust[\w\-]*`, 'source.rust', 'rust'],
];

/**
 * A code block whose attributes start with what `first` matches.
 *
 * @param {string} first
 * @param {Rule[]} [code] The code's own colors.
 * @returns {Rule}
 */
const codeBlock = (first, code = []) => ({
  name: 'markup.fenced_code.block.markdown',
  begin: pattern`
    (?:^|\G)[ ]{0,3}(([\x60~])\2{2,})[ \t]*
    (?=${first})
    ((?=${BRACE})(?:${CLOSED}|${OPEN})|${RAW})\s*$
  `,
  beginCaptures: {
    1: { name: 'punctuation.definition.markdown' },
    3: { patterns: [RAW_ATTRIBUTE, attributes(String.raw`\{`)] },
  },
  end: String.raw`(?:^|\G)[ ]{0,3}(\1\2*)\s*$`,
  endCaptures: { 1: { name: 'punctuation.definition.markdown' } },
  patterns: code,
});

/**
 * Code in a language, up to a fence: an open string or comment in it ends there.
 *
 * @param {string} grammar
 * @param {string} language
 * @returns {Rule}
 */
const codeIn = (grammar, language) => ({
  begin: String.raw`(?:^|\G)(.*)`,
  while: String.raw`(?:^|\G)(?!\s*[\x60~]{3,}\s*$)`,
  contentName: `meta.embedded.block.${language}`,
  patterns: [{ include: grammar }],
});

/** @type {Grammar} */
export const CODE_BLOCKS = {
  scopeName: 'code.pandoc.injection',
  // A fence VS Code has in a paragraph is indented too far to be one.
  injectionSelector: inMarkdown({ except: 'meta.paragraph' }),
  patterns: [
    ...LANGUAGES.map(([classes, grammar, language]) =>
      codeBlock(String.raw`\{\s*[.](?i:${classes})[\s}#]`, [
        codeIn(grammar, language),
      ]),
    ),
    codeBlock(String.raw`\{`),
  ],
};
