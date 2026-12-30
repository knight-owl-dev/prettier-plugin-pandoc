// The CLI as the README describes it: `--version`, what it reads.

import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { PANDOC_RELEASE } from '@knight-owl-llc/pandoc-parser/upstream';
import manifest from '../package.json' with { type: 'json' };

const CLI = fileURLToPath(new URL('../src/cli.js', import.meta.url));
const VERSION = `pandoc-lint ${manifest.version}\npandoc ${PANDOC_RELEASE}\n`;

test('--version: its version, then the Pandoc release it follows', () => {
  const run = (...args) =>
    execFileSync(process.execPath, [CLI, ...args], { encoding: 'utf8' });
  assert.equal(run('--version'), VERSION);
  assert.equal(run('--tab-stop=0', '--version', 'unread.md'), VERSION);
});

// Run in a directory of its own holding `files`, given how to run the CLI
// there and where a file is.
function inDirectory(files, body) {
  const dir = mkdtempSync(join(tmpdir(), 'cli-'));
  const at = (path) => join(dir, path);
  try {
    for (const [path, text] of Object.entries(files)) {
      writeFileSync(at(path), text);
    }
    const run = (...args) =>
      spawnSync(process.execPath, [CLI, ...args], {
        cwd: dir,
        encoding: 'utf8',
      });
    body(run, at);
  } finally {
    rmSync(dir, { recursive: true });
  }
}

test('a file that is not UTF-8: labels told apart', () => {
  const text = '[\xe9]: /a\n[\xe8]: /b\n\nSee [\xe9] and [\xe8].\n';
  inDirectory({ 'a.md': Buffer.from(text, 'latin1') }, (run) => {
    const { status, stdout } = run('a.md');
    assert.deepEqual([status, stdout], [0, '']);
  });
});

test('a binary file: refused, as Pandoc refuses it', () => {
  const pdf = Buffer.from('%PDF-1.7\n\xe9\n', 'latin1');
  inDirectory({ 'a.md': pdf }, (run, at) => {
    const { status, stdout, stderr } = run('a.md');
    assert.deepEqual([status, stdout], [2, '']);
    assert.equal(
      stderr,
      'pandoc-lint: cannot read a.md: it is binary, not text\n',
    );
    const theirs = spawnSync('pandoc', ['-f', 'markdown', at('a.md')], {
      encoding: 'utf8',
    });
    assert.match(theirs.stderr, /received binary data/);
  });
});
