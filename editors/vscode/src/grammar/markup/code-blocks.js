// Code blocks with attributes right after the fence. VS Code's own rules take the
// whole line for a language's name, and nothing can be added inside it, so these
// match the block instead. VS Code's keep a block that names its language first:
// ```` ```lua {.numberLines} ````.

import { CLASSES, FORMATS } from '../languages.js';
import { pattern } from '../pattern.js';
import {
  attributes,
  BRACE,
  CLOSED,
  OPEN,
  RAW_ATTRIBUTE,
  rawAttribute,
} from './attributes.js';
import { inMarkdown } from './where.js';

/** @typedef {import('../types.js').Grammar} Grammar */
/** @typedef {import('../types.js').Rule} Rule */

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
    ((?=${BRACE})(?:${CLOSED}|${OPEN})|${rawAttribute()})\s*$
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
  injectionSelector: inMarkdown({ except: ['meta.paragraph'] }),
  patterns: [
    ...CLASSES.map(([classes, grammar, language]) =>
      codeBlock(String.raw`\{\s*[.](?i:${classes})[\s}#]`, [
        codeIn(grammar, language),
      ]),
    ),
    ...FORMATS.map(([format, grammar, language]) =>
      codeBlock(rawAttribute(format), [codeIn(grammar, language)]),
    ),
    codeBlock(String.raw`\{`),
  ],
};
