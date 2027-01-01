// The parts of a tag's line, each read where the one before it ends:
// `name : type (flags) = default - text`, in the order its tag gives them.

import { alternativeOf, unquoted } from './alternatives.js';
import { pattern } from './pattern.js';

/** @typedef {import('./comments.js').Line} Line */

/**
 * A word and where it is in the source.
 *
 * @typedef {{text: string, start: number, end: number}} Word
 */

// A value in quotes, where `\"` is a quote and `\\` a backslash.
const QUOTED = /"(?:[^"\\]|\\.)*"/;

// A name stops at a space, or at the flags after it.
const WORD = /[^\s()]+/;
const NAME = pattern('y')`\s+(${WORD})`;
const PARENT = pattern('y')`\s+:\s+(${WORD})`;

// Names with commas between them: `div, span`.
const LISTED = /[^\s,()]+/;
const NAMES = pattern('y')`
  \s+(${LISTED}(?:\s*,\s*${LISTED})*)
`;

const FLAGS = /\s*\(([^()]*)\)/y;
const COLON = /\s+:(?=\s)/y;
const BAR = /\s*\|/y;

// One of a type's alternatives: a value, a name, or a name with its range. What
// starts the default or the text, `= ` or `- `, is none.
const ALTERNATIVE = pattern('y')`
  \s*(?![=\-]\s)
  (
    ${QUOTED}
    |[^\s|()"]+(?:\([^()]*\))?
  )
`;

const DEFAULT = pattern('y')`
  \s+=\s+
  (${QUOTED}|[^\s"]\S*)
`;

// The text may be on the lines under the tag, the dash the last thing here.
const TEXT = /\s+-(?:\s+(.*)|$)/y;
const REST = /\s*(\S.*)/y;

/** A tag's line, read from its start to its end. */
export class Head {
  /**
   * The line after a tag's name.
   *
   * @param {Line} line
   */
  constructor({ text, at }) {
    this.line = text.trimEnd();
    this.at = at;
    this.pos = 0;
  }

  /**
   * What `pattern` matches next, as its first group has it, the place moved past
   * it; null, and not moved, where it doesn't match.
   *
   * @param {RegExp} pattern
   * @returns {Word | null}
   */
  take(pattern) {
    pattern.lastIndex = this.pos;
    const match = pattern.exec(this.line);
    if (!match) return null;
    const [whole, text = ''] = match;
    const start = this.at + this.pos + whole.lastIndexOf(text);
    this.pos += whole.length;
    return { text, start, end: start + text.length };
  }

  /**
   * A name.
   *
   * @returns {Word | null}
   */
  name() {
    return this.take(NAME);
  }

  /**
   * `: parent`.
   *
   * @returns {Word | null}
   */
  parent() {
    return this.take(PARENT);
  }

  /**
   * `(a, b)`: each flag.
   *
   * @returns {Word[]}
   */
  flags() {
    return wordsOf(this.take(FLAGS));
  }

  /**
   * `a, b`: each name.
   *
   * @returns {Word[]}
   */
  names() {
    return wordsOf(this.take(NAMES));
  }

  /**
   * `: type`: each alternative, null for one that is no type; undefined where no
   * type is written.
   *
   * @returns {(import('../types.js').Alternative | null)[] | undefined}
   */
  type() {
    if (!this.take(COLON)) return undefined;
    const out = [this.alternative()];
    while (this.take(BAR)) out.push(this.alternative());
    return out;
  }

  /**
   * One alternative of a type; null where there is none.
   *
   * @returns {import('../types.js').Alternative | null}
   */
  alternative() {
    const word = this.take(ALTERNATIVE);
    return word && alternativeOf(word.text);
  }

  /**
   * `= default`: what it says, out of its quotes.
   *
   * @returns {string | undefined}
   */
  default() {
    const word = this.take(DEFAULT)?.text;
    return word?.startsWith('"') ? unquoted(word) : word;
  }

  /**
   * `- text`, to the line's end.
   *
   * @returns {string | undefined}
   */
  text() {
    return this.take(TEXT)?.text;
  }

  /**
   * What is left of the line, where no part read it.
   *
   * @returns {Word | null}
   */
  rest() {
    return this.take(REST);
  }
}

/**
 * The words commas separate in `list`.
 *
 * @param {Word | null} list
 * @returns {Word[]}
 */
function wordsOf(list) {
  if (!list) return [];
  return [...list.text.matchAll(/[^\s,][^,]*/g)].map(({ 0: word, index }) => {
    const [text, start] = [word.trim(), list.start + index];
    return { text, start, end: start + text.length };
  });
}
