// The comments in YAML, where its lexer reads one.

import { Lexer } from 'yaml';

/** @typedef {import('../comments.js').Comment} Comment */
/** @typedef {import('../comments.js').Line} Line */

// What the lexer puts among the tokens that isn't in the text: a mark at a
// document's start, at a flow's error, and before a plain or block scalar.
const SCALAR = '\u001f';
const MARKS = ['\u0002', '\u0018', SCALAR];

// What is between two comments on lines one after another.
const NEXT_LINE = /^\r?\n[ \t]*$/;

/**
 * The comments in YAML: lines of `#` with nothing before it, joined until a line
 * that is not one.
 *
 * @param {string} text
 * @returns {Comment[]}
 */
export function yamlComments(text) {
  /** @type {Line[][]} */
  const out = [];
  let end = 0;
  for (const { at, token } of yamlTokens(text)) {
    if (!token.startsWith('#') || !isLineStart(text, at)) continue;
    const line = { text: token.slice(1).trimEnd(), at: at + 1 };
    const isNext = out.length > 0 && NEXT_LINE.test(text.slice(end, at));
    if (isNext) out[out.length - 1].push(line);
    else out.push([line]);
    end = at + token.length;
  }
  return out.map((lines) => ({ lines }));
}

/**
 * The tokens of YAML and their offsets, its scalars left out: one may start with
 * a `#` that is its own.
 *
 * @param {string} text
 * @returns {{at: number, token: string}[]}
 */
function yamlTokens(text) {
  const out = [];
  let at = 0;
  let isScalar = false;
  for (const token of new Lexer().lex(text)) {
    const isMark = MARKS.includes(token);
    if (!isMark && !isScalar) out.push({ at, token });
    if (!isMark) at += token.length;
    isScalar = token === SCALAR;
  }
  return out;
}

/**
 * Whether only spaces are before `at` on its line.
 *
 * @param {string} text
 * @param {number} at
 * @returns {boolean}
 */
const isLineStart = (text, at) =>
  text.slice(text.lastIndexOf('\n', at - 1) + 1, at).trim() === '';
