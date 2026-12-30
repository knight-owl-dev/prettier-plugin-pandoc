// Metadata in Markdown, read as Pandoc reads it: the title block, and YAML
// blocks decoded as yamlet decodes them, their values read again.

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { PandocParseError, readMarkdown, withoutSpans } from '../src/index.js';
import { pandocAst, TAB_STOPS } from './helpers/oracle.js';
import { assertNested } from './helpers/spans.js';

/**
 * Where decoding YAML fails, and why.
 *
 * @typedef {{line: number, column: number, message: string}} Failure
 */

/**
 * A document whose YAML block is `body`.
 *
 * @param {string} body
 * @returns {string}
 */
const yaml = (body) => `---\n${body}\n...\n\nBody.`;

/**
 * Aliases to aliases, ten each, `depth` deep.
 *
 * @param {number} depth
 * @returns {string}
 */
const laughs = (depth) => {
  const list = (x) => `[${Array(10).fill(x).join(', ')}]`;
  const lines = Array.from({ length: depth }, (_, i) => {
    return `l${i + 1}: &l${i + 1} ${list(`*l${i}`)}`;
  });
  return [`l0: &l0 ${list('lol')}`, ...lines].join('\n');
};

const CASES = {
  'a title block':
    '% The *Title*\n% A. One; B. Two\n  C. Three\n% 2024\n\nBody.',
  'a title block, title and date': '% Title\n%\n% Date\n\nBody.',
  'a title on two lines': '% A long\n  title\n\nBody.',
  'a percent sign later': 'Body.\n\n% not a title',
  booleans: yaml(
    'a: yes\nb: No\nc: ON\nd: y\ne: N\nf: off\ng: True\nh: TRUE\ni: tRue',
  ),
  nulls: yaml('a: null\nb: Null\nc: ~\nd:\ne: NULL'),
  numbers: yaml(
    'a: 1\nb: 1.0\nc: 1.50\nd: 0.05\ne: 1e-3\nf: -2\ng: +3\nh: 0x1F\ni: 0o17\nj: 12345678.5\nk: 1e30\nl: .5\nm: 1_000\nn: 190:20:30\no: 5.\np: 1e1000\nq: -1e-1000\nr: 0e5000',
  ),
  'numbers YAML 1.2 reads as text': yaml(
    'a: -0x1F\nb: +0o7\nc: 0X1F\nd: 0b101\ne: 1e\nf: .\ng: 1.2.3',
  ),
  'infinities, NaN and zeros': yaml(
    'a: .inf\nb: -.Inf\nc: +.INF\nd: .nan\ne: .NaN\nf: -.nan\ng: -0.0\nh: 0.0\ni: -0\nj: .0e5',
  ),
  'quoted, tagged and block scalars': yaml(
    'a: "yes"\nb: \'1\'\nc: !!str true\nd: >\n  true\ne: |-\n  true\nf: |\n  line one\n\n  line two\ng: !!int 5',
  ),
  'tags of the core schema and others': yaml(
    'a: !!int "12"\nb: !!float 1\nc: !!bool "true"\nd: !!null ""\ne: !foo 12\nf: ! 12\ng: !!binary aGk=\nh: !foo [b]\ni: !foo {j: 1}\nk: !!map {l: 1}\nm: !<tag:yaml.org,2002:str> 1e1001\nn: !!set {x, y}\no: !!omap [{x: 1}]\np: !!timestamp 2024-01-01',
  ),
  'merge keys as ordinary keys, and hidden keys': yaml(
    'base: &b {x: 1, y: 2}\nm:\n  <<: *b\n  y: 3\nl:\n  <<: [{p: 1}, {p: 2, q: 3}]\nhidden_: x',
  ),
  'aliases within the limit': yaml(laughs(3)),
  aliases: yaml(
    'a: &x [b, &y {c: d}]\ne: *x\nf: *y\ng: &x z\nh: *x\ni: &n [&n m, *n]',
  ),
  'nested values': yaml(
    'list: [a, "*b*", [c]]\nmap:\n  k: v\n  n:\n    - 1\n    - two',
  ),
  'values read as Markdown': yaml(
    'title: A *title* with `code`\nmulti: a long\n  plain value\nnote: Text[^1]\nlink: "[x](u)"',
  ).replace('Body.', 'Body.\n\n[^1]: The note.'),
  'control characters in quotes, and a next line anywhere': yaml(
    'a: "\x7f\x80\ufeff\uffff"\nb: \'\x93c\x94\'\n? "\x9f"\n: d\ne: f\x85g # \x85',
  ),
  'an escaped pair of surrogates, and a backslash before a u': yaml(
    'a: "\\ud83d\\uDE00 \\\\ud800"\nb: \'\\ud800\'\nc: \\ud800',
  ),
  'a byte order mark before comments alone': yaml(
    '\ufeff# a\u2028\n\n\ufeff\ufeff # b\n\ufeff',
  ),
  'missing keys': yaml(
    'a:\n  &a : 1\nb:\n\n  !t &b : 2\nc:\n  - : 3\n  - &c : 4\nd:\n  e: 5\n  &d : 6\nf: &e\n  : 7\n&f : 8',
  ),
  'explicit keys': yaml(
    '? "a"\n: 1\n? b\n  c\n\n# note\n: 2\n? &d "d" # note\n:\n  ? \'e\'\n  :\n    3\n? "f"\n? "g"\nh: 4\n\u00a0: x\n?\n: 5\n"i" : 6',
  ),
  'blocks later in the document':
    'First.\n\n---\na: 1\n---\n\nMiddle.\n\n---\na: 2\nb: 3\n...\n\nEnd.',
  'a title block and YAML':
    '% Title\n% Author\n\n---\nauthor: Other\n...\n\nBody.',
  'comments only': '---\n# just a comment\n...\n\nBody.',
  'a rule, not a block': '---\n\nBody.\n\n---\n',
  'a list, not metadata': '---\n- a\n- b\n---\n\nBody.',
  'a root folded scalar at column 0, not metadata': '---\n>\nx\n---\n\nBody.',
  'a root literal scalar at column 0, not metadata':
    '---\n|\n\nx\n---\n\nBody.',
  'a root scalar at column 0 in a list item': '+ ---\n>\n  }\n  ---\n',
  'a root block scalar indented a column': '---\n>\n x\n---\n\nBody.',
  'keys of one text': yaml('1: x\nb: {~: p, "~": q}\n"1": y'),
  'flow collections closed further in': yaml(
    'a: [\n b,\n ]\nc:\n  d: {e: 1,\n   f: 2\n   }',
  ),
};

