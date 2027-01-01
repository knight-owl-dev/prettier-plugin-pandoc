// What a backslash before a mark does: the mark is text, and closes nothing. For
// patterns that look behind.

import { pattern } from '../pattern.js';

/**
 * Up to the mark it escapes: in `\\]`, the second backslash is the escaped one, and
 * the bracket is none.
 */
export const ESCAPE = String.raw`(?:^|[^\\])(?:\\\\){0,9}\\`;

// Brackets that are text, as the first of the two is escaped: `\[a]`.
const TEXT_BRACKETS = pattern`
  (?:^|\])(?:[^\[\]]{0,500}[^\[\]\\])?(?:\\\\){0,9}\\\[[^\[\]]{0,500}\]
`;

/** After a `]` that closes a bracket: neither of the two is escaped. */
export const CLOSES_BRACKET = pattern`(?<!${ESCAPE}\])(?<!${TEXT_BRACKETS})`;

// What a link has after its brackets.
const PARENTHESES = String.raw`\([^()]{0,1000}\)`;

/** After a `)` that closes a link's address: it isn't escaped, nor are the brackets. */
export const CLOSES_LINK = pattern`
  (?<!${ESCAPE}\))
  (?<!${ESCAPE}\]${PARENTHESES})
  (?<!${TEXT_BRACKETS}${PARENTHESES})
`;

/**
 * After a backtick that closes code: not the first on its line, where it opens some,
 * and the opening one isn't escaped. A backslash in code escapes nothing, so the
 * closing one may have one before it.
 */
export const CLOSES_CODE = pattern`
  (?<!^[ \t]{0,40}\x60{1,20})
  (?<!^[^\x60]{0,500}\\\x60)
  (?<!${ESCAPE}\x60[^\x60]{0,500}\x60)
`;
