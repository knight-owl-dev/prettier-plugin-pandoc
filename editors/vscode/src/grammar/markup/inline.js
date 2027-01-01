// The attributes right after a span, a link, an image, code or an address. A grammar
// sees one line at a time, so what of them runs on past its line stays plain.

import { pattern } from '../pattern.js';
import { attributes, ON_LINE, RAW_ATTRIBUTE, START } from './attributes.js';
import { CLOSES_BRACKET, CLOSES_CODE, CLOSES_LINK } from './escapes.js';
import { MARK } from './notes.js';
import { inMarkdown } from './where.js';

/** @typedef {import('../types.js').Grammar} Grammar */

// A link's address, which may have parentheses in it two deep, and its title, which
// may start on the line before. What looks behind has bounds: Oniguruma takes none
// that may be over 65,535 long.
const NESTED = String.raw`\((?:[^()]{0,50}|\([^()]{0,50}\)){0,3}\)`;
const TITLE = String.raw`"(?:[^"\\]|\\.){0,500}"|'(?:[^'\\]|\\.){0,500}'`;
const ADDRESS = pattern`
  \]\(
  [^()"]{0,1000}(?:${NESTED}[^()"]{0,300}){0,9}
  (?:(?:${TITLE})\s?)?
`;
const TITLE_END = String.raw`^[^()]{0,200}["']`;

// What attributes come right after: a span's or a link's text but no footnote's
// mark, a link's address, code (`\x60` is its backtick), or an address in angle
// brackets.
const ELEMENT = pattern`
  (?<=[\])\x60>])
  (?:
    (?<=\x60)${CLOSES_CODE}
    |(?<=\])${CLOSES_BRACKET}(?<!\[${MARK}\])
    |(?<=${ADDRESS}\)|${TITLE_END}\))${CLOSES_LINK}
    |(?<=<\p{L}{2,20}:[^<>\s]{1,1000}>|<[^<>\s@]{1,100}@[^<>\s@]{1,200}>)
  )
`;

/**
 * What has its attributes right after it.
 *
 * @type {Grammar}
 */
export const INLINE = {
  scopeName: 'inline.pandoc.injection',
  injectionSelector: inMarkdown(),
  patterns: [
    attributes(pattern`${ELEMENT}${START}`, ON_LINE),
    {
      ...RAW_ATTRIBUTE,
      match: pattern`(?<=\x60)${CLOSES_CODE}${RAW_ATTRIBUTE.match}`,
    },
  ],
};