for (const [name, text] of Object.entries(CASES)) {
  for (const tabStop of TAB_STOPS) {
    test(`${name}: Pandoc's AST (tab stop ${tabStop})`, () => {
      assert.deepEqual(
        withoutSpans(readMarkdown(text, { tabStop })),
        pandocAst(text, tabStop),
      );
    });
  }
  test(`${name}: spans in order, each within its parent's`, () => {
    assertNested(readMarkdown(text).blocks, 0, text.length, 'document');
  });
}

// `deepEqual` takes keys in any order.
test("metadata in the order of Pandoc's", () => {
  const texts = [
    yaml('title: T\nb:\n  z: 1\n  a: 2\n  m: 3\na: 1\nb_: x\nauthor: A'),
    yaml('1.5: x\nb: y\n"1.5": z'),
    '% T\n% A\n% D\n\nBody.',
    '% T\n\n---\nz: 1\ntitle: U\na: 2\n---\n\n---\nb: 1\nz: 3\n---\n',
  ];
  const order = (ast) => JSON.stringify(ast.meta);
  for (const text of texts) {
    const read = withoutSpans(readMarkdown(text));
    assert.equal(order(read), order(pandocAst(text)));
  }
});

test("an unclosed flow sequence fails the read, as it does Pandoc's", () => {
  const text = '---\na: [b\n...\n\nBody.';
  assert.throws(() => pandocAst(text), /pandoc failed/);
  assert.throws(() => readMarkdown(text), PandocParseError);
});

/**
 * Pandoc's first error decoding YAML: its line and column, and the message
 * after them.
 *
 * @param {string} text
 * @returns {Failure}
 */
function pandocFailure(text) {
  try {
    pandocAst(text);
  } catch (e) {
    const at = /Error parsing YAML metadata at .*\n.*?:(\d+):(\d+): (.*)$/m;
    const m = at.exec(/** @type {Error} */ (e).message);
    if (m) return { line: Number(m[1]), column: Number(m[2]), message: m[3] };
    throw e;
  }
  assert.fail('Pandoc reads it');
}

/**
 * The port's alike, from where its span starts.
 *
 * @param {string} text
 * @returns {Failure}
 */
function failure(text) {
  try {
    readMarkdown(text);
  } catch (e) {
    if (!(e instanceof PandocParseError)) throw e;
    const before = text.slice(0, e.start);
    return {
      line: before.split('\n').length,
      column: e.start - before.lastIndexOf('\n'),
      message: e.message.replace(/^Error parsing YAML metadata: /, ''),
    };
  }
  assert.fail('the port reads it');
}

