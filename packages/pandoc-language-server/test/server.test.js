// The server as an editor runs it: a process, spoken to over the protocol.

import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { renameSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import manifest from '../package.json' with { type: 'json' };
import { editorIn } from './helpers/editor.js';
import { folderOf } from './helpers/project.js';

const CLI = fileURLToPath(new URL('../src/cli.js', import.meta.url));

test('findings follow what is typed, in chapters not open too', async (t) => {
  const root = folderOf(t, {
    '.pandoc-ls.yaml': 'files: [a.md, b.md]\n',
    'a.md': 'See [x][y].\n',
    'b.md': '[y]: /y\n',
  });
  const editor = await editorIn(t, root);
  assert.deepEqual(editor.serverInfo, {
    name: manifest.name,
    version: manifest.version,
  });
  editor.open('b.md', '[y]: /y\n');
  await editor.until('a.md', []);
  editor.type('b.md', 'Text.\n');
  await editor.until('a.md', ['undefined-reference']);
  editor.close('b.md');
  await editor.until('a.md', []);
});

test('with no config nothing is told, and with one put there all is', async (t) => {
  const root = folderOf(t, { 'a.md': '::: a\n' });
  const editor = await editorIn(t, root, { args: [] });
  editor.open('a.md', '::: a\n');
  writeFileSync(join(root, '.pandoc-ls.yaml'), '');
  assert.equal(editor.shown('a.md'), undefined);
  editor.touch('.pandoc-ls.yaml');
  await editor.until('a.md', ['unclosed-div']);
  rmSync(join(root, '.pandoc-ls.yaml'));
  editor.touch('.pandoc-ls.yaml');
  await editor.until('a.md', []);
});

test('a config open in the editor is read as typed', async (t) => {
  const root = folderOf(t, {
    '.pandoc-ls.yaml': 'files: [a.md]\n',
    'a.md': '::: a\n',
    'b.md': '::: a\n',
  });
  const editor = await editorIn(t, root);
  editor.open('.pandoc-ls.yaml', 'files: [a.md]\n', 'yaml');
  await editor.until('a.md', ['unclosed-div']);
  editor.type('.pandoc-ls.yaml', 'files: [b.md]\n');
  await editor.until('b.md', ['unclosed-div']);
  await editor.until('a.md', []);
  editor.type('.pandoc-ls.yaml', 'files: [b.md]\nfile: c\n');
  await editor.until('.pandoc-ls.yaml', [
    "unknown key 'file': not one of files, exclude, diagnostics, library, annotations",
  ]);
});

test('a chapter in two projects, or outside its own, is kept up in each', async (t) => {
  const root = folderOf(t, {
    'one/.pandoc-ls.yaml': 'files: [../shared/s.md]\n',
    'two/.pandoc-ls.yaml':
      'files: [../shared/s.md, b.md]\ndiagnostics:\n  unclosed-div: off\n',
    'two/b.md': 'Text.\n',
    'shared/s.md': '::: a\n',
  });
  const editor = await editorIn(t, root);
  editor.open('one/.pandoc-ls.yaml', 'files: [../shared/s.md]\n', 'yaml');
  await editor.until('shared/s.md', ['unclosed-div']);
  editor.open('two/b.md', '[x][y]\n');
  await editor.until('two/b.md', ['undefined-reference']);
  assert.deepEqual(editor.shown('shared/s.md'), ['unclosed-div']);
  editor.open('shared/s.md', '[x][y]\n');
  await editor.until('shared/s.md', ['undefined-reference']);
});

test('a file passes to the project around it when its own goes', async (t) => {
  const root = folderOf(t, {
    '.pandoc-ls.yaml': '',
    'a.md': '',
    'sub/.pandoc-ls.yaml': 'files: [b.md]\n',
    'sub/b.md': '::: a\n',
  });
  const editor = await editorIn(t, root);
  editor.open('a.md', '');
  editor.open('sub/.pandoc-ls.yaml', 'files: [b.md]\n', 'yaml');
  await editor.until('sub/b.md', ['unclosed-div']);
  rmSync(join(root, 'sub/.pandoc-ls.yaml'));
  editor.close('sub/.pandoc-ls.yaml');
  await editor.until('sub/b.md', []);
  editor.open('sub/b.md', '::: a\n');
  await editor.until('sub/b.md', ['unclosed-div']);
});

test('a folder that goes takes the findings in it along', async (t) => {
  const root = folderOf(t, {
    '.pandoc-ls.yaml': 'files: [a.md, part/b.md]\n',
    'a.md': '',
    'part/b.md': '::: a\n',
  });
  const editor = await editorIn(t, root);
  editor.open('a.md', '');
  await editor.until('part/b.md', ['unclosed-div']);
  rmSync(join(root, 'part'), { recursive: true });
  editor.touch('part');
  await editor.until('part/b.md', []);
  await editor.until('.pandoc-ls.yaml', [
    'cannot read part/b.md: no such file',
  ]);
});

test('a project whose folder goes and comes back is checked again', async (t) => {
  const root = folderOf(t, {
    'book/.pandoc-ls.yaml': '',
    'book/a.md': '::: a\n',
  });
  const editor = await editorIn(t, root);
  editor.open('book/a.md', '::: a\n');
  await editor.until('book/a.md', ['unclosed-div']);
  renameSync(join(root, 'book'), join(root, 'away'));
  editor.touch('book');
  await editor.until('book/a.md', []);
  renameSync(join(root, 'away'), join(root, 'book'));
  editor.touch('book');
  await editor.until('book/a.md', ['unclosed-div']);
});

test('a project whose config goes and comes back is checked again', async (t) => {
  const config = 'files: [../shared/s.md]\n';
  const root = folderOf(t, {
    'book/.pandoc-ls.yaml': config,
    'book/a.md': '',
    'shared/s.md': '::: a\n',
  });
  const editor = await editorIn(t, root);
  editor.open('book/a.md', '');
  await editor.until('shared/s.md', ['unclosed-div']);
  editor.close('book/a.md');
  rmSync(join(root, 'book/.pandoc-ls.yaml'));
  editor.touch('book/.pandoc-ls.yaml');
  await editor.until('shared/s.md', []);
  writeFileSync(join(root, 'book/.pandoc-ls.yaml'), config);
  editor.touch('book/.pandoc-ls.yaml');
  await editor.until('shared/s.md', ['unclosed-div']);
});

test('a file saved as UTF-8, its text the same, is checked again', async (t) => {
  const root = folderOf(t, { '.pandoc-ls.yaml': '' });
  writeFileSync(join(root, 'a.md'), Buffer.from('caf\xe9\n', 'latin1'));
  const editor = await editorIn(t, root);
  editor.open('a.md', 'café\n');
  await editor.until('a.md', ['not-utf8-encoded']);
  writeFileSync(join(root, 'a.md'), 'café\n');
  editor.save('a.md');
  await editor.until('a.md', []);
});

test('a file no project reads may change all the time', async (t) => {
  const root = folderOf(t, { '.pandoc-ls.yaml': '', 'a.md': '' });
  const editor = await editorIn(t, root);
  editor.open('a.md', '');
  await editor.until('a.md', []);
  const busy = setInterval(() => editor.touch('log.txt'), 50);
  t.after(() => clearInterval(busy));
  editor.type('a.md', '::: a\n');
  await editor.until('a.md', ['unclosed-div'], 3000);
});

test('a document with no path here, and an editor that won’t watch', async (t) => {
  const root = folderOf(t, { '.pandoc-ls.yaml': '', 'a.md': '' });
  const editor = await editorIn(t, root, { canWatch: false });
  editor.openAt('file://host/x.md', '::: a\n');
  editor.openAt('untitled:Untitled-1', '::: a\n');
  editor.open('a.md', '::: a\n');
  await editor.until('a.md', ['unclosed-div']);
});

test('it asks the editor to watch what it reads', async (t) => {
  const root = folderOf(t, { '.pandoc-ls.yaml': '', 'a.md': '::: a\n' });
  const editor = await editorIn(t, root);
  editor.open('a.md', '::: a\n');
  await editor.until('a.md', ['unclosed-div']);
  const [{ method }] = editor.registered;
  assert.equal(method, 'workspace/didChangeWatchedFiles');
});

test('a usage error ends the server, whatever else is asked', () => {
  const args = [CLI, '--log=x', `--clientProcessId=${process.pid}`];
  const { status, stderr } = spawnSync(process.execPath, args, {
    encoding: 'utf8',
    timeout: 10_000,
  });
  assert.equal(status, 2);
  assert.match(stderr, /--log/);
});

test('--version', () => {
  assert.equal(
    execFileSync(process.execPath, [CLI, '--version'], { encoding: 'utf8' }),
    `pandoc-language-server ${manifest.version}\n`,
  );
});
