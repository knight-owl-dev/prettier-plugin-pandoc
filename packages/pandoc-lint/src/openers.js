// A fenced div's opening line that Pandoc reads as text or as another class,
// and the line that was meant: its class and attributes in one pair of braces.
// The parser says what each line reads as, the one meant included.

import { readMarkdown } from '@knight-owl-llc/pandoc-parser';
import { attributesOf, BRACES } from './attributes.js';

/** @typedef {import('@knight-owl-llc/pandoc-parser').Attr} Attr */
/** @typedef {import('@knight-owl-llc/pandoc-parser').Node} Node */

/**
 * How the text the line is in was read.
 *
 * @typedef {{tabStop?: number, extensions?: string[]}} ReadOptions
 */

/**
 * The opening line that was meant, and how it differs from the one written.
 *
 * @typedef {object} Repair
 * @property {string | null} line Null where the one written can be read as more
 *   than one, for the reason in `unclear`.
 * @property {'braces' | 'value' | null} unclear What has no certain end: the
 *   braces, which close in text below, or an unquoted value before a comma.
 * @property {boolean} indented Whether it leaves out an indent.
 * @property {boolean} byKey Whether it has a class or identifier its mark can't
 *   write, as `class=2col`.
 * @property {boolean} trailing Whether it leaves out text after the braces.
 * @property {boolean} closed Whether closing colons end that text.
 * @property {boolean} noBreak Whether a no-break space is all that was wrong.
 */

// An opening line: its colons, and what follows them, less any at its end.
const OPENER = /^\s*(:{3,})\s*(\S.*?)(?:\s+:+|(?<=\}):+|:{3,})?\s*$/s;