// Documents yamlet fails: each the first failure, as Pandoc reports it.
const DECODING = {
  'aliases past the limit': laughs(4),
  'a key given again': 'a: 1\nb: 2\na: 3',
  'a key given again, nested':
    'title: a\nauthor:\n  - name: x\n    name: y\ntitle: b',
  'keys of one value': 'a: 1\n0x10: x\n16: y',
  'keys of one float': '1.0: a\n1.00: b',
  'keys of NaN': '.nan: a\n.NaN: b',
  'keys of null': '~: a\nnull: b',
  'empty keys': ': a\n: b',
  'collection keys of one value': '? [a]\n: 1\n? [a]\n: 2',
  'an alias key of the same value': '&a a: b\n*a : c',
  'a merge key given again': '<<: {x: 1}\n<<: {y: 2}',
  'a collection key, then keys of one text': '[a]: z\n1: x\n"1": y',
  'an alias key of a mapping': 'a: &x {b: 1}\n*x : 2',
  "a value failing before its mapping's key given again": 'a: 1\na: !!int x',
  'an undefined alias': 'a: *nope',
  'an alias in what it names': 'a: &a [b, *a]',
  'an invalid integer': 'a: !!int abc',
  'an empty integer': 'a: !!int\nb: 1',
  'a YAML 1.1 boolean': 'a: &x !!bool yes',
  'an invalid float': 'a: !!float x',
  'a sequence tag on a scalar': 'a: !!seq x',
  'a scalar tag on a sequence': 'a: !!str [b]',
  'a mapping tag on a sequence': 'a: !!map [b]',
  'an exponent too large': 'a: 1e1001',
  'an exponent too small': 'a: -0.001e-999',
  'an exponent too large, tagged': 'a: !!float 1e1001',
  'a path of keys quoted': '"a.b":\n  "c d": !!int x\n"?e":\n  é: [1]',
  'a path of a key escaped': '"a\\tb": !!int x',
  'a path through an alias key': 'a: &k b\n*k :\n  c: !!int x',
  'a mapping closed too far left': 'c: {x: 1\n}',
  'a sequence closed too far left': 'a:\n  - [b,\n  ]',
  'an explicit key closed too far left': '? [a,\n]\n: b',
  'a failure in the second document': 'a: 1\n--- *x',
  'an explicit key that is a mapping of no key': '? # c\n  : v',
  'one after a blank line': 'a: 1\n\n? : v',
  'one with a tag': 'a: 1\n\n? !t : v',
  'one after a failure to decode': '[c]: a\n?\n  : v',
  'one before a failure to parse': '?\n  : v\na: [b,\n]',
  "a key's colon after spaces": 'a: 1\nk  \n : v',
  "a flow key's colon after a comment": 'a: 1\n[k] # c\n : v',
  "an explicit key's alias against its colon": 'a: &k x\n? *k: v',
  'a tag for no key, further in': 'a: {b: c}\n !t : v',
  'a sequence closed too far left, before a key with no colon':
    'a: [b,\n]\n? "k"x\n: v',
  'a C1 control after an explicit key': '? "k"\x80\n: v',
  'a byte order mark before a nested explicit key': 'a:\n  \ufeff? "k"\n  : v',
  'a byte order mark before its indentation': 'a:\n\ufeff  ? "k"\n  : v',
  'a byte order mark before a key with no colon': '\ufeffa: 1\nk\n  : v',
  'a byte order mark after an explicit key': '? "k"\ufeff\n: v',
  'a byte order mark after a quoted key': '"k"\ufeff: v',
  "a key's colon on the next line": 'a: 1\nk\n : v',
  "a key's colon after a comment": 'a: 1\nk # c\n  : v',
  'a C0 control, even quoted, before all else': '"a\x7f": [\nb: "\x01"',
  'a delete': 'a: x\x7fy',
  'a C1 control in a plain scalar': 'a: \x93b\x94',
  'a C1 control in a comment': 'a: b # c\x80',
  'a C1 control in a tag': 'a: !x\x80 "1"',
  'a C1 control in a block scalar': 'a: |\n  b\x9f',
  'a C1 control in a key': 'a: 1\nb\x80: 2',
  'a C1 control after a quoted scalar': 'a: "\x80"\x80',
  'a C1 control after a quoted one': '- "\x80"\n- b\x80',
  'a C1 control before an undefined alias': 'a: b\x80\nc: *x',
  'a noncharacter': 'a: b\uffff',
  'a byte order mark in a comment, after a line separator': '# a\u2028\ufeffb',
  'a byte order mark in a plain scalar': 'a: x\ufeff\x80',
  'an escaped high surrogate alone': 'a: "x\\\\\\ud83dy"',
  'an escaped low surrogate alone': 'a: 1\nb: ["\\ud83d\\ude00\\ude00"]',
  'two escaped high surrogates': 'a: "\\ud83d\\ud83d\\ude00"',
  'an escaped surrogate of eight digits': 'a: "\\U0000D8FF"',
  'an escaped pair of surrogates, one of eight digits':
    'a: "\\ud83d\\U0000de00"',
  'an escaped surrogate in a key, before an undefined alias': '"k\\udfff": *x',
  'an escaped surrogate before a control in a comment': 'a: "\\ud800" # \x80',
};

