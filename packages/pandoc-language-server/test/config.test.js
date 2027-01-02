// What a config says, and each mistake in one at its place.

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { chaptersIn } from '../src/project/chapters.js';
import { readConfig } from '../src/project/config.js';

/**
 * The mistakes in a config: the text each is at, and what it says.
 *
 * @param {string} text
 * @returns {[string, string][]}
 */
const mistakesIn = (text) =>
  readConfig(text).mistakes.map(({ start, end, message }) => [
    text.slice(start, end),
    message,
  ]);

test('a config: the file that lists the chapters, and the rest', () => {
  const text =
    'files: publish.txt\nexclude:\n  - README.md\n  - "drafts/**"\ndiagnostics:\n  unclosed-div: error\n  undefined-note: off\n';
  const { files, exclude, diagnostics, mistakes } = readConfig(text);
  assert.deepEqual(files, { path: 'publish.txt', start: 7, end: 18 });
  assert.deepEqual(exclude, ['README.md', 'drafts/**']);
  assert.deepEqual(
    [...diagnostics],
    [
      ['unclosed-div', 'error'],
      ['undefined-note', 'off'],
    ],
  );
  assert.deepEqual(mistakes, []);
});

test('a config: the chapters themselves', () => {
  const { files } = readConfig('files:\n  - a.md\n  - b.md\n');
  assert.deepEqual(files, [
    { path: 'a.md', start: 11, end: 15 },
    { path: 'b.md', start: 20, end: 24 },
  ]);
});

test('a path that YAML reads as a number is as written', () => {
  const { files, exclude } = readConfig('files: [01, "02"]\nexclude: [1.10]\n');
  assert.ok(Array.isArray(files));
  assert.deepEqual(
    [files.map((f) => f.path), exclude],
    [['01', '02'], ['1.10']],
  );
});

test('an empty config, or a key with no value yet: nothing, and no mistake', () => {
  for (const text of ['', '# Soon.\n', 'files:\n', 'files:\nexclude:\n  -\n']) {
    const { files, exclude, diagnostics, mistakes } = readConfig(text);
    assert.equal(files, null, text);
    assert.deepEqual([exclude, [...diagnostics], mistakes], [[], [], []], text);
  }
});

test('what features to come read: no mistake', () => {
  const text =
    'library:\n  - symbols.md\nannotations:\n  - shortcuts.yaml\ndiagnostics:\n  unknown-class: information\n';
  assert.deepEqual(mistakesIn(text), []);
});

test('each mistake is at its place, and the rest is read', () => {
  const text =
    'file: a\nexclude: b\ndiagnostics:\n  unclosed-dv: error\n  unclosed-div: loud\n  undefined-note: hint\n';
  assert.deepEqual(mistakesIn(text), [
    [
      'file',
      "unknown key 'file': not one of files, exclude, diagnostics, library, annotations",
    ],
    ['exclude', "'exclude' is not a list of paths"],
    ['unclosed-dv', "unknown check 'unclosed-dv'"],
    ['loud', 'not a severity: one of error, warning, information, hint, off'],
  ]);
  assert.deepEqual(
    [...readConfig(text).diagnostics],
    [['undefined-note', 'hint']],
  );
});

test('a list with what is no path, and checks that are no map', () => {
  assert.deepEqual(mistakesIn('files:\n  - a.md\n  - b: c\n'), [
    ['b: c\n', 'not a path'],
  ]);
  const empty = 'exclude: [a.md, ""]\n';
  assert.deepEqual(mistakesIn(empty), [['""', 'not a path']]);
  assert.deepEqual(readConfig(empty).exclude, ['a.md']);
  assert.deepEqual(mistakesIn('diagnostics: off\n'), [
    ['diagnostics', "'diagnostics' is not a map of checks"],
  ]);
});

test('`files` that names Markdown: a mistake, and no list', () => {
  const [[at, message]] = mistakesIn('files: book/a.md\n');
  assert.equal(at, 'book/a.md');
  assert.match(message, /is Markdown\n.*\[book\/a\.md\]/);
  assert.deepEqual(readConfig('files: book/a.md\n').files, []);
});

test('a config that is no YAML, or no map: nothing is checked', () => {
  for (const text of ['files: [a.md\n', '- a.md\n', 'files: a\nfiles: b\n']) {
    const { files, mistakes } = readConfig(text);
    assert.deepEqual(files, [], text);
    assert.equal(mistakes.length, 1, text);
  }
});

test('a list of chapters: blank lines and comments skipped, spaces aside', () => {
  const text = '# Order.\r\n\r\n  a.md  \r\n  # b.md\nc d.md';
  const named = chaptersIn(text);
  assert.deepEqual(
    named.map(({ path }) => path),
    ['a.md', 'c d.md'],
  );
  for (const { path, start, end } of named) {
    assert.equal(text.slice(start, end), path);
  }
});