// A bare class that was meant as more: `.a`, `#a`, `a=b`, `{.2col}`, `a:::`,
// or one with a no-break space.
const MARKED = /\s|^[.#]|[{}=]|:::$/;

/**
 * What was meant by a line that opens no div, even after a blank line. Null
 * where it opens one, where a blank line makes it code, or where nothing says
 * it was meant to.
 *
 * @param {string} line
 * @param {string} after The text after the line, in its paragraph.
 * @param {ReadOptions} options
 * @returns {Repair | null}
 */
export function readAsText(line, after, options) {
  if (!OPENER.test(line)) return null;
  const opening = throughBraces(line, after);
  const read = blockOf(opening, options)?.t;
  if (read === 'Div' || read === 'CodeBlock') return null;
  return unindented(opening, options) ?? meantBy(line, opening, options);
}

/**
 * The class Pandoc read from an opening line where attributes were meant, and
 * the line meant: null where no div can be made of it. Null for any other line.
 *
 * @param {string} line
 * @param {string} after The text after the line.
 * @param {Attr} attr What Pandoc read from it.
 * @param {ReadOptions} options
 * @returns {{name: string, repair: Repair | null} | null}
 */
export function readAsClass(line, after, attr, options) {
  const [, [name = '']] = attr;
  if (!MARKED.test(name) || !isAlone(name, line)) return null;
  const [paragraph] = after.split(/\n\s*\n/, 1);
  const opening = throughBraces(line, paragraph);
  return { name, repair: meantBy(line, opening, options) };
}

/**
 * What was meant by an opening line, read through its braces, or alone where
 * the text they run over is no attributes.
 *
 * @param {string} line
 * @param {string} opening `line` through its braces.
 * @param {ReadOptions} options
 * @returns {Repair | null}
 */
function meantBy(line, opening, options) {
  const whole = repair(opening, options);
  if (whole !== null || opening === line) return whole;
  const alone = repair(line, options);
  return alone && { ...alone, line: null, unclear: 'braces', byKey: false };
}

/**
 * An opening line with its attributes in one pair of braces. Null where it
 * holds other text, or where the result opens no div.
 *
 * @param {string} opening
 * @param {ReadOptions} options
 * @returns {Repair | null}
 */
function repair(opening, options) {
  const [, colons, body] = OPENER.exec(opening) ?? [];
  if (body === undefined) return null;
  const attributes = attributesOf(body, (marked) => isMarked(marked, options));
  if (attributes === null) return null;
  const { written, byKey, trailing, unclear } = attributes;
  const braces = `{${oneLine(written.join(' '))}}`;
  if (!opensDiv(colons, braces, options)) return null;
  return {
    line: unclear ? null : `${colons} ${braces}`,
    unclear: unclear ? 'value' : null,
    indented: /^\s/.test(opening),
    byKey: byKey && !unclear,
    trailing,
    closed: trailing && /:{3,}\s*$/.test(opening),
    noBreak: isNoBreak(opening, options),
  };
}

/**
 * An opening line that is as it was meant but for its indent; null for any
 * other.
 *
 * @param {string} opening
 * @param {ReadOptions} options
 * @returns {Repair | null}
 */
function unindented(opening, options) {
  if (!/^\s/.test(opening)) return null;
  const line = oneLine(opening.trimStart());
  const read = blockOf(line, options);
  if (read?.t !== 'Div' || readAsClass(line, '', read.c[0], options) !== null) {
    return null;
  }
  return {
    line,
    unclear: null,
    indented: true,
    byKey: false,
    trailing: false,
    closed: false,
    noBreak: false,
  };
}

/**
 * `line`, through the line that closes its braces where that is a later one.
 *
 * @param {string} line
 * @param {string} after
 * @returns {string}
 */
function throughBraces(line, after) {
  const text = line + after;
  let open = line.indexOf('{');
  while (open !== -1) {
    BRACES.lastIndex = open;
    if (!BRACES.test(text)) return line;
    const close = BRACES.lastIndex;
    if (close > line.length) {
      return text.slice(0, close) + text.slice(close).split('\n', 1)[0];
    }
    open = line.indexOf('{', close);
  }
  return line;
}

/**
 * Whether `name` is all that follows the line's colons, but for closing ones.
 *
 * @param {string} name
 * @param {string} line
 * @returns {boolean}
 */
function isAlone(name, line) {
  const written = line.replace(/^\s*:+[ \t]*/, '');
  const rest = written.slice(name.length);
  return written.startsWith(name) && /^[ \t]*:*\s*$/.test(rest);
}

/**
 * Whether a line opens a div by its braces: ones Pandoc can't read are a class.
 *
 * @param {string} colons
 * @param {string} braces
 * @param {ReadOptions} options
 * @returns {boolean}
 */
function opensDiv(colons, braces, options) {
  const block = blockOf(`${colons} ${braces}`, options);
  return block?.t === 'Div' && block.c[0][1][0] !== braces;
}

/**
 * Whether an opening line would open a div with plain spaces for its no-break
 * ones.
 *
 * @param {string} opening
 * @param {ReadOptions} options
 * @returns {boolean}
 */
const isNoBreak = (opening, options) =>
  opening.includes('\u00a0') &&
  blockOf(opening.replaceAll('\u00a0', ' '), options)?.t === 'Div';

/**
 * `text` with its line breaks spaces.
 *
 * @param {string} text
 * @returns {string}
 */
const oneLine = (text) => text.replace(/\s*\n\s*/g, ' ');

/**
 * Whether braces take a class or identifier written by its mark, `.a` or `#a`.
 *
 * @param {string} marked
 * @param {ReadOptions} options
 * @returns {boolean}
 */
function isMarked(marked, options) {
  const block = blockOf(`::: {${marked}}`, options);
  if (block?.t !== 'Div') return false;
  const [id, classes] = block.c[0];
  return `#${id}` === marked || `.${classes[0]}` === marked;
}

/**
 * The block an opening line starts, read with nothing in the div.
 *
 * @param {string} line
 * @param {ReadOptions} options
 * @returns {Node | undefined}
 */
const blockOf = (line, options) =>
  readMarkdown(`${line.replace(/[ \t\r]+$/, '')}\n\n:::\n`, options).blocks[0];
