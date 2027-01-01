// The public API: what the package exports is what its README lists, no more.

import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import * as api from '../src/index.js';

const README = readFileSync(new URL('../README.md', import.meta.url), 'utf8');

test('the exports are those the README lists', () => {
  const [, section] = README.split(/^## Exports$/m);
  const [table] = section.split(/^## /m);
  const listed = [...table.matchAll(/^\| `(\w+)/gm)].map(([, name]) => name);
  assert.deepEqual(Object.keys(api).sort(), listed.sort());
});
