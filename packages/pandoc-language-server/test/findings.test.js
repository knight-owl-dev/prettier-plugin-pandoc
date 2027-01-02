// What is reported of a project on disk: where, how severe, and in whose words.

import assert from 'node:assert/strict';
import { rmSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { findingsIn } from '../src/findings/findings.js';
import { hiddenIn } from '../src/findings/hidden.js';
import { readProject, rootOf } from '../src/project/project.js';
import { textsOver } from '../src/project/texts.js';
import { folderOf } from './helpers/project.js';

const OPEN_DIV = '::: {.a}\n\nText.\n';

/**
 * The findings in a project's files, by path: each its check, or none for a
 * mistake, its severity and where it starts.
 *
 * @param {string} root
 * @param {{open?: string[], unsaved?: Record<string, string>}} [editor] The
 *   Markdown files open, and their text where it isn't what is on disk.
 * @returns {Record<string, string[]>}
 */
function found(root, { open = [], unsaved = {} } = {}) {
  const texts = new Map(
    Object.entries(unsaved).map(([path, text]) => [join(root, path), text]),
  );
  const project = readProject(
    root,
    textsOver((path) => texts.get(path)),
    open.map((path) => join(root, path)),
  );
  assert.ok(project);
  return Object.fromEntries(
    [...findingsIn(project)].map(([path, findings]) => [
      path.slice(root.length + 1),
      findings.map(({ code, severity, range: { start } }) =>
        [code ?? '-', severity, `${start.line}:${start.character}`].join(' '),
      ),
    ]),
  );
}

test('the chapters are one document, each finding in its file', (t) => {
  const root = folderOf(t, {
    '.pandoc-ls.yaml': 'files: book/order.txt\n',
    'book/order.txt': 'a.md\nb.md\n',
    'book/a.md': 'See [x][y] and [x][z].\n',
    'book/b.md': '# B\n\n[z]: /z\n\n[z]: /again\n',
    'book/draft.md': OPEN_DIV,
  });
  assert.deepEqual(found(root, { open: ['book/draft.md'] }), {
    '.pandoc-ls.yaml': [],
    'book/order.txt': [],
    'book/a.md': ['undefined-reference 2 0:4'],
    'book/b.md': ['duplicate-link-reference 2 4:0'],
  });
});

test('a finding in the words of the lint, its places from the root', (t) => {
  const root = folderOf(t, {
    '.pandoc-ls.yaml': 'files: [book/a.md, book/b.md]\n',
    'book/a.md': '[z]: /z\n',
    'book/b.md': '[z]: /again\n',
  });
  const project = readProject(
    root,
    textsOver(() => undefined),
    [],
  );
  assert.ok(project);
  const [finding] = findingsIn(project).get(join(root, 'book/b.md')) ?? [];
  assert.equal(
    finding.message,
    'link reference [z] is defined again\nbook/a.md:1:1: [z]: /z\nLinks use the last definition.',
  );
  assert.equal(finding.source, 'pandoc-lint');
  assert.match(finding.codeDescription?.href ?? '', /#rules$/);
});

test('a finding over many lines is shown on its first', (t) => {
  const root = folderOf(t, {
    '.pandoc-ls.yaml': 'files: [a.md]\n',
    'a.md': `${OPEN_DIV}\nMore.\n`,
  });
  const readText = textsOver(() => undefined);
  const project = readProject(root, readText, []);
  assert.ok(project);
  const [{ range }] = findingsIn(project).get(join(root, 'a.md')) ?? [];
  assert.deepEqual([range.start.line, range.end.line], [0, 0]);
});

test('unsaved text stands in for what is on disk', (t) => {
  const root = folderOf(t, {
    '.pandoc-ls.yaml': 'files: [a.md, b.md]\n',
    'a.md': 'See [x][y].\n',
    'b.md': 'Text.\n',
  });
  assert.deepEqual(found(root)['a.md'], ['undefined-reference 2 0:4']);
  const unsaved = { 'b.md': 'Text.\n\n[y]: /y\n' };
  assert.deepEqual(found(root, { unsaved })['a.md'], []);
  rmSync(join(root, 'b.md'));
  assert.deepEqual(found(root, { unsaved })['a.md'], []);
});

test('a chapter in another letter case than the disk’s is not read', (t) => {
  const root = folderOf(t, {
    '.pandoc-ls.yaml': 'files: [Part/a.md, b.md]\n',
    'part/a.md': '[y]: /y\n',
    'b.md': 'See [x][y].\n',
  });
  assert.deepEqual(found(root), {
    '.pandoc-ls.yaml': ['- 1 0:8'],
    'b.md': ['undefined-reference 2 0:4'],
  });
  const readText = textsOver(() => undefined);
  const [{ mistakes }] = readProject(root, readText, [])?.own ?? [];
  assert.equal(
    mistakes[0].message,
    'cannot read Part/a.md: on disk this is part/a.md',
  );
});

test('with no `files`, each open file stands alone', (t) => {
  const root = folderOf(t, {
    '.pandoc-ls.yaml': '',
    'a.md': 'See [x][y].\n',
    'b.md': '[y]: /y\n',
    'c.md': OPEN_DIV,
  });
  assert.deepEqual(found(root, { open: ['a.md', 'b.md'] }), {
    '.pandoc-ls.yaml': [],
    'a.md': ['undefined-reference 2 0:4'],
    'b.md': [],
  });
});

test('a check has the severity given it, and is off or on by it', (t) => {
  const files = {
    'a.md': `---\ntitle: T\n---\n\nSee [x][y].\n\n${OPEN_DIV}`,
  };
  const plain = folderOf(t, { ...files, '.pandoc-ls.yaml': 'files: [a.md]\n' });
  assert.deepEqual(found(plain)['a.md'], [
    'undefined-reference 2 4:4',
    'unclosed-div 2 6:0',
  ]);
  const given = folderOf(t, {
    ...files,
    '.pandoc-ls.yaml':
      'files: [a.md]\ndiagnostics:\n  metadata-in-markdown: error\n  undefined-reference: hint\n  unclosed-div: off\n',
  });
  assert.deepEqual(found(given)['a.md'], [
    'metadata-in-markdown 1 0:0',
    'undefined-reference 4 4:4',
  ]);
});

test('a file left out has no findings, and is still read with the rest', (t) => {
  const config = 'files: [a.md, b.md, c.md]\nexclude: [b.md]\n';
  const off = '<!-- @pandoc-ls off -->\n\nSee [x][nope].\n\n[z]: /z\n';
  const root = folderOf(t, {
    '.pandoc-ls.yaml': config,
    'a.md': 'See [x][y] and [x][z].\n',
    'b.md': 'See [x][nope].\n\n[y]: /y\n',
    'c.md': off,
  });
  const { 'a.md': a, 'b.md': b, 'c.md': c } = found(root);
  assert.deepEqual([a, b, c], [[], [], []]);
});

test('a file left out that stops Pandoc says so, for the others’ sake', (t) => {
  for (const broken of [
    '---\na: [\n---\n\n<!-- @pandoc-ls off -->\n',
    '\\newcommand{\\x}{\\x}\n\nHas \\x in it.\n',
  ]) {
    const files = { 'a.md': broken, 'b.md': 'Text.\n' };
    const book = folderOf(t, {
      ...files,
      '.pandoc-ls.yaml': 'files: [a.md, b.md]\nexclude: [a.md]\n',
    });
    assert.equal(found(book)['a.md'].length, 1, broken);
    const alone = folderOf(t, {
      ...files,
      '.pandoc-ls.yaml': 'exclude: [a.md]\n',
    });
    assert.deepEqual(found(alone, { open: ['a.md'] })['a.md'], [], broken);
  }
});

test('a chapter or a list that can’t be read: where it is named', (t) => {
  const listed = folderOf(t, {
    '.pandoc-ls.yaml': 'files: order.txt\n',
    'order.txt': '# In order.\na.md\ngone.md\n',
    'a.md': OPEN_DIV,
  });
  assert.deepEqual(found(listed), {
    '.pandoc-ls.yaml': [],
    'order.txt': ['- 1 2:0'],
    'a.md': ['unclosed-div 2 0:0'],
  });
  const device = folderOf(t, { '.pandoc-ls.yaml': 'files: [/dev/null]\n' });
  assert.deepEqual(found(device), { '.pandoc-ls.yaml': ['- 1 0:8'] });
  const unlisted = folderOf(t, { '.pandoc-ls.yaml': 'files: gone.txt\n' });
  assert.deepEqual(found(unlisted), { '.pandoc-ls.yaml': ['- 1 0:7'] });
});

test('offsets are the editor’s: UTF-16, and no byte order mark', (t) => {
  const root = folderOf(t, {
    '.pandoc-ls.yaml': 'files: [a.md]\n',
    'a.md': '\ufeffA \u{1f600} [x][y].\r\n\r\nB [x][z].\r\n',
  });
  assert.deepEqual(found(root)['a.md'], [
    'undefined-reference 2 0:5',
    'undefined-reference 2 2:2',
  ]);
});

test('a file that is not UTF-8 is read as Pandoc reads it', (t) => {
  const root = folderOf(t, {
    '.pandoc-ls.yaml': 'files: [a.md]\n',
    'a.md': Buffer.from('Caf\xe9.\n', 'latin1'),
  });
  assert.deepEqual(found(root)['a.md'], ['not-utf8-encoded 2 0:3']);
  for (const [text, at] of [
    ['New. Caf\ufffd.\n', '0:8'],
    ['Caf\xe9.\n', '0:0'],
  ]) {
    const { 'a.md': open } = found(root, { unsaved: { 'a.md': text } });
    assert.deepEqual(open, [`not-utf8-encoded 2 ${at}`], text);
  }
});

test('a project’s root is the nearest folder with a config', (t) => {
  const root = folderOf(t, {
    '.pandoc-ls.yaml': '',
    'a/b/c.md': '',
    'a/d/.pandoc-ls.yaml': '',
    'a/d/e.md': '',
  });
  assert.equal(rootOf(join(root, 'a/b/c.md')), root);
  assert.equal(rootOf(join(root, 'a/d/e.md')), join(root, 'a/d'));
  assert.equal(rootOf(join(root, '../none.md')), null);
});

test('`exclude` takes a path, a folder or a glob', () => {
  for (const [path, pattern, is] of /** @type {const} */ ([
    ['README.md', 'README.md', true],
    ['docs/README.md', 'README.md', false],
    ['docs/README.md', '**/README.md', true],
    ['README.md', './README.md', true],
    ['drafts/a/b.md', 'drafts', true],
    ['drafts/a/b.md', 'drafts/', true],
    ['drafts/a/b.md', 'drafts/**', true],
    ['drafts/a/b.md', 'drafts/*.md', false],
    ['drafts2/a.md', 'drafts', false],
    ['drafts/a.md', './', true],
    ['notes [old].md', 'notes [old].md', true],
    ['notes [old]/a.md', 'notes [old]', true],
    ['../shared/a.md', '../shared', true],
    ['../shared/a.md', '**/a.md', true],
    ['.github/README.md', '**/README.md', true],
    ['.github/README.md', '.github/*.md', true],
    ['.github/README.md', 'github/*.md', false],
    ['.github/README.md', '{.github,docs}/**', true],
  ])) {
    const [isHidden] = hiddenIn([{ path, text: '' }], [pattern]);
    assert.equal(isHidden(0), is, `${pattern} ${path}`);
  }
});

test('a comment turns findings off, for the rest of the file', () => {
  for (const [text, is] of /** @type {const} */ ([
    ['<!-- @pandoc-ls off -->\n\nText.\n', true],
    ['<!--\nGenerated.\n\n@pandoc-ls off\n-->\n\nText.\n', true],
    ['> - Text. <!-- @pandoc-ls off -->\n\nText.\n', true],
    ['> <!--\n> @pandoc-ls off\n> -->\n\nText.\n', true],
    ['```{=html}\n<!-- @pandoc-ls off -->\n```\n', true],
    ['```html\n<!-- @pandoc-ls off -->\n```\n', false],
    ['`<!-- @pandoc-ls off -->`\n', false],
    ['@pandoc-ls off\n', false],
    ['<!-- Write @pandoc-ls off here. -->\n', false],
    ['<!-- @pandoc-ls offer -->\n', false],
  ])) {
    const [isHidden] = hiddenIn([{ path: 'a.md', text }], []);
    assert.equal(isHidden(text.length), is, text);
  }
});

test('findings are off from `off` to the next `on`', (t) => {
  const [off, on] = ['off', 'on'].map((s) => `<!-- @pandoc-ls ${s} -->\n\n`);
  const broken = 'See [x][y].\n\n';
  const root = folderOf(t, {
    '.pandoc-ls.yaml': 'files: [a.md, b.md]\n',
    'a.md': [
      on,
      broken,
      off,
      broken,
      off,
      broken,
      on,
      broken,
      off,
      broken,
    ].join(''),
    'b.md': broken,
  });
  assert.deepEqual(found(root), {
    '.pandoc-ls.yaml': [],
    'a.md': ['undefined-reference 2 2:4', 'undefined-reference 2 14:4'],
    'b.md': ['undefined-reference 2 0:4'],
  });
});

test('a finding that starts before `off` shows, though it runs past it', (t) => {
  const root = folderOf(t, {
    '.pandoc-ls.yaml': 'files: [a.md]\n',
    'a.md': '::: {.a}\n\n<!-- @pandoc-ls off -->\n\n::: {.b}\n\nText.\n',
  });
  assert.deepEqual(found(root)['a.md'], ['unclosed-div 2 0:0']);
});

test('`off` by a note that another chapter uses', (t) => {
  const root = folderOf(t, {
    '.pandoc-ls.yaml': 'files: [a.md, notes.md, c.md]\n',
    'a.md': 'Text.[^1]\n',
    'notes.md': '[^1]: A note.\n<!-- @pandoc-ls off -->\n\nSee [x][y].\n',
    'c.md': 'See [x][y].\n',
  });
  const { 'notes.md': notes, 'c.md': c } = found(root);
  assert.deepEqual([notes, c], [[], ['undefined-reference 2 0:4']]);
});
