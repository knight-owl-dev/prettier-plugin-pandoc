// Where an editor puts an offset: line and column from 1, a column a UTF-16
// unit, unlike Pandoc's columns (`position.test.js`).

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { editorPositions } from '../src/index.js';

test('a line feed ends its line; the next starts at column 1', () => {
  const at = editorPositions('ab\ncd\n');
  assert.deepEqual(at(2), { line: 1, column: 3 });
  assert.deepEqual(at(3), { line: 2, column: 1 });
});

test("the text's end is a place", () => {
  assert.deepEqual(editorPositions('ab\n')(3), { line: 2, column: 1 });
  assert.deepEqual(editorPositions('')(0), { line: 1, column: 1 });
});

test('a tab is one column', () => {
  assert.deepEqual(editorPositions('a\n\tx')(3), { line: 2, column: 2 });
});

test('a character outside the BMP is two columns', () => {
  assert.deepEqual(editorPositions('😀x')(2), { line: 1, column: 3 });
});
