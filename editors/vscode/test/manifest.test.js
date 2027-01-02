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
 * @returns {{version: string, main: string, browser: string, files: string[], contributes: {grammars: Contribution[]}}}
 */
const manifest = (path) =>
  JSON.parse(readFileSync(new URL(path, import.meta.url), 'utf8'));

test("the extension has the packages' version", () => {
  assert.equal(
    manifest('../package.json').version,
    manifest('../../../packages/pandoc-parser/package.json').version,
  );
});

// Without `browser`, one with a `main` is not for VS Code for the Web.
test('the extension has an entry on the desktop and on the web', () => {
  const { main, browser, files } = manifest('../package.json');
  for (const entry of [main, browser]) {
    assert.ok(files.includes(entry?.replace('./', '')), entry);
  }
  // VS Code 1.100 adds the suffix to any other name.
  assert.match(browser, /\.js$/);
});

test('the manifest lists each grammar, and where it goes', () => {
  assert.deepEqual(
    manifest('../package.json').contributes.grammars,
    Object.entries(GRAMMARS).map(([file, { grammar, into }]) => ({
      scopeName: grammar.scopeName,
      path: `./syntaxes/${file}.json`,
      injectTo: into,
    })),
  );
});