for (const [name, body] of Object.entries(DECODING)) {
  test(`${name}: Pandoc's failure`, () => {
    const text = `Text.\n\n---\n${body}\n...\n`;
    assert.deepEqual(failure(text), pandocFailure(text));
  });
}

// What the `yaml` package takes after a mapping's key, and yamlet doesn't:
// where Pandoc's error is, in the port's own words.
const CONTENT = 'unexpected content after a key';
const AFTER_KEY = {
  'text against its quote': ['a: 1\n? "k"x\n: v', CONTENT],
  'text after a space': ["? 'k' x\n: v", CONTENT],
  'text alone': ['? "k"x', CONTENT],
  'an implicit key': ['? "k"x: v', CONTENT],
  'another scalar, anchored': ['? "k" &a "j"\n: v', CONTENT],
  'a sequence': ['? "k" [a]\n: v', CONTENT],
  'a line further in, after a comment': ['? "k" # c\n\n  x\n: v', CONTENT],
  'a mapping, anchored': ['? "k" &a j: 1\n: v', CONTENT],
  'a mapping further in, with a tag': ['? "k"\n  !t j: 1\n: v', CONTENT],
  'its colon against the value': ['? "k":v', "expected a space after ':'"],
  'its colon further in, against the value': ['? "k"\n  :v', CONTENT],
  'its colon after a space, against the value': [
    '? "k" :v',
    "expected a space after ':'",
  ],
  'text after an alias': ['a: &a k\n? *a x\n: v', CONTENT],
  'text after a flow sequence': ['? [a]\n  x\n: v', CONTENT],
  'text less indented than a block scalar': ['? |\n  k\n x\n: v', CONTENT],
  'text, in a nested mapping before another': [
    'a:\n  ? "k"x\n  : v\n? "j"y\n: w',
    CONTENT,
  ],
  'text in a nested mapping': ['- a:\n    ? "k"x\n    : v', CONTENT],
  'its colon further in': ['? "k"\n : v', "unexpected ':'"],
  'a colon of no key further in': ['? k\n: a\n  :\n  - v', "unexpected ':'"],
  'a second colon after a flow sequence': ['a: [b, c]: d', "unexpected ':'"],
  'a second colon after a flow mapping': ['a: {b: c}: d', "unexpected ':'"],
  "a block scalar's colon further in": ['? |\n  k\n : v', "unexpected ':'"],
};

for (const [name, [body, message]] of Object.entries(AFTER_KEY)) {
  test(`after a key, ${name}: where Pandoc's failure is`, () => {
    const text = `Text.\n\n---\n${body}\n...\n`;
    const { line, column } = pandocFailure(text);
    assert.deepEqual(failure(text), { line, column, message });
  });
}

// In a container, Pandoc's column is the YAML's.
test("a key given again in a block quote: Pandoc's line and message", () => {
  const text = '> ---\n> a: 1\n> a: 2\n> ---\n';
  const { column, ...ours } = failure(text);
  const { column: _, ...theirs } = pandocFailure(text);
  assert.deepEqual(ours, theirs);
  assert.equal(column, 3);
});

// Where a parse error spans in the source: what fails, through a
// container's prefixes and a tab.
const FAILING = {
  'an unclosed flow sequence': ['---\na: [b\n...\n\nBody.', '...'],
  'an unknown alias in a quote': ['> ---\n> a: *x\n> ---\n', '*x'],
  'after a tab in a list item': ['+ ---\n\ta: [b\n  ---\n', '---\n'],
};

test('a parse error in a value read again spans its block', () => {
  const text = 'Text.\n\n---\na: |\n  ---\n  b: *x\n  ---\n---\n';
  assert.throws(
    () => readMarkdown(text),
    (e) =>
      e instanceof PandocParseError &&
      e.start === text.indexOf('---') &&
      e.end === e.start,
  );
});

for (const [name, [text, at]] of Object.entries(FAILING)) {
  test(`a parse error spans what fails: ${name}`, () => {
    assert.throws(
      () => readMarkdown(text),
      (e) => e instanceof PandocParseError && e.start === text.lastIndexOf(at),
    );
  });
}

test('spans: a title spans its text after the percent sign', () => {
  const text = '% The Title\n\nBody.';
  const { meta } = readMarkdown(text);
  const [first] = meta.title.c;
  assert.equal(text.slice(first.start, first.end), 'The');
});
