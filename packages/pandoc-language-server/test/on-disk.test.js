// A path whose letter case is not the disk's.

import assert from 'node:assert/strict';
import { symlinkSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { otherCaseOnDisk } from '../src/project/on-disk.js';
import { folderOf } from './helpers/project.js';

test('a path in another letter case than its folders list', (t) => {
  const root = folderOf(t, {
    'book/iPhone.md': '',
    'book/part/a.md': '',
    'shared/s.md': '',
  });
  symlinkSync(join(root, 'shared/s.md'), join(root, 'book/S.md'));
  for (const [written, expected] of [
    ['iPhone.md', null],
    ['./part/../iPhone.md', null],
    ['iphone.md', 'iPhone.md'],
    ['./Part/A.md', 'part/a.md'],
    ['../Shared/s.md', '../shared/s.md'],
    ['none.md', null],
    ['none/a.md', null],
    // A link, its name as written, to a file with another.
    ['S.md', null],
  ]) {
    const found = otherCaseOnDisk(join(root, 'book'), written ?? '');
    assert.equal(found, expected, `${written}`);
  }
});
