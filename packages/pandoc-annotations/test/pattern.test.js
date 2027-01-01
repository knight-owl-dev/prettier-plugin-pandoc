// The tag for a regular expression over several lines: src/read/pattern.js.

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { pattern } from '../src/read/pattern.js';

test('a pattern over lines: its breaks and indents dropped', () => {
  const re = pattern('iy')`
    a
    |b\.
  `;
  assert.deepEqual([re.source, re.flags], ['a|b\\.', 'iy']);
});

test('a space within a line: kept', () => {
  assert.equal(pattern('')`[ \t]b c`.source, '[ \\t]b c');
});

test('a part: a group of its own, by its alternatives and what repeats it', () => {
  const re = pattern('')`^${/a|b/}+$`;
  assert.equal(re.source, '^(?:a|b)+$');
  assert.ok(re.test('ab'));
  assert.ok(!re.test('ac'));
});
