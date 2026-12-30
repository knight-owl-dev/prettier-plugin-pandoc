// Misreads: a block a paragraph swallows, found where Pandoc reads the line
// as text and the fix, a blank line before it, makes Pandoc read otherwise;
// a closing fence whose length pairs it with another opener than Pandoc's.

// @ts-nocheck

import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  pandocAst,
  TAB_STOPS,
} from '../../pandoc-parser/test/helpers/oracle.js';
import { lint } from '../src/index.js';

// Each: the text, the problem at each line it reports, the text fixed,
// and the marker the first's remedy escapes.
/** @type {Record<string, [string, Record<number, string>, string, string]>} */
const SWALLOWED = {
  'a div fence after text': [
    'Some text\n::: d\nx\n:::\n',
    { 2: 'div fence is read as paragraph text' },
    'Some text\n\n::: d\nx\n:::\n',
    '\\:::',
  ],
  'a div fence after text in a div': [
    '::: top\nSome text\n::: nested\nx\n:::\n:::\n',
    { 3: 'div fence is read as paragraph text' },
    '::: top\nSome text\n\n::: nested\nx\n:::\n:::\n',
    '\\:::',
  ],
  'a div fence in a list item': [
    '- item\n  ::: d\n  x\n  :::\n',
    { 2: 'div fence is read as paragraph text' },
    '- item\n\n  ::: d\n  x\n  :::\n',
    '\\:::',
  ],
  'a div fence in a quote': [
    '> quote\n> ::: d\n> x\n> :::\n',
    { 2: 'div fence is read as paragraph text' },
    '> quote\n>\n> ::: d\n> x\n> :::\n',
    '\\:::',
  ],
  'a tilde fence': [
    'Text\n~~~ {.js}\ncode\n~~~\n',
    { 2: 'code fence is read as paragraph text' },
    'Text\n\n~~~ {.js}\ncode\n~~~\n',
    '\\~\\~\\~',
  ],
  'a heading': [
    'Text\n# Heading\n',
    { 2: 'heading is read as paragraph text' },
    'Text\n\n# Heading\n',
    '\\#',
  ],
  'a block quote': [
    'Text\n> quote\n',
    { 2: 'block quote is read as paragraph text' },
    'Text\n\n> quote\n',
    '\\>',
  ],
  'a list': [
    'Text\n- a\n- b\n',
    {
      2: 'list is read as paragraph text',
      3: 'list is read as paragraph text',
    },
    'Text\n\n- a\n- b\n',
    '\\-',
  ],
  'an ordered list': [
    'Text\n1. a\n',
    { 2: 'list is read as paragraph text' },
    'Text\n\n1. a\n',
    '1\\.',
  ],
};

// Each: text where nothing is swallowed.
const SILENT = {
  'a fence after a fence': '::: top\n::: nested\nx\n:::\n:::\n',
  'an escaped heading': 'Text\n\\# not a heading\n',
  'an indented line': 'Text\n    indented\n',
  'a heading inside code': 'Text `a\n# b` c\n',
  'a heading inside emphasis': 'Text *a\n# b* c\n',
  "a heading inside a lone image's alt text": '![a\n# b](x.png)\n',
  "a div fence inside a lone image's alt text": '![a\n::: b](x.png)\n',
  "a list inside a lone image's alt text": '![a\n- b](x.png)\n',
  'no space after the hash': 'Text\n#hashtag\n',
  'a blank line before': 'Text\n\n# Heading\n',
  'a backtick fence, which ends a paragraph': 'Text\n```\ncode\n```\n',
};

/**
 * What is said of each block a paragraph swallows, by the line it is on.
 *
 * @param {string} text
 * @param {number} tabStop
 * @returns {Record<number, string>}
 */
const problems = (text, tabStop) =>
  Object.fromEntries(
    lint([{ path: 'a.md', text }], { tabStop })
      .filter((d) => d.rule === 'block-in-paragraph')
      .map((d) => [d.line, d.callouts.problem]),
  );

