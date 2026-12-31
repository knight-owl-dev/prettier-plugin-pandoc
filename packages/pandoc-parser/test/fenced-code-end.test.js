// Where fenced code ends, beside Pandoc's read: its first block is the code, and
// the rest are what it reads of the text from there.

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { fencedCodeEnd } from '../src/index.js';
import { pandocAst, TAB_STOPS } from './helpers/oracle.js';

const READ = [
  '~~~\na\n~~~\nb\n',
  '~~~ sh\n# a\n\n- b\n~~~\n\n# c\n',
  '~~~~ {.a #b}\n~~~\n~~~~~\nc\n',
  '~~~ {=html}\n<b>\n~~~\nc\n',
  ' ~~~\n a\n~~~\nb\n',
  '```\na\n```\nb\n',
  '~~~\r\n\ta\r\n~~~\r\nb\r\n',
  '~~~\na\n~~~',
];

const UNREAD = ['~~~\na\n', '~~~\na\n~~\n', '~~~ a b\nc\n~~~\n', 'a\n', ''];

for (const tabStop of TAB_STOPS) {
  for (const source of READ) {
    test(`${JSON.stringify(source)} (tab stop ${tabStop})`, () => {
      const end = fencedCodeEnd(source, { tabStop });
      assert.ok(end !== null);
      const [code, ...rest] = pandocAst(source, tabStop).blocks;
      assert.match(code.t, /^(?:Code|Raw)Block$/);
      assert.deepEqual(rest, pandocAst(source.slice(end), tabStop).blocks);
    });
  }
  for (const source of UNREAD) {
    test(`none: ${JSON.stringify(source)} (tab stop ${tabStop})`, () => {
      assert.equal(fencedCodeEnd(source, { tabStop }), null);
      const [first] = pandocAst(source, tabStop).blocks;
      assert.ok(first === undefined || first.t === 'Para');
    });
  }
}
