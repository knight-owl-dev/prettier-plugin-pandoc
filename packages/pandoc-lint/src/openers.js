// A fenced div's opening line that Pandoc reads as text or as another class,
// and the line that was meant: its class and attributes in one pair of braces.
// The parser says what each line reads as, the one meant included.

import {
  attributesEnd,
  PandocParseError,
  readMarkdown,
} from '@knight-owl-llc/pandoc-parser';
import { BRACES, QUOTED } from './attributes/braces.js';
import { attributesWithColons } from './attributes/colons.js';
import { attributesWithEquals } from './attributes/equals.js';
import {
  attributesWithQuotes,
  attributesWithStray,
} from './attributes/quotes.js';
import { pattern } from './pattern.js';

/** @typedef {import('./attributes/braces.js').Attributes} Attributes */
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
 * @property {Attributes['unclear'] | 'braces'} unclear What can be read more
 *   than one way: where the braces end, which close in text below; where an
 *   unquoted value does, before a comma; a word with a colon; or a value's
 *   quotes.
 * @property {boolean} indented Whether it leaves out an indent.
 * @property {boolean} byKey Whether it has a class or identifier its mark can't
 *   write, as `class=2col`.
 * @property {boolean} trailing Whether it leaves out text after the braces.
 * @property {boolean} closed Whether closing colons end that text.
 * @property {boolean} noBreak Whether a no-break space is all that was wrong.
 */

// A repair with no line to give, nor any difference to name.
/** @type {Repair} */
const AS_WRITTEN = {
  line: null,
  unclear: null,
  indented: false,
  byKey: false,
  trailing: false,
  closed: false,
  noBreak: false,
};

// An opening line: its colons, and what follows them, less any at its end.
const OPENER = /^\s*(:{3,})\s*(\S.*?)(?:\s+:+|(?<=\}):+|:{3,})?\s*$/s;

// How attributes may be written, each read where none before it opens a div, or
// leaves only quotes in doubt. A value with a slip in those may hold a colon.
const READINGS = [
  attributesWithEquals,
  attributesWithQuotes,
  attributesWithColons,
  attributesWithStray,
];
const QUOTE_READINGS = [attributesWithQuotes, attributesWithStray];

// A pair as Pandoc reads one, its value in quotes or with an opening one alone.
const WRITTEN = pattern('gu')`
  (?<=[\s{"'])(?<key>\p{L}[\p{L}\p{N}_.:-]*)=
  (?:(?!["']\s)${QUOTED}|(?<open>["'](?:\\.|[^ \t\r\n\}\\])*))
`;

