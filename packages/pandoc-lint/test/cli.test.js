// The CLI as the README describes it: `--version`, what it reads, `--tree`.

// @ts-nocheck

import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import {
  chmodSync,
  closeSync,
  existsSync,
  linkSync,
  mkdirSync,
  mkdtempSync,
  openSync,
  readFileSync,
  rmSync,
  statSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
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

/**
 * Run in a directory of its own holding `files`, given how to run the CLI there
 * and where a file is.
 *
 * @param {Record<string, string | Buffer>} files By path.
 * @param {(run: (...args: string[]) => import('node:child_process').SpawnSyncReturns<string>, at: (path: string) => string) => void} body
 */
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
    const { status, stdout } = run('--format=json', 'a.md');
    const rules = JSON.parse(stdout).diagnostics.map((d) => d.rule);
    assert.deepEqual([status, rules], [0, ['not-utf8-encoded']]);
  });
});

test('a shortcuts file that is not UTF-8: an error at the first such byte', () => {
  const text = 'a:\n  body: "[caf\xe9][nope]"\n';
  inDirectory({ 's.yaml': Buffer.from(text, 'latin1') }, (run) => {
    const { status, stdout } = run('--format=json', '--shortcuts=s.yaml');
    const found = JSON.parse(stdout).diagnostics.map((d) => {
      return [d.rule, d.severity, d.line, d.column, d.callouts.problem];
    });
    assert.deepEqual(found, [
      ['yaml-syntax', 'error', 2, 14, 'file is not UTF-8'],
    ]);
    assert.equal(status, 1);
  });
});

test('a shortcuts file not UTF-8 in its opening comments: read, as yq does', () => {
  const opening = '# a\r\n\n%YAML 1.2\n--- # caf\xe9\n  # caf\xe9\n';
  const files = {
    'read.yaml': `${opening}a:\n  body: "[x][nope]"\n`,
    'mixed.yaml': `${opening}a:\n  body: "\xc3\xa9 [x][nope]"\n`,
    'refused.yaml': `${opening}a: # caf\xe9\n  body: x\n`,
    'tag.yaml': '%TAG !k! tag:k:\n---\n# caf\xe9\na:\n  body: x\n',
  };
  const latin1 = Object.entries(files).map(([path, text]) => {
    return [path, Buffer.from(text, 'latin1')];
  });
  inDirectory(Object.fromEntries(latin1), (run) => {
    const rules = (path) => {
      const { stdout } = run('--format=json', `--shortcuts=${path}`);
      return JSON.parse(stdout).diagnostics.map((d) => d.rule);
    };
    assert.deepEqual(rules('read.yaml'), ['undefined-reference']);
    assert.deepEqual(rules('mixed.yaml'), ['undefined-reference']);
    assert.deepEqual(rules('refused.yaml'), ['yaml-syntax']);
    assert.deepEqual(rules('tag.yaml'), ['yaml-syntax']);
  });
});

test('a binary file: refused, as Pandoc refuses it', () => {
  const pdf = Buffer.from('%PDF-1.7\n\xe9\n', 'latin1');
  inDirectory({ 'a.md': pdf, 't.json': 'old' }, (run, at) => {
    const { status, stdout, stderr } = run('--tree=t.json', 'a.md');
    assert.deepEqual([status, stdout], [2, '']);
    assert.equal(
      stderr,
      'pandoc-lint: cannot read a.md: it is binary, not text\n',
    );
    assert.equal(readFileSync(at('t.json'), 'utf8'), 'old');
    const theirs = spawnSync('pandoc', ['-f', 'markdown', at('a.md')], {
      encoding: 'utf8',
    });
    assert.match(theirs.stderr, /received binary data/);
  });
});

const FAILS = '---\na: [\n---\n';

