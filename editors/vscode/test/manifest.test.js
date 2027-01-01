// The extension's manifest: it lists the grammars there are, at the packages'
// version.

import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { GRAMMARS } from '../src/grammar/grammars.js';

/** @typedef {{scopeName: string, path: string, injectTo: string[]}} Contribution */

/**
 * A manifest in the repo.
 *
 * @param {string} path
 * @returns {{version: string, contributes: {grammars: Contribution[]}}}
 */
const manifest = (path) =>
  JSON.parse(readFileSync(new URL(path, import.meta.url), 'utf8'));

test("the extension has the packages' version", () => {
  assert.equal(
    manifest('../package.json').version,
    manifest('../../../packages/pandoc-parser/package.json').version,
  );
});

test('the manifest lists each grammar, and where it goes', () => {
  assert.deepEqual(
    manifest('../package.json').contributes.grammars,
    Object.entries(GRAMMARS).map(([file, { grammar, into }]) => ({
      scopeName: grammar.scopeName,
      path: `./syntaxes/${file}.json`,
      injectTo: [into],
    })),
  );
});