// What ends a value for sure: the last brace, or another pair. And what in it may
// be another attribute.
const VALUE_ENDS = /^[\s,;]*(?:\}|\p{L}[\p{L}\p{N}_.:-]*=)/u;
const JOINED = /[,;](?:[.#]\p{N}*\p{L}|\p{L}[\p{L}\p{N}_.:-]*=)/u;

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
 * @param {string} below All the text after the line, past its paragraph too.
 * @param {ReadOptions} options
 * @returns {Repair | null}
 */
export function readAsText(line, after, below, options) {
  if (!OPENER.test(line)) return null;
  const opening = openingOf(line, after, options);
  const read = blockOf(opening, options);
  if (read?.t === 'CodeBlock') return null;
  if (read?.t === 'Div') return quotedBelow(line, below, read.c[0], options);
  return unindented(opening, options) ?? meantBy(line, opening, options);
}

/**
 * What was meant by a line that opens a div alone, but not over text that closes
 * a quote never closed on it: `title="Foo}` over `Use "x"`. Null for any other.
 *
 * @param {string} line
 * @param {string} below All the text after the line.
 * @param {Attr} attr What Pandoc reads from the line alone.
 * @param {ReadOptions} options
 * @returns {Repair | null}
 */
function quotedBelow(line, below, attr, options) {
  if (unclosedQuotes(line, attr).length === 0) return null;
  // Only the braces are read, and no quote pairs past a blank line: the text
  // below may be long, and hold many such.
  const [near] = below.split(/\n[ \t\r]*\n/, 1);
  const braces = (line + near).slice(line.indexOf('{'));
  if (attributesEnd(braces, options) !== null) return null;
  return repair(line, options) ?? { ...AS_WRITTEN, unclear: 'quotes' };
}

/**
 * How much of `opening` Pandoc reads as a div's opener after a blank line: all
 * of it, or its first line where that opens the same div alone, as braces Pandoc
 * can't read are a class. Null where it opens none.
 *
 * @param {string} line
 * @param {string} opening `line` through its braces.
 * @param {ReadOptions} options
 * @returns {number | null}
 */
export function openerLength(line, opening, options) {
  const div = blockOf(opening, options);
  if (div?.t !== 'Div') return null;
  const alone = blockOf(line, options);
  const isSame = alone?.t === 'Div' && alone.c[0][1][0] === div.c[0][1][0];
  return isSame ? line.length : opening.length;
}

/**
 * The class Pandoc read from an opening line where attributes were meant, and
 * the line meant: null where no div can be made of it. Null for any other line.
 *
 * @param {string} line
 * @param {string} after The text after the line, short of a blank one.
 * @param {Attr} attr What Pandoc read from it.
 * @param {ReadOptions} options
 * @returns {{name: string, repair: Repair | null} | null}
 */
export function readAsClass(line, after, attr, options) {
  const [, [name = '']] = attr;
  if (!MARKED.test(name) || !isAlone(name, line)) return null;
  const opening = openingOf(line, after, options);
  return { name, repair: meantBy(line, opening, options) };
}

/**
 * An attribute Pandoc read with a straight quote never closed as the first
 * character of its value, `title="Foo`: the value read; as written; and whether
 * it surely ends there, as `#1` in `title="Part #1` may be more of it.
 *
 * @typedef {{key: string, value: string, written: string, ends: boolean}} Unclosed
 */

/**
 * The attributes of an opening line with a quote never closed in their value.
 *
 * @param {string} opening The line, through its braces.
 * @param {Attr} attr What Pandoc read from it.
 * @returns {Unclosed[]}
 */
export function unclosedQuotes(opening, [id, classes, pairs]) {
  const read = [
    ['id', id],
    ...classes.map((name) => ['class', name]),
    ...pairs,
  ];
  return (
    [...opening.matchAll(WRITTEN)]
      // Pandoc takes no quoted value that starts with a space, a no-break one too.
      .filter(({ groups }) => /^.(?!\s)/.test(groups?.open ?? ''))
      .map(({ 0: pair, index, groups: { key, open: written = '' } = {} }) => ({
        key,
        // A backslash before a letter or digit is one.
        value: written.replace(/\\([^\p{L}\p{N}])/gu, '$1'),
        written,
        ends:
          VALUE_ENDS.test(opening.slice(index + pair.length)) &&
          !JOINED.test(written),
      }))
      .filter((one) =>
        read.some(([key, value]) => key === one.key && value === one.value),
      )
  );
}

/**
 * What was meant by an opening line, read through its braces; or alone, where
 * the text they run over is no attributes, as where a quote never closed on it
 * pairs with one below.
 *
 * @param {string} line
 * @param {string} opening `line` through its braces.
 * @param {ReadOptions} options
 * @returns {Repair | null}
 */
function meantBy(line, opening, options) {
  const whole = repair(opening, options);
  if (opening === line || whole?.line) return whole;
  if (whole !== null && whole.unclear !== 'quotes') return whole;
  const quoted = repair(line, options, QUOTE_READINGS);
  if (quoted?.line) return quoted;
  const unclear = whole ?? quoted;
  if (unclear !== null) return unclear;
  const alone = repair(line, options);
  return alone && { ...alone, line: null, unclear: 'braces', byKey: false };
}

/**
 * An opening line with its attributes in one pair of braces. Null where it holds
 * other text, or where the result opens no div.
 *
 * @param {string} opening
 * @param {ReadOptions} options
 * @param {typeof READINGS} [readings]
 * @returns {Repair | null}
 */
function repair(opening, options, readings = READINGS) {
  const [, colons, body] = OPENER.exec(opening) ?? [];
  if (body === undefined) return null;
  /** @type {import('./attributes/braces.js').Takes} */
  const takes = (marked) => isMarked(marked, options);
  /** @type {Repair | null} */
  let inDoubt = null;
  for (const read of readings) {
    const attributes = read(body, takes);
    const line = attributes && lineOf(colons, attributes, options);
    if (!line) continue;
    const meant = repairTo(line, attributes, opening, options);
    if (meant.unclear !== 'quotes') return meant;
    inDoubt ??= meant;
  }
  return inDoubt;
}

/**
 * An opening line of `attributes`; null where it opens no div.
 *
 * @param {string} colons
 * @param {Attributes} attributes
 * @param {ReadOptions} options
 * @returns {string | null}
 */
function lineOf(colons, { written }, options) {
  const braces = `{${oneLine(written.join(' '))}}`;
  return opensDiv(colons, braces, options) ? `${colons} ${braces}` : null;
}

/**
 * How `line`, the one meant, differs from `opening`.
 *
 * @param {string} line
 * @param {Attributes} attributes
 * @param {string} opening
 * @param {ReadOptions} options
 * @returns {Repair}
 */
const repairTo = (line, { byKey, trailing, unclear }, opening, options) => ({
  line: unclear ? null : line,
  unclear,
  indented: /^\s/.test(opening),
  byKey: byKey && !unclear,
  trailing,
  closed: trailing && /:{3,}\s*$/.test(opening),
  noBreak: isNoBreak(opening, options),
});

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
  if (read?.t !== 'Div') return null;
  const [attr] = read.c;
  if (readAsClass(line, '', attr, options) !== null) return null;
  const meant = { ...AS_WRITTEN, indented: true };
  if (unclosedQuotes(line, attr).length === 0) return { ...meant, line };
  return repair(opening, options) ?? { ...meant, unclear: 'quotes' };
}

/**
 * An opening line, through the later one its braces close on.
 *
 * @param {string} line
 * @param {string} after
 * @param {ReadOptions} options
 * @returns {string}
 */
export function openingOf(line, after, options) {
  const text = line + after;
  let open = line.indexOf('{');
  while (open !== -1) {
    const end = bracesEnd(text, open, options);
    if (end === null) return line;
    if (end > line.length) {
      return text.slice(0, end) + text.slice(end).split('\n', 1)[0];
    }
    open = line.indexOf('{', end);
  }
  return line;
}

/**
 * Where the braces that open at `open` close: where Pandoc reads them to, or,
 * where it can't, where they look to have been meant to. Null for neither.
 *
 * @param {string} text
 * @param {number} open
 * @param {ReadOptions} options
 * @returns {number | null}
 */
function bracesEnd(text, open, options) {
  const read = attributesEnd(text.slice(open), options);
  if (read !== null) return open + read;
  BRACES.lastIndex = open;
  return BRACES.test(text) ? BRACES.lastIndex : null;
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
 * The block an opening line starts, read with nothing in the div; undefined
 * where Pandoc stops reading, as at a line of its braces that ends metadata.
 *
 * @param {string} line
 * @param {ReadOptions} options
 * @returns {Node | undefined}
 */
function blockOf(line, options) {
  const text = `${line.replace(/[ \t\r]+$/, '')}\n\n:::\n`;
  try {
    return readMarkdown(text, options).blocks[0];
  } catch (e) {
    if (e instanceof PandocParseError) return undefined;
    throw e;
  }
}