test('--tree: a filter reads each position from its element', () => {
  const files = { 'a.md': '# A\n\n::: d\nx\n', 'b.md': '\t`y`\n\nz `w`\n' };
  inDirectory(files, (run, at) => {
    const plain = run('--format=json', 'a.md', 'b.md');
    const linted = run('--format=json', '--tree=t.json', 'a.md', 'b.md');
    assert.deepEqual(linted.stdout, plain.stdout);
    assert.equal(linted.status, plain.status);
    writeFileSync(
      at('f.lua'),
      `local function show(e)
        io.write(e.t, ' ', e.attributes['data-pos'], '\\n')
      end
      return {{ Header = show }, { Div = show }, { Code = show }}`,
    );
    const args = ['-f', 'json', '-t', 'native', '-L', 'f.lua', '-o', 'out'];
    const filtered = spawnSync('pandoc', [...args, 't.json'], {
      cwd: at('.'),
      encoding: 'utf8',
    });
    assert.equal(filtered.stderr, '');
    assert.equal(
      filtered.stdout,
      'Header a.md@1:1-1:4\nDiv a.md@3:1-5:1;b.md@1:1-3:6\nCode b.md@3:3-3:6\n',
    );
  });
});

test('a file that is not UTF-8, as Pandoc reads it', () => {
  const latin1 = Buffer.from('caf\xe9 \x80\n', 'latin1');
  inDirectory({ 'a.md': latin1, 'b.md': '\ufeffcaf\xe9\n' }, (run, at) => {
    assert.equal(run('--tree=t.json', 'a.md', 'b.md').status, 0);
    const args = ['-f', 'markdown', '-t', 'json', 'a.md', 'b.md'];
    const options = { cwd: at('.'), encoding: 'utf8' };
    const { stdout } = spawnSync('pandoc', args, options);
    assert.equal(readFileSync(at('t.json'), 'utf8'), stdout);
  });
});

test('--tree-pos names the attribute', () => {
  inDirectory({ 'a.md': '`x`\n' }, (run, at) => {
    run('--tree=t.json', '--tree-pos=k/pos', 'a.md');
    const { blocks } = JSON.parse(readFileSync(at('t.json'), 'utf8'));
    assert.deepEqual(blocks[0].c[0].c[0][2], [['k/pos', 'a.md@1:1-1:4']]);
  });
});

test('--tree: written whatever the lint finds', () => {
  inDirectory({ 'a.md': 'x\n::: d\n' }, (run, at) => {
    assert.equal(run('--tree=t.json', 'a.md').status, 1);
    assert.ok(existsSync(at('t.json')));
  });
});

test('--tree: empty after a parse error', () => {
  inDirectory({ 'a.md': FAILS, 't.json': 'old' }, (run, at) => {
    assert.equal(run('--tree=t.json', 'a.md').status, 1);
    assert.equal(readFileSync(at('t.json'), 'utf8'), '');
  });
});

test('--tree: as it was where an input cannot be read', () => {
  inDirectory({ 'a.md': 'x\n', 't.json': 'old' }, (run, at) => {
    chmodSync(at('a.md'), 0o200);
    for (const args of [
      ['--tree=t.json', 'missing.md'],
      ['--tree=a.md', 'a.md'],
      ['--tree=new.md', 'new.md'],
    ]) {
      assert.equal(run(...args).status, 2);
    }
    chmodSync(at('a.md'), 0o600);
    assert.equal(readFileSync(at('t.json'), 'utf8'), 'old');
    assert.equal(readFileSync(at('a.md'), 'utf8'), 'x\n');
    assert.ok(!existsSync(at('new.md')));
  });
});

test('--tree: refused where it names an input, or has no manuscript', () => {
  inDirectory({ 'a.md': 'x\n', 's.yaml': '{}\n' }, (run, at) => {
    assert.equal(run('--tree=./a.md', 'a.md').status, 2);
    assert.equal(readFileSync(at('a.md'), 'utf8'), 'x\n');
    assert.equal(run('--tree=t.json', '--shortcuts=s.yaml').status, 2);
  });
});

test('--tree: refused where a link leads it to an input', () => {
  inDirectory({ 'a.md': 'x\n' }, (run, at) => {
    symlinkSync('a.md', at('file'));
    symlinkSync('.', at('dir'));
    for (const tree of ['file', 'dir/a.md']) {
      const { status, stderr } = run(`--tree=${tree}`, 'a.md');
      assert.equal(status, 2);
      assert.match(stderr, /--tree names an input/);
      assert.equal(readFileSync(at('a.md'), 'utf8'), 'x\n');
    }
  });
});

