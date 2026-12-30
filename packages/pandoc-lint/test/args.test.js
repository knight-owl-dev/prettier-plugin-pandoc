// The command line: what each option asks for, and what is refused.

// @ts-nocheck

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { parse } from '../src/cli/args.js';
import { CliError } from '../src/cli/error.js';
import { formatJson, formatText } from '../src/index.js';

test('the defaults', () => {
  assert.deepEqual(parse(['a.md', 'b.md']), {
    paths: ['a.md', 'b.md'],
    shortcuts: [],
    treePath: undefined,
    print: formatText,
    strict: false,
    options: {
      info: false,
      noMetadata: false,
      tabStop: 4,
      attribute: undefined,
    },
  });
});

test('each option, among the files', () => {
  const flags = ['--strict', '--info', '--no-metadata', '--tab-stop=8'];
  const tree = ['--tree=t.json', '--tree-pos=k/pos'];
  const files = ['--shortcuts=s=1.yaml', 'a.md', '--shortcuts=t.yaml'];
  assert.deepEqual(
    parse([...flags, ...tree, ...files, '--format=json', '--', '-b.md']),
    {
      paths: ['a.md', '-b.md'],
      shortcuts: ['s=1.yaml', 't.yaml'],
      treePath: 't.json',
      print: formatJson,
      strict: true,
      options: { info: true, noMetadata: true, tabStop: 8, attribute: 'k/pos' },
    },
  );
});

/** @type {Record<string, [string[], RegExp]>} */
const REFUSED = {
  'no files': [['--strict'], /^no files given\nusage: /],
  'a tree of no manuscript': [
    ['--tree=t.json', '--shortcuts=s.yaml'],
    /^--tree needs a manuscript/,
  ],
  'an unknown option': [['--nope', 'a.md'], /'--nope'/],
  'an unknown format': [['--format=toString', 'a.md'], /^--format is one of/],
  'a tab stop of 0': [['--tab-stop=0', 'a.md'], /^--tab-stop is a whole/],
  'a value where none goes': [['--strict=1', 'a.md'], /--strict/],
  'no value': [['a.md', '--tab-stop'], /--tab-stop/],
  'a value after a space': [
    ['--tree', 'a.md', 'b.md'],
    /^--tree takes its value after =/,
  ],
  'an empty value': [['--shortcuts=', 'a.md'], /^--shortcuts needs a value/],
};

for (const [name, [argv, message]] of Object.entries(REFUSED)) {
  test(`refused: ${name}`, () => {
    assert.throws(
      () => parse(argv),
      (e) => e instanceof CliError && message.test(e.message),
    );
  });
}
