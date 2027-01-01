// A div's attributes as an author may write them, outside braces, with commas
// between them or a value in curly quotes, and as Pandoc takes them in braces.
// Patterns alone tell them from text; the parser is the caller's to ask.

import { pattern } from '../pattern.js';
import { QUOTED } from './braces.js';

/** @typedef {import('./braces.js').Attributes} Attributes */
/** @typedef {import('./braces.js').Takes} Takes */

/**
 * A piece of an opening line: what `ATTRIBUTE` matched, nothing for other text;
 * whether it is in braces; whether braces close before it; and whether it is on
 * the first line.
 *
 * @typedef {{parts: Record<string, string | undefined>, braced: boolean, closes: boolean, firstLine: boolean}} Piece
 */

/**
 * An attribute read: its parts, and the text braces take for it.
 *
 * @typedef {{parts: Piece['parts'], text: string}} Attribute
 */

// What is between attributes: space, braces, and commas or semicolons, which
// Pandoc doesn't take.
const GAP = /[\s{},;]*/y;

// A class or identifier after its mark.
const NAME = /[^\s{}"'=#,;]+/u;

// A word in a value, and one alone, which a hash may follow: `note#id`.
const WORD = /[\p{L}\p{N}_][^\s{}"'=,;]*/u;
const LONE = /[\p{L}\p{N}_][^\s{}"'=,;#]*/u;

// A pair's key.
const KEY = /\p{L}[^\s{}"'=,]*/u;

// A value in the quotes Pandoc takes as text: curly, low or angled.
const TYPOGRAPHIC = /“[^“”"]*”|„[^„“”"]*[“”]|‘[^‘’"]*’|«[^«»"]*»/u;

// A value in none, which may run on over words: `Hello, world - again`.
const UNQUOTED = pattern('u')`
  (?!["'“”‘’„«»])
  (?:\\.|[^ \t\r\n{}\\])*?
  (?:(?:,|[ \t]+-)?[ \t]+${WORD}(?=[ \t\r\n{},;]|$)(?!\s*=))*
`;

// Where those two end: at a space, a closing brace or the line's end, or at a
// comma or semicolon an attribute follows. Those are left to the gap.
const VALUE_END = pattern('u')`
  [,;]*(?:[ \t\r\n}]|$)
  |[,;]+(?:${KEY}=|[.#]\p{L})
`;

// A pair's value, in any quotes or none.
const VALUE = pattern('u')`
  ${QUOTED}
  |(?:${TYPOGRAPHIC}|${UNQUOTED})(?=${VALUE_END})
`;

// An equals sign: with space before it; with space after it alone, where a
// value follows, as one that is empty may have an attribute after it; or none.
const EQUALS = pattern('u')`
  \s+=\s*
  |=\s+(?=["'“‘„«]|[-+.]*\p{N}|${WORD}(?:[\s{},;]|$))
  |=
`;

// Against a closing quote, a word that starts no pair: `'It's here'`.
const AGAINST = pattern('u')`(?<=["'])(?=[\p{L}\p{N}])(?!${KEY}\s*=)`;

// One attribute: a pair; an identifier or class by its mark; a word; or the
// dash of an unnumbered heading.
const ATTRIBUTE = pattern('uy')`
  (?<key>${KEY})(?<equals>${EQUALS})(?<value>${VALUE})(?:(?<against>${AGAINST})|)
  |#(?<id>${NAME})
  |\.(?!\.)(?<dotted>${NAME})
  |(?<word>${LONE})
  |(?<dash>-)(?=[\s{},;]|$)
`;

// Curly quotes that end no value: a pair of them, low ones too; and one for inches, `5”`, with
// more after it, in the one word there is, or after another, `5” x 7”`.
const CURLY_PAIR = /“[^“”]*”|„[^„“”]*[“”]/gu;
const INCHES = /(?<=\p{N})”(?=.)|(?<=^(?:[^\s“”]*|.*\p{N}”.*)\p{N})”$/gu;

// A word with a colon later in a value of several, or a colon at its end, but for
// a web address: `a=b c:d` or `a=b;c: d`. Where the value starts with one too, a
// comma or semicolon joins them, as in CSS: `style=color:red;margin:0 auto`.
const COLON_WORD = pattern('u')`
  ^(?=.*[ \t])(?:.*\s|(?!\p{L}[^\s:,;]*:).*[,;])\p{L}[^\s:,;]*[ \t]*:(?!\/\/)
  |[\s,;]\p{L}[^\s:,;]*:$
`;

/**
 * The attributes in `body`: a word, then any in braces or out of them, or
 * braces, then text. Null for other text, or for no attributes. Text may follow
 * a word and braces too, where those hold more than words.
 *
 * @param {string} body
 * @param {Takes} takes
 * @returns {Attributes | null}
 */
export function attributesWithEquals(body, takes) {
  /** @type {Attribute[]} */
  const read = [];
  // How many were read when braces last closed, where text may follow.
  /** @type {number | null} */
  let closed = null;
  const beforeText = () =>
    closed === null ? null : summary(read.slice(0, closed), true);
  for (const piece of piecesOf(body)) {
    if (piece.closes && (body.startsWith('{') || !read.every(isWord))) {
      closed = read.length;
    }
    if (closed !== null && !piece.braced) return beforeText();
    const first = read.length === 0;
    // Past the first braces, or their first line, a word is more likely text.
    const word = first || (piece.braced && closed === null && piece.firstLine);
    const marked = first || piece.braced;
    const text = attributeOf(piece, { marked, word }, takes);
    if (text === null) return beforeText();
    read.push({ parts: piece.parts, text });
  }
  return read.length === 0 ? null : summary(read, false);
}

/**
 * The pieces of `body` in order, through the first that is no attribute.
 *
 * @param {string} body
 * @returns {Generator<Piece>}
 */
function* piecesOf(body) {
  let braced = false;
  for (let at = 0; ; at = ATTRIBUTE.lastIndex) {
    GAP.lastIndex = at;
    const [gap] = /** @type {RegExpExecArray} */ (GAP.exec(body));
    const from = at + gap.length;
    if (from === body.length) return;
    if (/[{}]/.test(gap)) braced = /\{[^}]*$/.test(gap);
    ATTRIBUTE.lastIndex = from;
    const parts = ATTRIBUTE.exec(body)?.groups;
    const firstLine = !body.slice(0, from).includes('\n');
    yield { parts: parts ?? {}, braced, closes: gap.includes('}'), firstLine };
    if (parts === undefined) return;
  }
}

/**
 * What the attributes read come to.
 *
 * @param {Attribute[]} read
 * @param {boolean} trailing
 * @returns {Attributes}
 */
const summary = (read, trailing) => ({
  written: read.map(({ text }) => text),
  byKey: read.some(isByKey),
  trailing,
  unclear: unclearIn(read),
});

/**
 * Whether an attribute is a word alone.
 *
 * @param {Attribute} attribute
 * @returns {boolean}
 */
const isWord = ({ parts }) => parts.word !== undefined;

/**
 * Whether a class or identifier is written by its key, as its mark can't.
 *
 * @param {Attribute} attribute
 * @returns {boolean}
 */
const isByKey = ({ parts, text }) =>
  parts.key === undefined && /^(?:class|id)=/.test(text);

/**
 * What can be read more than one way: where a quoted value ends, a word against
 * it or a curly quote out of any pair; a word with a colon in an unquoted value,
 * as it may be a pair of its own; or a comma or semicolon in one or after it.
 *
 * @param {Attribute[]} read
 * @returns {Attributes['unclear']}
 */
function unclearIn(read) {
  const values = read.map(({ parts }) => unquoted(parts.value));
  const bare = values.map((value) => value.replace(/\\./g, '_'));
  if (hasStrayQuote(read)) return 'quotes';
  if (bare.some((value) => COLON_WORD.test(value))) return 'colon';
  const isUnclear = values.some(
    (value, i) =>
      /[,;][ \t]/.test(bare[i]) ||
      (value !== '' && i + 1 < read.length && isWord(read[i + 1])),
  );
  return isUnclear ? 'value' : null;
}

/**
 * Whether a word is against a value's closing quote, or a curly one is in an
 * unquoted value, or in a class or an identifier after it: a single one, which
 * may be an apostrophe, only where a value before it has one too.
 *
 * @param {Attribute[]} read
 * @returns {boolean}
 */
function hasStrayQuote(read) {
  const isStray = (/** @type {string} */ text) =>
    /[“”„]/.test(text.replace(CURLY_PAIR, ''));
  const first = read.findIndex(({ parts }) => parts.key !== undefined);
  return read.some(({ parts: { against, value, word, dotted, id } }, i) => {
    const name = i > first && first !== -1 ? (word ?? dotted ?? id ?? '') : '';
    const inValue = isStray(unquoted(value).replace(INCHES, ''));
    const isSingle =
      /‘|’$/.test(name) &&
      read
        .slice(0, i)
        .some(({ parts }) => /^[^"']*[‘’]/.test(parts.value ?? ''));
    return against !== undefined || inValue || isStray(name) || isSingle;
  });
}

/**
 * A value in no quotes; empty for one in quotes.
 *
 * @param {string} [value]
 * @returns {string}
 */
const unquoted = (value = '') => (/^["'“„‘«]/.test(value) ? '' : value);

/**
 * One attribute as braces take it; null for text, as `...` or `#12` out of
 * braces is.
 *
 * @param {Piece} piece
 * @param {{marked: boolean, word: boolean}} at Whether any mark, or a word
 *   alone, makes an attribute there.
 * @param {Takes} takes
 * @returns {string | null}
 */
function attributeOf({ parts, braced }, { marked, word }, takes) {
  if (parts.key !== undefined) return pairOf(parts, braced);
  if (parts.dash !== undefined) return braced ? parts.dash : null;
  if (parts.id !== undefined) return identifierOf(parts.id, marked, takes);
  if (parts.dotted !== undefined) return classOf(parts.dotted, marked, takes);
  // `width:50%` in braces is one of `colons.js`.
  const isClass = word && !(braced && parts.word?.includes(':'));
  if (parts.word === undefined || !isClass) return null;
  return classOf(parts.word, marked, takes);
}

/**
 * A pair, its value in the quotes it needs; null for text.
 *
 * @param {Piece['parts']} parts
 * @param {boolean} braced
 * @returns {string | null}
 */
function pairOf({ key, equals, value = '' }, braced) {
  const quoted = /^["'“„‘«]/.test(value);
  const runsOn = !quoted && /[ \t]/.test(value.replace(/\\./g, ''));
  if (!braced && (equals !== '=' || runsOn)) return null;
  if (/^[“„‘«]/.test(value)) return `${key}="${value.slice(1, -1)}"`;
  if (!runsOn) return `${key}=${value}`;
  return value.includes('"') ? null : `${key}="${value}"`;
}

/**
 * An identifier, by its key where its mark can't write it; null for text.
 *
 * @param {string} id
 * @param {boolean} marked
 * @param {Takes} takes
 * @returns {string | null}
 */
function identifierOf(id, marked, takes) {
  if (!marked && !/^\p{L}/u.test(id)) return null;
  return takes(`#${id}`) ? `#${id}` : `id=${id}`;
}

/**
 * A class, by its key where its mark can't write it; null for text.
 *
 * @param {string} name
 * @param {boolean} marked
 * @param {Takes} takes
 * @returns {string | null}
 */
function classOf(name, marked, takes) {
  if (takes(`.${name}`)) return `.${name}`;
  return marked ? `class=${name}` : null;
}
