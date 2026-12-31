// Where attributes in braces end, beside Pandoc's read of a span that has them:
// all of the text up to there, and none of what follows.

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { attributesEnd } from '../src/index.js';
import { pandocAst, TAB_STOPS } from './helpers/oracle.js';

const READ = [
  '{}',
  '{.a}',
  '{#b .a c=d}',
  '{.a b=c\nd=e}',
  '{\n.a\n}',
  '{.a b="c } d"}',
  '{.a b="c\nd"}',
  "{b='c' .a}",
  '{.a\tb=c}',
  '{.a\r\nb="é\t😀"}',
  '{-}',
  '{.a b="c}',
];

const UNREAD = [
  '{.a',
  '{.a b}',
  '{.2col}',
  '{.a\n\nb=c}',
  '{.a b = c}',
  'a {.b}',
  '',
];

/**
 * The type of each inline Pandoc reads of a span's text and what follows it.
 *
 * @param {string} after
 * @param {number} tabStop
 * @returns {string[]}
 */
const inlines = (after, tabStop) =>
  pandocAst(`[x]${after}\n`, tabStop).blocks[0].c.map((i) => i.t);

for (const tabStop of TAB_STOPS) {
  for (const braces of READ) {
    test(`${JSON.stringify(braces)} (tab stop ${tabStop})`, () => {
      assert.equal(attributesEnd(`${braces}y}`, { tabStop }), braces.length);
      assert.deepEqual(inlines(`${braces}y}`, tabStop), ['Span', 'Str']);
    });
  }
  for (const text of UNREAD) {
    test(`none: ${JSON.stringify(text)} (tab stop ${tabStop})`, () => {
      assert.equal(attributesEnd(text, { tabStop }), null);
      assert.ok(!inlines(text, tabStop).includes('Span'));
    });
  }
}