test('--tree: written through a link', () => {
  inDirectory({ 'a.md': 'x\n', 'real.json': 'old' }, (run, at) => {
    symlinkSync('real.json', at('t.json'));
    assert.equal(run('--tree=t.json', 'a.md').status, 0);
    assert.ok(JSON.parse(readFileSync(at('real.json'), 'utf8')).blocks);
  });
});

test('--tree: written in place, its mode and links kept', () => {
  inDirectory({ 'a.md': 'x\n', 't.json': 'old' }, (run, at) => {
    chmodSync(at('t.json'), 0o600);
    linkSync(at('t.json'), at('link.json'));
    assert.equal(run('--tree=t.json', 'a.md').status, 0);
    assert.equal(statSync(at('t.json')).mode & 0o777, 0o600);
    const tree = readFileSync(at('t.json'), 'utf8');
    assert.ok(JSON.parse(tree).blocks);
    assert.equal(readFileSync(at('link.json'), 'utf8'), tree);
  });
});

test('--tree: refused where it is the input on standard input', () => {
  inDirectory({ 'a.md': 'x\n' }, (_, at) => {
    const input = openSync(at('a.md'), 'r');
    const { status, stderr } = spawnSync(
      process.execPath,
      [CLI, `--tree=${at('a.md')}`, '/dev/stdin'],
      { stdio: [input, 'pipe', 'pipe'], encoding: 'utf8' },
    );
    closeSync(input);
    assert.equal(status, 2);
    assert.match(stderr, /--tree names an input/);
    assert.equal(readFileSync(at('a.md'), 'utf8'), 'x\n');
  });
});

test('--tree: refused where it names standard output', () => {
  inDirectory({ 'a.md': '[x][nope]\n', out: 'kept\n' }, (run, at) => {
    for (const tree of ['/dev/stdout', at('out')]) {
      const out = openSync(at('out'), 'a');
      const { status, stderr } = spawnSync(
        process.execPath,
        [CLI, `--tree=${tree}`, at('a.md')],
        { stdio: ['ignore', out, 'pipe'], encoding: 'utf8' },
      );
      closeSync(out);
      assert.equal(status, 2);
      assert.match(stderr, /--tree names standard output/);
      assert.equal(readFileSync(at('out'), 'utf8'), 'kept\n');
    }
    const piped = run('--tree=/dev/stdout', 'a.md');
    assert.equal(piped.status, 2);
    assert.equal(piped.stdout, '');
  });
});

test('--tree: refused where it names standard error, its log kept', () => {
  inDirectory({ 'a.md': 'x\n', log: 'kept\n' }, (_, at) => {
    for (const tree of ['/dev/stderr', at('log')]) {
      const log = openSync(at('log'), 'a');
      const { status } = spawnSync(
        process.execPath,
        [CLI, `--tree=${tree}`, at('a.md')],
        { stdio: ['ignore', 'pipe', log] },
      );
      closeSync(log);
      assert.equal(status, 2);
      assert.match(
        readFileSync(at('log'), 'utf8'),
        /^kept\n(?:pandoc-lint: --tree names standard output or error.*\n)+$/,
      );
    }
  });
});

test('--tree: a file it cannot write', () => {
  inDirectory({ 'a.md': 'x\n' }, (run, at) => {
    mkdirSync(at('d'));
    for (const [tree, code] of [
      ['d', 'EISDIR'],
      ['no/t.json', 'ENOENT'],
    ]) {
      const { status, stderr } = run(`--tree=${tree}`, 'a.md');
      assert.equal(status, 2);
      assert.equal(stderr, `pandoc-lint: cannot write ${tree}: ${code}\n`);
    }
  });
});

test('--tree: a pipe ends, tree or none', () => {
  inDirectory({ 'a.md': 'x\n', 'bad.md': FAILS }, (_, at) => {
    const script = `mkfifo p
      for file in a.md bad.md; do
        cat p & "$0" "$1" --tree=p $file >/dev/null 2>&1; wait; echo "end"
      done`;
    const { stdout } = spawnSync('sh', ['-c', script, process.execPath, CLI], {
      cwd: at('.'),
      encoding: 'utf8',
      timeout: 20_000,
    });
    assert.match(stdout, /^\{"pandoc-api-version".*\}\nend\nend\n$/);
  });
});
