// What a read logs: Pandoc's messages, in its order, each at Pandoc's
// position: `helpers/log.js`.

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { PandocParseError, readMarkdown } from '../src/index.js';
import { logsCompared } from './helpers/log.js';
import { pandocLog, TAB_STOPS } from './helpers/oracle.js';

const CASES = {
  'a link reference defined again': '[a]: /a\n[a]: /b\n\n[a]\n',
  'a link reference defined again alike': '[a]: /a\n[a]: /a\n\n[a]\n',
  'a link reference defined again, other attributes':
    '[a]: /a {.x}\n  [a]: /a {.y}\n',
  'a link reference defined again in a list item':
    '- x\n\n  [b]: /b\n  [b]: /c\n',
  'a link reference defined again in a block quote': '> [q]: /q\n> [q]: /r\n',
  'a note defined again': '[^n]: one\n\n[^n]: two\n\nText[^n].\n',
  'notes not used, by label': '[^b]: b\n\n[^a]: a\n\n[^c]: c\n\nUse[^c].\n',
  'a note defined in a list item, not used': '- x\n\n  [^i]: note\n',
  'a note used in a note': '[^a]: See[^b].\n\n[^b]: b\n\nText[^a].\n',
  'a link reference defined again in a note':
    'Text[^n].\n\n[^n]: x\n\n    [a]: /a\n    [a]: /b\n',
  'a div unclosed in a note': 'Text[^n].\n\n[^n]: one\n\n    ::: d\n    open\n',
  'an HTML div unclosed in a note': '[^n]:<div>\n\n',
  'an identifier given twice': '# One {#h}\n\n# Two {#h}\n',
  'an identifier given that one was made': '# H\n\n## Other {#h}\n',
  'identifiers made alike': '# H\n\n# H\n',
  'a setext heading identifier given twice': 'A {#x}\n===\n\nB {#x}\n---\n',
  'a div unclosed': '::: d\nopen\n',
  'divs unclosed, nested': '::: a\n::: b\ntext\n',
  'a div unclosed in a list item': '- ::: d\n  text\n\nafter\n',
  'an HTML div unclosed': '<div>\ntext\n',
  'a closed div': '::: d\ntext\n:::\n',
  'a macro defined again':
    '\\newcommand{\\a}{x}\n\\newcommand{\\a}{y}\n\\providecommand{\\a}{z}\n\\renewcommand{\\a}{w}\n',
  'an environment defined again':
    '\\newenvironment{e}{a}{b}\n\n\\newenvironment{e}{c}{d}\n',
  'a toggle not defined': 'Text \\iftoggle{zz}{a}{b} and more.\n',
  'a toggle defined':
    '\\newtoggle{t}\n\\toggletrue{t}\n\nText \\iftoggle{t}{a}{b}.\n',
  'unescaped symbols in raw TeX': 'A \\textbf{a & b # c ^ d} e.\n',
  'an enumerate marker skipped':
    '\\begin{enumerate}[zz]\n\\setcounter{enumi}{x}\n\\item a\n\\end{enumerate}\n',
  'raw TeX in a list item': '- \\newcommand{\\b}{x}\n- \\newcommand{\\b}{y}\n',
  "a macro defined in a link's text, read again":
    '[r]: /r\n\np [\\newcommand{\\a}{x}] and\n[\\newcommand{\\a}{x}](u) and [\\newcommand{\\a}{x}][r]\n',
  'a macro defined in nested brackets': 'p [[\\newcommand{\\a}{x}]]\n',
  "a macro defined in a span's text and an image's":
    'p [\\newcommand{\\a}{x}]{.a} ![\\newcommand{\\a}{x}](u)\n',
  'a macro defined again over a mixed underline':
    '\\newcommand{\\a}{x}\\newcommand{\\a}{y}\n=-\n',
  'a macro defined in brackets after an opening citation':
    '@a [\\newcommand{\\a}{x}\\a]\n\n  -@a [\\newcommand{\\b}{x}]\n\n \t[k]: /u\n [k]: /v\n',
  'tabs before': '-\t::: d\n\n\t\n[a]:\t/a\n[a]:\t/b {#x}\n\n\t# H {#x}\n',
};

for (const [name, text] of Object.entries(CASES)) {
  for (const tabStop of TAB_STOPS) {
    test(`${name} (tab stop ${tabStop})`, () => {
      const read = readMarkdown(text, { tabStop });
      const theirs = pandocLog(text, 'markdown', tabStop);
      assert.deepEqual(...logsCompared(text, tabStop, read, theirs));
    });
  }
}

// Keys given again fail Pandoc's read, which logs nothing then.
const FAILING = {
  'YAML keys given again': [
    '---  ',
    'title: a',
    'author:',
    '  - name: x',
    '    name: y',
    '"odd key": 1',
    '"odd key": 2',
    'b2: {c: 1, c: 2}',
    'title: b',
    '"it\'s": 1',
    '"it\'s": 2',
    '_9: 1',
    '_9: 2',
    'é1: 1',
    'é1: 2',
    '...',
    '',
    'Text',
    '',
  ].join('\n'),
  'YAML keys merged, then given again':
    '---\nbase: &b {k: 1, k: 2}\nm:\n  <<: *b\n  k: 2\n  k: 3\nn: *b\n---\n',
  'YAML keys given again, two blocks':
    '---\na: 1\na: 2\n---\n\n---\nb: 1\nb: 2\n---\n',
  'YAML keys given again in a block quote': '> ---\n> a: 1\n> a: 2\n> ---\n',
};

for (const [name, text] of Object.entries(FAILING)) {
  test(`${name} fails the read, as it does Pandoc's`, () => {
    assert.throws(() => pandocLog(text), /pandoc failed/);
    assert.throws(() => readMarkdown(text), PandocParseError);
  });
}

// Each message's span, as the source's text it covers.
/** @type {Record<string, [string, string[]]>} */
const SPANS = {
  'a link reference': ['  [a]: /a\n  [a]: /b "t"\n', ['[a]: /b "t"']],
  'a note': [
    '[^n]: one\n\n[^n]: two\n\n    more\n\nx[^n]',
    ['[^n]: two\n\n    more'],
  ],
  'an unused note': ['[^n]: one\n', ['[^n]: one']],
  'an identifier': ['# A {#a}\n\nB {#a}\n---\n', ['B {#a}\n---']],
  'a div': ['::: d\ntext\n', ['::: d\ntext\n']],
  'a macro': [
    '\\newcommand{\\a}{x}\n\\newcommand{\\a}{y}\n',
    ['\\newcommand{\\a}{y}'],
  ],
  'a toggle': ['A \\iftoggle{t}{a}{b} c\n', ['{t}{a}{b}', '{t}{a}{b}']],
  'in a list item': ['- x\n\n  [a]: /a\n  [a]: /b\n', ['[a]: /b']],
};

for (const [name, [text, expected]] of Object.entries(SPANS)) {
  test(`the span of ${name}`, () => {
    const { log } = readMarkdown(text);
    assert.deepEqual(
      log.map((m) => text.slice(m.start, m.end)),
      expected,
    );
  });
}

test('the log stays out of the JSON', () => {
  const doc = readMarkdown('::: d\n');
  assert.deepEqual(Object.keys(doc), ['pandoc-api-version', 'meta', 'blocks']);
  assert.equal(doc.log.length, 1);
});
