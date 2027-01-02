// The command line: what it asks for, and what is refused.

import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { parse } from '../src/cli/args.js';

const CLI = fileURLToPath(new URL('../src/cli.js', import.meta.url));

test('standard input and output, unless another way is named', () => {
  const ofServer = (transport) => ({ version: false, transport });
  for (const args of [[], ['--clientProcessId=1']]) {
    assert.deepEqual(parse(args), ofServer(['--stdio']), args.join(' '));
  }
  for (const args of [
    ['--stdio'],
    ['--node-ipc', '--clientProcessId=1'],
    ['--socket=6009'],
    ['--socket', '6009'],
    ['--pipe=/tmp/a'],
  ]) {
    assert.deepEqual(parse(args), ofServer([]), args.join(' '));
  }
  assert.deepEqual(parse(['--stdio', '--version']), { version: true });
});

test('a wrong option is refused', () => {
  for (const [args, problem] of /** @type {const} */ ([
    [['--versions'], /Unknown option '--versions'/],
    [['a.md'], /Unexpected argument 'a.md'/],
    [['--stdio', '--socket=1'], /--stdio and --socket exclude each other/],
    [['--socket=a'], /--socket is a port: a/],
    [['--pipe='], /--pipe needs a value/],
  ])) {
    assert.throws(() => parse([...args]), problem);
  }
});

test('a usage error exits 2, with no stack', () => {
  const run = spawnSync(process.execPath, [CLI, '--versions']);
  assert.equal(run.status, 2);
  assert.match(
    run.stderr.toString(),
    /^pandoc-language-server: Unknown option '--versions'.*\nusage: pandoc-language-server \[--stdio [^\n]*\n[^\n]*--version\n$/,
  );
});
