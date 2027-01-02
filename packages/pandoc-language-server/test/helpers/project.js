// Projects to test on: files in a folder of their own, removed after the test.

import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';

/**
 * A folder with `files`, gone when `t` ends.
 *
 * @param {import('node:test').TestContext} t
 * @param {Record<string, string | Buffer>} files Their contents, by path.
 * @returns {string} Its path.
 */
export function folderOf(t, files) {
  const root = mkdtempSync(join(tmpdir(), 'pandoc-ls-'));
  t.after(() => rmSync(root, { recursive: true }));
  for (const [path, contents] of Object.entries(files)) {
    mkdirSync(dirname(join(root, path)), { recursive: true });
    writeFileSync(join(root, path), contents);
  }
  return root;
}
