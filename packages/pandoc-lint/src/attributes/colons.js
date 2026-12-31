// A div's attributes with a colon for an equals sign, as CSS writes a property:
// `{.a width:50%}`. Such a word may be a class, an identifier or text as well, so
// the attributes meant are given only where none is in doubt. Words after a colon
// and a space are one value, as after an equals sign: `title: Hello world`.

import { pattern } from '../pattern.js';
import { INSIDE, QUOTED } from './braces.js';
import { attributesWithEquals } from './equals.js';

/** @typedef {import('./braces.js').Attributes} Attributes */
/** @typedef {import('./braces.js').Takes} Takes */

// A value in quotes Pandoc takes: no space after the first.
const VALUE = pattern('u')`(?!["']\s)${QUOTED}`;

// A key Pandoc takes, and one a colon can end.
const KEY = /\p{L}[\p{L}\p{N}_.:-]*/u;
const NAME = /\p{L}[\p{L}\p{N}_-]*/u;

// A class or identifier by its mark.
const MARKED = /[.#]\p{L}[^\s{}"'=#,;]*/u;

// A word of a value. It has no curly quote, which may take in more words, and no
// entity, whose semicolon ends no value.
const WORD = /[^\s{}"'“”„‘’«»=,;:&\\]+/u;

// A percentage: after a colon, other words may be the rest of a class, as in
// `md:w-1/2`.
const PERCENT = /[-+]?[\p{N}.]+%/u;

// What follows an unquoted value after an equals sign: the last brace, or a space
// and a class, an identifier or a pair.
const VALUE_END = pattern('u')`(?=\s*$|\s+(?:${MARKED}|${KEY}=))`;

// What follows words after a colon: the last brace or a semicolon. A space or a
// comma may go on, as in `1px solid #ccc`.
const WORDS_END = pattern('u')`
  (?=\s*$|\s*;[\s;]*(?:$|${MARKED}|${KEY}\s*[=:]))
`;

// What follows a percentage: as those, or a space or comma and an attribute, but
// for a color, `50% #fff`.
const PERCENT_END = pattern('u')`
  (?=[\s,;]*$|[\s,;]+(?:[.]\p{L}|${KEY}\s*[=:])|\s*;[\s;]*${MARKED})
`;

// One attribute that is not in doubt, and the separators after it.
const ATTRIBUTE = pattern('uy')`
  (?:
    (?<written>${MARKED}|${KEY}=(?:${VALUE}|${WORD}${VALUE_END}))
    |(?<key>${NAME})(?:
      [ \t]*:[ \t]*(?<quoted>${VALUE})
      |[ \t]*:[ \t]*(?<percent>${PERCENT})${PERCENT_END}
      |(?:[ \t]+:[ \t]*|:[ \t]+)
        (?<words>(?!${MARKED}|\/\/|${PERCENT}\s)${WORD}(?:[ \t]+[\p{L}\p{N}_]${WORD}?)*)
        ${WORDS_END}
    )
  )
  (?:[\s,;]+|$)
`;

// What is before the first braces and in them; any more braces, the last closed or
// not; and the text after them. Neither of these where the first never close.
const BRACED = pattern('su')`
  ^(?<before>[^{}]*)\{(?<inside>${INSIDE})
  (?:\}(?<more>\s*(?:\{${INSIDE}(?:\}\s*|$))*)(?<text>.*))?$
`;

// What may hold a colon and be read all the same: a pair, but for a colon at its
// end; a value in quotes; and a class or identifier.
const READ = pattern('gu')`
  ${KEY}\s*=\s*(?:${QUOTED}|(?:[^\s{}"':]|:(?=[^\s{}"']))*)
  |(?<=:\s*)${QUOTED}
  |[#]\p{L}[^\s{}"'=#,;]*
  |(?<![\p{L}\p{N}_])${MARKED}
`;

// A word with a colon after it; three are a fence's.
const COLON = /[\p{L}\p{N}_][^\s:]*[ \t]*:(?!::)/u;

/**
 * The attributes in `body`, a colon in its first braces for an equals sign. Null
 * where none has one, or where they may be text.
 *
 * @param {string} body
 * @param {Takes} takes
 * @returns {Attributes | null}
 */
export function attributesWithColons(body, takes) {
  const braced = BRACED.exec(body)?.groups;
  if (braced === undefined || !hasColon(braced.inside)) return null;
  if (mayBeText(braced, takes)) return null;
  const { before, inside, more = '', text = '' } = braced;
  const unclear = (inside + more).includes('\n') ? 'lines' : 'colon';
  const isUnsure = unclear === 'lines' || hasColon(more);
  const written = isUnsure ? null : withEquals(inside);
  if (written !== null) {
    return attributesWithEquals(
      `${before}{${written.join(' ')}}${more}${text}`,
      takes,
    );
  }
  const trailing = unclear === 'colon' && text !== '';
  return { written: [], byKey: false, trailing, unclear };
}

/**
 * Whether braces may be in text: after what is no attributes, `as in {a: b}`; or
 * after bare words, and never closed or before more text, `note {see: above} for`.
 *
 * A compromise: attributes there are lost in silence, as in `a {.b width:50%}
 * Title`. Nothing certain tells them from prose, and reporting prose would fail
 * a build.
 *
 * @param {Record<string, string | undefined>} braced
 * @param {Takes} takes
 * @returns {boolean}
 */
function mayBeText({ before = '', text }, takes) {
  if (before.trim() === '') return false;
  const isMarked = /(?:^|[\s,;])[.#]\p{L}|=/u.test(before);
  return (
    (text !== '' && !isMarked) || attributesWithEquals(before, takes) === null
  );
}

/**
 * Whether a word has a colon Pandoc can't read there.
 *
 * @param {string} inside
 * @returns {boolean}
 */
const hasColon = (inside) => COLON.test(inside.replace(READ, '_'));

/**
 * The attributes in braces, an equals sign for each colon; null where one can be
 * read another way.
 *
 * @param {string} inside
 * @returns {string[] | null}
 */
function withEquals(inside) {
  const text = inside.replace(/^[\s,;]+/, '');
  const out = [];
  ATTRIBUTE.lastIndex = 0;
  while (ATTRIBUTE.lastIndex < text.length) {
    const parts = ATTRIBUTE.exec(text)?.groups;
    if (parts === undefined) return null;
    out.push(parts.written ?? `${parts.key}=${settingOf(parts)}`);
  }
  return out;
}

/**
 * The value after a colon, in the quotes it needs.
 *
 * @param {Record<string, string | undefined>} parts
 * @returns {string}
 */
function settingOf({ quoted, percent, words = '' }) {
  return quoted ?? percent ?? (/\s/.test(words) ? `"${words}"` : words);
}