for (const [name, [text, expected, fixed, marker]] of Object.entries(
  SWALLOWED,
)) {
  for (const tabStop of TAB_STOPS) {
    test(`${name} (tab stop ${tabStop})`, () => {
      assert.deepEqual(problems(text, tabStop), expected);
      const [d] = lint([{ path: 'a.md', text }], { tabStop });
      assert.ok(d.callouts.remedy?.endsWith(`write ${marker} instead.`));
      assert.notDeepEqual(pandocAst(text, tabStop), pandocAst(fixed, tabStop));
      assert.deepEqual(problems(fixed, tabStop), {});
    });
  }
}

for (const [name, text] of Object.entries(SILENT)) {
  for (const tabStop of TAB_STOPS) {
    test(`silent: ${name} (tab stop ${tabStop})`, () => {
      assert.deepEqual(problems(text, tabStop), {});
    });
  }
}

// Each: what a paragraph swallows, and the marker its remedy escapes,
// which leaves its line text, as written, even after a blank line.
/** @type {Record<string, [string, string]>} */
const ESCAPES = {
  'a div fence': ['::: aside\nx\n:::', '\\:::'],
  'a div fence, its attributes attached': [':::{#id .a}\nx\n:::', '\\:::'],
  'a tilde fence': ['~~~ {.js}\ncode\n~~~', '\\~\\~\\~'],
  'a heading': ['## Heading', '\\##'],
  'a block quote, its text attached': ['>quote', '\\>'],
  'a dash': ['- item', '\\-'],
  'an asterisk': ['* item', '\\*'],
  'a plus': ['+ item', '\\+'],
  'a year': ['1984. A reissue', '1984\\.'],
  'a letter': ['a) item', 'a\\)'],
  'a roman numeral': ['iv. item', 'iv\\.'],
  'a number in parentheses': ['(1) item', '(1\\)'],
  'a hash': ['#. item', '#\\.'],
  'an example': ['(@) item', '(@\\)'],
};

/**
 * Inlines as the text they read: any but a word or space by its name.
 *
 * @param {{t: string, c?: unknown}[]} inlines
 * @returns {string}
 */
const plain = (inlines) =>
  inlines
    .map((i) => (i.t === 'Str' ? i.c : i.t === 'Space' ? ' ' : `<${i.t}>`))
    .join('');

for (const [name, [after, marker]] of Object.entries(ESCAPES)) {
  test(`the remedy's escape: ${name}`, () => {
    const [d] = lint([{ path: 'a.md', text: `Text\n${after}\n` }]);
    assert.equal(d.rule, 'block-in-paragraph');
    assert.ok(d.callouts.remedy?.endsWith(`write ${marker} instead.`));
    const [line] = after.split('\n');
    const unescaped = marker.replaceAll('\\', '');
    const { blocks } = pandocAst(
      `Text\n\n${marker}${line.slice(unescaped.length)}\n`,
    );
    assert.deepEqual(
      blocks.map((b) => b.t),
      ['Para', 'Para'],
    );
    assert.equal(plain(blocks[1].c), line);
  });
}

test('a tab-indented heading in a list item, by tab stop', () => {
  // At 8 the item's text sits 6 columns in: a blank line would make the
  // heading code, so nothing it swallows is a heading.
  const text = '-\titem\n\t# Heading\n';
  assert.deepEqual(problems(text, 4), {
    2: 'heading is read as paragraph text',
  });
  assert.deepEqual(problems(text, 8), {});
});

// Each: text, and the lines of the closers reported.
/** @type {Record<string, [string, number[]]>} */
const FENCES = {
  'a closer shorter than its opener': [
    ':::: top\n::: a\nx\n::::\n:::\n',
    [4, 5],
  ],
  'matched lengths': [':::: top\n::: a\nx\n:::\n::::\n', []],
  'one length throughout': ['::: top\n::: a\nx\n:::\n:::\n', []],
  'one div': [':::: top\nx\n:::\n', []],
  'an outer div unclosed': [':::: top\n::: a\nx\n:::\n', []],
};

for (const [name, [text, lines]] of Object.entries(FENCES)) {
  test(`fence lengths: ${name}`, () => {
    const found = lint([{ path: 'a.md', text }])
      .filter((d) => d.rule === 'div-fence-length')
      .map((d) => d.line);
    assert.deepEqual(found, lines);
  });
}
