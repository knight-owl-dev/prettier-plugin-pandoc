// Misreads: a block a paragraph swallows, found where Pandoc reads the line
// as text and the fix, a blank line before it, makes Pandoc read otherwise;
// a div's opening line read as text or as another class, where Pandoc reads
// the line the remedy gives as the div meant; a closing fence whose length pairs it with another opener than Pandoc's.

import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  pandocAst,
  TAB_STOPS,
} from '../../pandoc-parser/test/helpers/oracle.js';
import { lint, lintSnippet } from '../src/index.js';

// Each: the text, the problem at each line it reports, the text fixed,
// and the marker the first's remedy escapes.
/** @type {Record<string, [string, Record<number, string>, string, string]>} */
const SWALLOWED = {
  'a div whose braces run over two lines': [
    'Text\n::: {.a b=c\nd=e}\nx\n:::\n',
    { 2: 'div fence is read as paragraph text' },
    'Text\n\n::: {.a b=c\nd=e}\nx\n:::\n',
    '\\:::',
  ],
  'a div whose value runs over two lines': [
    'Text\n::: {.a b="c\n> d"}\nx\n:::\n',
    { 2: 'div fence is read as paragraph text' },
    'Text\n\n::: {.a b="c\n> d"}\nx\n:::\n',
    '\\:::',
  ],
  'a div whose braces run over two lines, then colons': [
    'Text\n::: {.a b=c\n#d} :::\nx\n:::\n',
    { 2: 'div fence is read as paragraph text' },
    'Text\n\n::: {.a b=c\n#d} :::\nx\n:::\n',
    '\\:::',
  ],
  'braces over two lines in a list': [
    '- Text\n  ::: {.a b=c\n  d=e}\n  x\n  :::\n',
    { 2: 'div fence is read as paragraph text' },
    '- Text\n\n  ::: {.a b=c\n  d=e}\n  x\n  :::\n',
    '\\:::',
  ],
  'braces over two lines in a quote': [
    '> Text\n> ::: {.a b=c\n> d=e}\n> x\n> :::\n',
    { 2: 'div fence is read as paragraph text' },
    '> Text\n>\n> ::: {.a b=c\n> d=e}\n> x\n> :::\n',
    '\\:::',
  ],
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
  'braces over lines, then an HTML tag':
    'Text\n::: {.a b=c\nd=e} <div>\nx\n</div>\n',
  'braces over lines that a heading underline is in':
    'Text\n::: {note: see below\n---\nx}\n',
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

/** @typedef {[string, string[], [string, string][]]} Attr */

// Each: an opening line Pandoc reads as text, the one the remedy gives, and
// the attributes Pandoc reads from that.
/** @type {Record<string, [string, string, Attr]>} */
const AS_TEXT = {
  'attributes after a word': [
    '::: align {style=right}',
    '::: {.align style=right}',
    ['', ['align'], [['style', 'right']]],
  ],
  'attributes without braces': [
    '::: align style="far right"',
    '::: {.align style="far right"}',
    ['', ['align'], [['style', 'far right']]],
  ],
  'classes without braces': [
    '::: .a .b #c',
    '::: {.a .b #c}',
    ['c', ['a', 'b'], []],
  ],
  'two pairs of braces, and colons after': [
    '::::{.a}{b=c} ::::',
    ':::: {.a b=c}',
    ['', ['a'], [['b', 'c']]],
  ],
  'braces never closed': [
    '::: {.a b=c',
    '::: {.a b=c}',
    ['', ['a'], [['b', 'c']]],
  ],
  'a class no dot can write': [
    '::: {.2col b=c}',
    '::: {class=2col b=c}',
    ['', ['2col'], [['b', 'c']]],
  ],
  'a word and a spaced equals sign in braces': [
    '::: {.note warning title = "x"}',
    '::: {.note .warning title="x"}',
    ['', ['note', 'warning'], [['title', 'x']]],
  ],
  'commas between attributes': [
    '::: {.note, .warning, a=b, c=d}',
    '::: {.note .warning a=b c=d}',
    [
      '',
      ['note', 'warning'],
      [
        ['a', 'b'],
        ['c', 'd'],
      ],
    ],
  ],
  'colons against a pair': [
    '::: a b=c:::',
    '::: {.a b=c}',
    ['', ['a'], [['b', 'c']]],
  ],
  'quotes Pandoc takes as text': [
    '::: a {b=“it’s c” d=„e f“ g=«h i»}',
    '::: {.a b="it’s c" d="e f" g="h i"}',
    [
      '',
      ['a'],
      [
        ['b', 'it’s c'],
        ['d', 'e f'],
        ['g', 'h i'],
      ],
    ],
  ],
  'a value of two words, and one after a space': [
    '::: a {b=c d e= 50%}',
    '::: {.a b="c d" e=50%}',
    [
      '',
      ['a'],
      [
        ['b', 'c d'],
        ['e', '50%'],
      ],
    ],
  ],
  'an empty value, then a class': [
    '::: a {b= .c d=\\ e}',
    '::: {.a b= .c d=\\ e}',
    [
      '',
      ['a', 'c'],
      [
        ['b', ''],
        ['d', ' e'],
      ],
    ],
  ],
  'escaped quotes, an apostrophe and a dash': [
    '::: a {b="\\"c\\"" d=it\'s -}',
    '::: {.a b="\\"c\\"" d=it\'s -}',
    [
      '',
      ['a', 'unnumbered'],
      [
        ['b', '"c"'],
        ['d', "it's"],
      ],
    ],
  ],
  'text after braces, and a closing fence': [
    '::: {.note} Title :::',
    '::: {.note}',
    ['', ['note'], []],
  ],
  'an identifier no hash can write': [
    '::: {#fig:a/b .c}',
    '::: {id=fig:a/b .c}',
    ['fig:a/b', ['c'], []],
  ],
  'text after braces': [
    '::: {.note} A *title*',
    '::: {.note}',
    ['', ['note'], []],
  ],
  'text after braces, with braces and colons of its own': [
    '::: {.note a="{b} c"} Title [x]{.y} :::',
    '::: {.note a="{b} c"}',
    ['', ['note'], [['a', '{b} c']]],
  ],
  'text after braces, against them': [
    '::: {.note}Title',
    '::: {.note}',
    ['', ['note'], []],
  ],
  'text after braces, written as attributes': [
    '::: {.note} #5 E=mc2',
    '::: {.note}',
    ['', ['note'], []],
  ],
  'text after a word and braces': [
    '::: a {.b} Title',
    '::: {.a .b}',
    ['', ['a', 'b'], []],
  ],
  'attributes against a quoted value': [
    '::: a {b="c",d="e".f}',
    '::: {.a b="c" d="e" .f}',
    [
      '',
      ['a', 'f'],
      [
        ['b', 'c'],
        ['d', 'e'],
      ],
    ],
  ],
  'a pair, then one with a spaced equals sign': [
    '::: {.a b=50% c = "d"}',
    '::: {.a b=50% c="d"}',
    [
      '',
      ['a'],
      [
        ['b', '50%'],
        ['c', 'd'],
      ],
    ],
  ],
  'numbers after a space': [
    '::: {.a b= .5 c= -5px d= 1}',
    '::: {.a b=.5 c=-5px d=1}',
    [
      '',
      ['a'],
      [
        ['b', '.5'],
        ['c', '-5px'],
        ['d', '1'],
      ],
    ],
  ],
  'semicolons between attributes': [
    '::: {.a; .b; c=d; e="f";}',
    '::: {.a .b c=d e="f"}',
    [
      '',
      ['a', 'b'],
      [
        ['c', 'd'],
        ['e', 'f'],
      ],
    ],
  ],
  'an identifier against a word': [
    '::: a#b {c=d}',
    '::: {.a #b c=d}',
    ['b', ['a'], [['c', 'd']]],
  ],
  'a value of words, over a dash': [
    '::: {.a b=Hello world - again c=d}',
    '::: {.a b="Hello world - again" c=d}',
    [
      '',
      ['a'],
      [
        ['b', 'Hello world - again'],
        ['c', 'd'],
      ],
    ],
  ],
  'commas against pairs without quotes': [
    '::: {.a,b=50%,c="d e",f=1,2,.g}',
    '::: {.a b=50% c="d e" f=1,2 .g}',
    [
      '',
      ['a', 'g'],
      [
        ['b', '50%'],
        ['c', 'd e'],
        ['f', '1,2'],
      ],
    ],
  ],
  'a colon for an equals sign': [
    '::: {.a width:50%}',
    '::: {.a width=50%}',
    ['', ['a'], [['width', '50%']]],
  ],
  'a class in braces after empty ones': [
    '::: {} {a}',
    '::: {.a}',
    ['', ['a'], []],
  ],
  'colons for equals signs, by spaces, commas and semicolons': [
    '::: a {b:50% c:"d e",f:5%;g: h i; j : -5px; .k #l m=n}',
    '::: {.a b=50% c="d e" f=5% g="h i" j=-5px .k #l m=n}',
    [
      'l',
      ['a', 'k'],
      [
        ['b', '50%'],
        ['c', 'd e'],
        ['f', '5%'],
        ['g', 'h i'],
        ['j', '-5px'],
        ['m', 'n'],
      ],
    ],
  ],
  'classes and a pair, then a colon in braces': [
    '::: .a #b c=d {width:50%} {.e}',
    '::: {.a #b c=d width=50% .e}',
    [
      'b',
      ['a', 'e'],
      [
        ['c', 'd'],
        ['width', '50%'],
      ],
    ],
  ],
  'percentages after a space, and before one': [
    '::: {.a b: 50% c : 20% .d}',
    '::: {.a b=50% c=20% .d}',
    [
      '',
      ['a', 'd'],
      [
        ['b', '50%'],
        ['c', '20%'],
      ],
    ],
  ],
  'no closing quote': [
    '::: {.a title="Foo bar}',
    '::: {.a title="Foo bar"}',
    ['', ['a'], [['title', 'Foo bar']]],
  ],
  'no closing quote, and a colon': [
    '::: {.a title="One: foo bar}',
    '::: {.a title="One: foo bar"}',
    ['', ['a'], [['title', 'One: foo bar']]],
  ],
  'no closing single quote, and an apostrophe': [
    "::: {.a title='It's here}",
    '::: {.a title="It\'s here"}',
    ['', ['a'], [['title', "It's here"]]],
  ],
  'no opening quote': [
    '::: {.a title=Foo bar"}',
    '::: {.a title="Foo bar"}',
    ['', ['a'], [['title', 'Foo bar']]],
  ],
  'an apostrophe in single quotes': [
    "::: {.a title='It's here'}",
    '::: {.a title="It\'s here"}',
    ['', ['a'], [['title', "It's here"]]],
  ],
  'a plural possessive in single quotes': [
    "::: {.a title='the dogs' bowls'}",
    '::: {.a title="the dogs\' bowls"}',
    ['', ['a'], [['title', "the dogs' bowls"]]],
  ],
  'double quotes in double quotes': [
    '::: {.a title="The "best" one"}',
    '::: {.a title="The \\"best\\" one"}',
    ['', ['a'], [['title', 'The "best" one']]],
  ],
  'two closing curly quotes': [
    '::: {.a title=”The best one”}',
    '::: {.a title="The best one"}',
    ['', ['a'], [['title', 'The best one']]],
  ],
  'an apostrophe in curly single quotes': [
    '::: {.a title=‘Alex’s note’}',
    '::: {.a title="Alex’s note"}',
    ['', ['a'], [['title', 'Alex’s note']]],
  ],
  'double quotes in curly ones': [
    '::: {.a title=“The "best" one”}',
    '::: {.a title="The \\"best\\" one"}',
    ['', ['a'], [['title', 'The "best" one']]],
  ],
  'a curly quote and a straight one': [
    '::: {.a title=“Foo bar"}',
    '::: {.a title="Foo bar"}',
    ['', ['a'], [['title', 'Foo bar']]],
  ],
  'a slip in the quotes of the second value': [
    '::: {.a b="c d" title="Foo bar}',
    '::: {.a b="c d" title="Foo bar"}',
    [
      '',
      ['a'],
      [
        ['b', 'c d'],
        ['title', 'Foo bar'],
      ],
    ],
  ],
  'no closing quote, and an entity at the end': [
    '::: {.a title="Foo &quot;bar&quot;}',
    '::: {.a title="Foo &quot;bar&quot;"}',
    ['', ['a'], [['title', 'Foo "bar"']]],
  ],
  'two curly inches': [
    '::: {.a title=Photo 5” x 7”}',
    '::: {.a title="Photo 5” x 7”"}',
    ['', ['a'], [['title', 'Photo 5” x 7”']]],
  ],
  'an identifier and an apostrophe no mark takes': [
    '::: {.a .dogs’}',
    '::: {.a class=dogs’}',
    ['', ['a', 'dogs’'], []],
  ],
  'inches by a curly quote': [
    '::: {.a title=Size 5” wide}',
    '::: {.a title="Size 5” wide"}',
    ['', ['a'], [['title', 'Size 5” wide']]],
  ],
  'a comma, and a brace in a value': [
    '::: {.a, title="Smile :} here", width=5}',
    '::: {.a title="Smile :} here" width=5}',
    [
      '',
      ['a'],
      [
        ['title', 'Smile :} here'],
        ['width', '5'],
      ],
    ],
  ],
  'a word, and a value in single quotes against a pair': [
    "::: a {title='Foo bar'width=50%}",
    "::: {.a title='Foo bar' width=50%}",
    [
      '',
      ['a'],
      [
        ['title', 'Foo bar'],
        ['width', '50%'],
      ],
    ],
  ],
  'a space after the first quote': [
    '::: {.a title=" Foo bar"}',
    '::: {.a title="Foo bar"}',
    ['', ['a'], [['title', 'Foo bar']]],
  ],
  'a brace in a value, and no closing quote in the next': [
    '::: {.a b="x}" title="Foo bar}',
    '::: {.a b="x}" title="Foo bar"}',
    [
      '',
      ['a'],
      [
        ['b', 'x}'],
        ['title', 'Foo bar'],
      ],
    ],
  ],
  'a brace in a value, and a colon for an equals sign': [
    '::: {.a b="Smile :} here" width:50%}',
    '::: {.a b="Smile :} here" width=50%}',
    [
      '',
      ['a'],
      [
        ['b', 'Smile :} here'],
        ['width', '50%'],
      ],
    ],
  ],
  'a class that ends in an apostrophe, after a value in quotes': [
    '::: {.a b="c d" .e’}',
    '::: {.a b="c d" class=e’}',
    ['', ['a', 'e’'], [['b', 'c d']]],
  ],
  'text after a word with no closing single quote': [
    "::: {.a b='Foo} Text",
    '::: {.a b="Foo"}',
    ['', ['a'], [['b', 'Foo']]],
  ],
  'low quotes in a value of two words': [
    '::: {.a b=(„c“) d}',
    '::: {.a b="(„c“) d"}',
    ['', ['a'], [['b', '(„c“) d']]],
  ],
  'text after no closing quote': [
    '::: {.a title="Foo bar} Title',
    '::: {.a title="Foo bar"}',
    ['', ['a'], [['title', 'Foo bar']]],
  ],
  'text after a word, a class and a colon for an equals sign': [
    '::: a .b {width:50%} Title',
    '::: {.a .b width=50%}',
    ['', ['a', 'b'], [['width', '50%']]],
  ],
  'a colon for an equals sign, then a brace in later braces': [
    '::: a {width:50%} {.b c="{d}"}',
    '::: {.a width=50% .b c="{d}"}',
    [
      '',
      ['a', 'b'],
      [
        ['width', '50%'],
        ['c', '{d}'],
      ],
    ],
  ],
  'text after a class and a colon for an equals sign': [
    '::: .a {width:50%} Title',
    '::: {.a width=50%}',
    ['', ['a'], [['width', '50%']]],
  ],
  'a colon for an equals sign after a class, its braces never closed': [
    '::: .a {width:50%',
    '::: {.a width=50%}',
    ['', ['a'], [['width', '50%']]],
  ],
  'text after a colon for an equals sign': [
    '::: {.a width:50%} Title: b',
    '::: {.a width=50%}',
    ['', ['a'], [['width', '50%']]],
  ],
  'text after braces, in braces with a colon': [
    '::: {.a} {Note: draft} Title',
    '::: {.a}',
    ['', ['a'], []],
  ],
  'a colon in a value or a key': [
    '::: a {style=color:red;width:50% hx-on::b="c()" title=See http://d.e}',
    '::: {.a style=color:red;width:50% hx-on::b="c()" title="See http://d.e"}',
    [
      '',
      ['a'],
      [
        ['style', 'color:red;width:50%'],
        ['hx-on::b', 'c()'],
        ['title', 'See http://d.e'],
      ],
    ],
  ],
  'CSS with a space in it': [
    '::: a {style=color:red;margin:0 auto}',
    '::: {.a style="color:red;margin:0 auto"}',
    ['', ['a'], [['style', 'color:red;margin:0 auto']]],
  ],
  'an escape after a comma in a value': [
    '::: a {b=c,\\* d}',
    '::: {.a b="c,\\* d"}',
    ['', ['a'], [['b', 'c,* d']]],
  ],
  'an escaped space and a time in a value': [
    '::: a {b=x\\ c:d e=at 12:30}',
    '::: {.a b=x\\ c:d e="at 12:30"}',
    [
      '',
      ['a'],
      [
        ['b', 'x c:d'],
        ['e', 'at 12:30'],
      ],
    ],
  ],
  'an identifier with a colon against a word': [
    '::: a {b#fig:c}',
    '::: {.a .b #fig:c}',
    ['fig:c', ['a', 'b'], []],
  ],
  'a word with a colon, then a pair without braces': [
    '::: a:b c=d',
    '::: {.a:b c=d}',
    ['', ['a:b'], [['c', 'd']]],
  ],
  'curly quotes without braces': [
    '::: a b=“c d”',
    '::: {.a b="c d"}',
    ['', ['a'], [['b', 'c d']]],
  ],
  'text after two pairs of braces': [
    '::: {.a} {b=c} Title',
    '::: {.a b=c}',
    ['', ['a'], [['b', 'c']]],
  ],
  'text after empty braces': ['::: {} Title', '::: {}', ['', [], []]],
  'text after a class no dot can write': [
    '::: {.2col} Title',
    '::: {class=2col}',
    ['', ['2col'], []],
  ],
};

// Each: an opening line, the class Pandoc reads from it, the line the remedy
// gives, and the attributes Pandoc reads from that.
/** @type {Record<string, [string, string, string, Attr]>} */
const AS_CLASS = {
  'a dot without braces': ['::: .a', '.a', '::: {.a}', ['', ['a'], []]],
  'a hash without braces': ['::: #a', '#a', '::: {#a}', ['a', [], []]],
  'a pair without braces': [
    '::: a=b',
    'a=b',
    '::: {a=b}',
    ['', [], [['a', 'b']]],
  ],
  'braces on a word': [
    '::: a{.b}',
    'a{.b}',
    '::: {.a .b}',
    ['', ['a', 'b'], []],
  ],
  'braces on a word, and colons against them': [
    '::: a{.b}:::',
    'a{.b}:::',
    '::: {.a .b}',
    ['', ['a', 'b'], []],
  ],
  'colons against a word': [
    ':::note:::',
    'note:::',
    '::: {.note}',
    ['', ['note'], []],
  ],
  'commas between classes': [
    '::: {.a,.b}',
    '{.a,.b}',
    '::: {.a .b}',
    ['', ['a', 'b'], []],
  ],
  'a no-break space before braces': [
    ':::\u00a0{.a}',
    '\u00a0{.a}',
    '::: {.a}',
    ['', ['a'], []],
  ],
  'a colon for an equals sign, alone': [
    '::: {width:50%}',
    '{width:50%}',
    '::: {width=50%}',
    ['', [], [['width', '50%']]],
  ],
  'an identifier no hash can write, alone': [
    '::: #a/b',
    '#a/b',
    '::: {id=a/b}',
    ['a/b', [], []],
  ],
  'a class no dot can write, alone': [
    '::: {.2col}',
    '{.2col}',
    '::: {class=2col}',
    ['', ['2col'], []],
  ],
};

// Each: an opening line that is what it was meant to be, or prose.
const OPENERS = {
  'a word': '::: a',
  'a word with a dot in it': '::: a.b',
  'a word starting with a digit': '::: 2col',
  braces: '::: {.a b=c}',
  'a class of marks, in braces': '::: {class=".a"}',
  'braces over two lines': '::: {.a\nb=c}',
  'empty braces': '::: {}',
  'prose with braces': '::: opens a div, as in {.a}',
  'a word, then text': '::: note Title',
  'a word, then text after a dash': '::: note - Title',
  'a word, then an ellipsis': '::: note ...',
  'a pair, then text': '::: a b=c Title here',
  'a word, then words in braces, then text': '::: divs {like this} are',
  'a class and an identifier with a colon': '::: {#fig:x .a:b xml:lang=en}',
  'a colon out of braces': '::: a width:50%',
  'prose in braces, with an equals sign and quotes':
    '::: {We set x = 5 and call it "five"}',
  'prose in braces, with a condition and quotes':
    "::: {if a = b, print 'c'} prose",
  'that, with no space about the equals sign':
    '::: {if a="b", print \'c\'} prose',
  'values in quotes, and a slash': '::: {.a b="c" / d="e"}',
  'a value in quotes, and a slash against it': '::: {.a b="c"/}',
  'values in quotes, one with no key Pandoc takes': '::: {.a b="c" 2x="d"}',
  'prose in braces, with no space about its equals sign':
    '::: {set x=5, or "five"}',
  'a word, then no closing quote in braces, then text':
    '::: a {title="Foo bar} for more',
  'a word, then words with a colon in braces, then text':
    '::: note {see: above} for the rest',
  'a word, then a mark after a colon in braces, then text':
    '::: note {see: section #intro} for more',
  'a word, then a class and a colon in braces, then text':
    '::: a {.b width:50%} Title',
  'a word, then words with a colon in braces never closed':
    '::: note {see: above for the rest',
  'a word, then words with a colon in braces over two lines, then text':
    '::: note {see: above\nand below} for the rest',
  'text, then words with a colon in braces': '::: note Title {see: above}',
  'a word, then a word with a colon in braces, then text':
    '::: divs {like:this} are',
  'an indented ellipsis': '  ::: ...',
  'one HTML element to a line': '<div>::: {.a} b</div>',
  'a word, then a number': '::: closes #12',
  'an apostrophe, in braces over two lines': "Text\n::: {.a\nb=it's}",
  'a line in an inline note': 'x^[t\n::: a {b=c}\nq]',
  "a note's first line": 'x[^1]\n\n[^1]: ::: a {b=c}',
  'code but for a blank line': 'Text\n        ::: a {b=c}',
  "a table's cell": '| a |\n|---|\n| ::: a {b=c} |',
  'a value with braces in it': '::: {.a b={2} c={3}}',
  'a class that is a brace': '::: {class="{"}',
  "a table's caption": '| a |\n|---|\n| b |\n\nTable: ::: a {b=c}',
  "a note's first line, in a list": '- [^1]: ::: a {b=c}\n\nx[^1]',
  'text after a raw format': '::: {=html} text',
  'prose with an equals sign': '::: a = b',
  'colons later in a line': 'A fence is ::: a {b=c}',
  'an escaped fence': '\\::: a {b=c}',
  'a code sample': '~~~\n::: a {b=c}\n~~~',
};

/**
 * A div opened by `line`, or what Pandoc makes of it.
 *
 * @param {string} line
 * @returns {string}
 */
const divOf = (line) => `${line}\n\ntext\n\n:::\n`;

/**
 * What the lint says of a div's opening line.
 *
 * @param {string} text
 * @param {number} tabStop
 * @returns {import('../src/index.js').Diagnostic[]}
 */
const openers = (text, tabStop) =>
  lint([{ path: 'a.md', text }], { tabStop }).filter((d) =>
    d.rule.startsWith('div-opener-'),
  );

for (const tabStop of TAB_STOPS) {
  for (const [name, [line, fixed, attr]] of Object.entries(AS_TEXT)) {
    test(`an opener read as text: ${name} (tab stop ${tabStop})`, () => {
      assert.equal(pandocAst(divOf(line), tabStop).blocks[0].t, 'Para');
      const [d, ...rest] = openers(divOf(line), tabStop);
      assert.deepEqual(rest, []);
      assert.equal(d.rule, 'div-opener-as-text');
      assert.equal(d.severity, 'error');
      assert.deepEqual([d.start, d.end], [0, line.length]);
      const move = name.startsWith('text after')
        ? ` and move the text after it to the next line${line.endsWith(':::') ? ', with the closing fence on a line of its own' : ''}`
        : '';
      assert.ok(
        d.callouts.remedy?.startsWith(`Write ${fixed}${move}; if it is`),
      );
      const [div] = pandocAst(divOf(fixed), tabStop).blocks;
      assert.deepEqual([div.t, div.c[0]], ['Div', attr]);
      assert.deepEqual(openers(divOf(fixed), tabStop), []);
    });
  }
  for (const [name, [line, read, fixed, attr]] of Object.entries(AS_CLASS)) {
    test(`an opener read as a class: ${name} (tab stop ${tabStop})`, () => {
      const [misread] = pandocAst(divOf(line), tabStop).blocks;
      assert.deepEqual([misread.t, misread.c[0]], ['Div', ['', [read], []]]);
      const [d, ...rest] = openers(divOf(line), tabStop);
      assert.deepEqual(rest, []);
      assert.equal(d.rule, 'div-opener-as-class');
      assert.equal(d.severity, 'warn');
      assert.deepEqual([d.start, d.end], [0, line.length]);
      assert.equal(d.callouts.remedy, `Write ${fixed}.`);
      const [div] = pandocAst(divOf(fixed), tabStop).blocks;
      assert.deepEqual([div.t, div.c[0]], ['Div', attr]);
      assert.deepEqual(openers(divOf(fixed), tabStop), []);
    });
  }
  for (const [name, line] of Object.entries(OPENERS)) {
    test(`silent opener: ${name} (tab stop ${tabStop})`, () => {
      assert.deepEqual(openers(divOf(line), tabStop), []);
    });
  }
}

test('an opener read as text: after text, in a list and a quote', () => {
  const [after] = openers('Text\n::: a {b=c}\n', 4);
  assert.deepEqual([after.line, after.column], [2, 1]);
  assert.match(
    after.callouts.remedy ?? '',
    /^Put a blank line before it and write ::: \{\.a b=c\};/,
  );
  const [item] = openers('- ::: a {b=c}\n', 4);
  assert.deepEqual([item.line, item.column, item.endColumn], [1, 3, 14]);
  const [quote] = openers('> x\n>\n> ::: a {b=c}\n', 4);
  assert.deepEqual([quote.line, quote.column, quote.endColumn], [3, 3, 14]);
});

test('an opener whose braces close on the next line: a block in text', () => {
  const text = 'Text\n::: {.a\nb="{c}"}\nx\n:::\n';
  assert.deepEqual(openers(text, 4), []);
});

// Each: text, what Pandoc makes of its first line, and the remedy's start.
/** @type {Record<string, [string, string, string]>} */
const LINES = {
  'an indent': [
    divOf('  ::: {.a b=c}'),
    'Para',
    'Write ::: {.a b=c} and line it and its closing fence up with the text around them; if it is',
  ],
  'an indent before a word': [
    divOf(' ::: a'),
    'Para',
    'Write ::: a and line it and its closing fence up with the text around them; if it is',
  ],
  'a word before braces over two lines': [
    divOf('::: a {b=c\nd=e}'),
    'Para',
    'Write ::: {.a b=c d=e}; if it is',
  ],
  'a class no dot can write, in braces over two lines': [
    divOf('::: {.2col\nb=c}'),
    'Div',
    'Write ::: {class=2col b=c}.',
  ],
  'braces that never close, and another later': [
    divOf('::: {.2col\n\nb}'),
    'Div',
    'Write ::: {class=2col}.',
  ],
  'an indent before what the repair would change': [
    divOf('  ::: {.a b=c{d}'),
    'Para',
    'Write ::: {.a b=c{d} and line it and its closing fence up',
  ],
  'braces over two lines, colons after them': [
    divOf('::: a {b=c\nd=e} :::'),
    'Para',
    'Write ::: {.a b=c d=e}; if it is',
  ],
  'a brace in a quoted value, and braces over two lines': [
    divOf('::: a {b="{c}"\nd=e}'),
    'Para',
    'Write ::: {.a b="{c}" d=e}; if it is',
  ],
  'a quoted value over two lines': [
    divOf('::: a {b="c\nd"}'),
    'Para',
    'Write ::: {.a b="c d"}; if it is',
  ],
  'a comma in an unquoted value or after it': [
    divOf('::: {.a b=Hello, world}'),
    'Para',
    'Put a value of more than one word in quotes, and spaces, not commas, between attributes; if it is meant as text',
  ],
  'that comma, then a class only a key writes': [
    divOf('::: {.a b=Hello, world,.2col}'),
    'Para',
    'Put a value of more than one word in quotes, and spaces, not commas, between attributes; if it is meant as text',
  ],
  'that comma, then a class': [
    divOf('::: {.a b=Hello, world,.wide}'),
    'Para',
    'Put a value of more than one word in quotes, and spaces, not commas, between attributes; if it is meant as text',
  ],
  'a comma after an escaped value': [
    divOf('::: a {b=\\* , wide}'),
    'Para',
    'Put a value of more than one word in quotes, and spaces, not commas, between attributes; if it is meant as text',
  ],
  'a semicolon there': [
    divOf('::: {.a b=c; wide}'),
    'Para',
    'Put a value of more than one word in quotes, and spaces, not commas, between attributes; if it is meant as text',
  ],
  'a word with a colon, alone': [
    divOf('::: {a:b}'),
    'Div',
    "Write each word with a colon as .class, #id or key=value, or in a value's quotes, with only spaces between attributes.",
  ],
  'later braces that close in the text below': [
    divOf('::: {.a b:5%} {.c\nNote: the set ends at }'),
    'Para',
    'Close its braces after its last attribute, and write each word with a colon',
  ],
  'colons for equals signs over two lines, then a title': [
    divOf('::: {.a width:50%\nheight:20%} Title'),
    'Para',
    'Close its braces after its last attribute, and write each word with a colon before that as .class, #id or key=value, with only spaces between attributes; if it is',
  ],
  'an apostrophe after a colon, and one in the text below': [
    divOf("::: a {b=c\ntitle: 'tis d}\nIt's x"),
    'Para',
    'Close its braces after its last attribute, and write each word with a colon before that as .class, #id or key=value, with only spaces between attributes; if it is',
  ],
  'a colon for an equals sign, braces over two lines': [
    divOf('::: a {b=c\nmargin: 0 auto;}'),
    'Para',
    'Close its braces after its last attribute, and write each word with a colon before that as .class, #id or key=value, with only spaces between attributes; if it is',
  ],
  'a brace in a quoted value after a colon, over two lines': [
    divOf('::: a {b:"{c}"\nd=e}'),
    'Para',
    'Close its braces after its last attribute, and write each word with a colon before that as .class, #id or key=value, with only spaces between attributes; if it is',
  ],
  'braces that close in the text below, after a quoted word': [
    divOf('::: {.a b=c\nBob: "hi" }.'),
    'Para',
    'Close its braces after its last attribute, and write each word with a colon before that as .class, #id or key=value, with only spaces between attributes; if it is meant as text',
  ],
  'colons for equals signs, a space after them, over two lines': [
    divOf('::: {.a width: 50%;\nheight: 20%;}'),
    'Para',
    'Close its braces after its last attribute, and write each word with a colon before that as .class, #id or key=value, with only spaces between attributes; if it is',
  ],
  'braces that close in the text below, after a quote never closed': [
    divOf("::: {.a b=c\nHe said: 'tis the end }."),
    'Para',
    'Close its braces after its last attribute, and write each word with a colon before that as .class, #id or key=value, with only spaces between attributes; if it is meant as text',
  ],
  'braces that close in the text below, after a colon': [
    divOf('::: {.a b=c\nNote: the set ends at }.'),
    'Para',
    'Close its braces after its last attribute, and write each word with a colon before that as .class, #id or key=value, with only spaces between attributes; if it is meant as text',
  ],
  'colons against a word, its braces never closed': [
    divOf('::: {a:::\n}'),
    'Div',
    'Close its braces after its last attribute.',
  ],
  'braces that close in the text below': [
    divOf('::: {.a b="c"\nThe set ends at }.'),
    'Para',
    'Close its braces after its last attribute; if it is meant as text',
  ],
  'no closing quote, and a quote and a brace in the text below': [
    divOf('::: {.a b="c d}\nSee [x]{.y z="w"} for it.'),
    'Para',
    'Write ::: {.a b="c d"}; if it is',
  ],
  'a brace in a value after a colon, and braces over two lines': [
    divOf('::: {.a b="c" d: "e}"\nf=g}'),
    'Para',
    'Close its braces after its last attribute, and write each word with a colon',
  ],
  'an indent, a brace in a value, and one word with no closing quote': [
    divOf('  ::: {.a b="/{c}" d="e}'),
    'Para',
    'Write ::: {.a b="/{c}" d="e"} and line it and its closing fence up',
  ],
  'an indent, and a brace in a value never closed': [
    divOf('  ::: {.a b="c{d}'),
    'Para',
    'Put each value in one pair of straight quotes, with a backslash before any such quote inside it and line it',
  ],
  'a brace in a value, and a colon below': [
    divOf('::: {.a b="c :} d"\nwidth: 50%}'),
    'Para',
    'Close its braces after its last attribute, and write each word with a colon',
  ],
  'an indent, and one word with no closing quote': [
    divOf('  ::: {.a b="c}'),
    'Para',
    'Write ::: {.a b="c"} and line it and its closing fence up with the text around them; if it is',
  ],
  'one word with no closing quote, and quotes in the text below': [
    '::: {.a b="c}\nUse the "safe" mode.\n:::\n',
    'Para',
    'Write ::: {.a b="c"}; if it is',
  ],
  'one word with no closing quote, and quotes in the code right below': [
    '::: {.a b="c}\n```bash\necho "d"\n```\n:::\n',
    'Para',
    'Write ::: {.a b="c"}; if it is',
  ],
  'a brace in a value in the wrong quotes, and a colon before it': [
    divOf("::: {.a b='It's :} c' d=5}"),
    'Para',
    'Write each word with a colon',
  ],
  'a brace in a value with no closing quote': [
    divOf('::: {.a b="c } d}'),
    'Para',
    'Put each value in one pair of straight quotes, with a backslash before any such quote inside it; if it is',
  ],
  'a brace in a value over two lines, and a colon': [
    divOf('::: {.a b="c} d\ne" f: 50%}'),
    'Para',
    'Close its braces after its last attribute, and write each word with a colon',
  ],
  'a brace in a value never closed, and quotes in the text below': [
    '::: {.a b="c{d}\nUse "x" now.\n:::\n',
    'Para',
    'Put each value in one pair of straight quotes, with a backslash before any such quote inside it; if it is',
  ],
  'one with no closing single quote, and an apostrophe below': [
    "::: {.a b='c}\nIt's here.\n:::\n",
    'Para',
    'Write ::: {.a b="c"}; if it is',
  ],
  'a brace in a value over two lines, and a comma': [
    divOf('::: {.a b="c d}\ne", f=5}'),
    'Para',
    'Write ::: {.a b="c d} e" f=5}; if it is',
  ],
  'unclear quotes, and more braces': [
    divOf('::: {.a b="c d .e}{.f}'),
    'Para',
    'Put each value in one pair of straight quotes, with a backslash before any such quote inside it; if it is',
  ],
  'no closing quote, and those below, after a word': [
    divOf('::: a {b="c d}\nSee [x]{.y z="w"} for it.'),
    'Para',
    'Write ::: {.a b="c d"}; if it is',
  ],
  'braces that close in the text below, as a class': [
    divOf('::: {.a\nThe set ends at }.'),
    'Div',
    'Close its braces after its last attribute.',
  ],
  'a line under it that makes a heading': [
    divOf('::: {.a} Title\n---'),
    'Header',
    'Write ::: {.a} and move the text after it to the next line; if it is',
  ],
  'carriage returns, as text': [
    divOf('::: a {b=c}').replaceAll('\n', '\r\n'),
    'Para',
    'Write ::: {.a b=c}; if it is',
  ],
  'carriage returns, as a class': [
    divOf('::: {.2col}').replaceAll('\n', '\r\n'),
    'Div',
    'Write ::: {class=2col}.',
  ],
};

// Openers with a word in braces that may be a pair, a class or an identifier.
const COLONS = [
  '::: {.a b:c}',
  '::: {.a fig:b .c}',
  '::: {.a b:}',
  '::: {.a b: .c}',
  '::: {.a b: #c}',
  '::: {.a http://b.c}',
  '::: {.a 12:30}',
  '::: {.a b::c}',
  '::: {.a b=See c: "d"}',
  '::: {.a b: See c: "d"}',
  '::: {.a b=c d : e}',
  '::: {.a b: c d : e}',
  '::: {.a b: c d: e}',
  '::: {.a b:c:50%}',
  '::: {.a xml:lang:"en"}',
  '::: {.a id:#b}',
  '::: {.a b: 0 .5em}',
  '::: {.a b: 0 -5px}',
  '::: {.a b=5 c: -5px}',
  '::: {.a b=See c: d}',
  '::: {.a b=50%;c: 20%}',
  '::: {.a b=50%,c: .5}',
  '::: {.a b=5;c: "d"}',
  '::: {.a b=5;c : 6}',
  '::: {.a b:"c}',
  '::: {.a b: “c d”}',
  '::: {.a b=50% c: d e"}',
  "::: {.a b='c d'e:50%}",
  '::: {.a b: R&amp;}',
  '::: {.a md:w-1/2}',
  '::: {.a border: 1px solid #ccc; width: 50%}',
  '::: {.a b:50% #fff}',
  '::: {.a b: 50% wide}',
  '::: {.a b: 50%, #fff}',
  '::: {.a b:" c"}',
  '::: {.a b:50%} {c:60%',
  '::: {b: Learn .NET}',
  '::: {.a b.c:50%}',
  '::: {.a b:50%} {c:20%}',
  '::: a {b:50%} {c: d}',
  '::: {.a b:c,b:d}',
  '::: {.a b:c,wide}',
  '::: {.a b:5;c:6}',
  '::: {.a b: c,d:e}',
  '::: {.a b::50%}',
  '::: {.a href:http://b.c?d=1}',
  '::: {.a href: http://b.c}',
  '::: {.a b: c, d}',
  '::: {.a b:c d=e}',
  '::: {.a b=50% c:d}',
];

test('many attributes before what is none take no time', () => {
  const pairs = [
    '"k": "v", ',
    'k="v" ',
    "k:'v' ",
    'k:v;',
    'k=v;',
    'k:l=m; ',
    '.k; ',
  ];
  for (const pair of pairs) {
    for (const end of ['{"y": 1}}', '(x)}', '"x .y}']) {
      const text = divOf(`::: {.a ${pair.repeat(200)}${end}`);
      const start = performance.now();
      openers(text, 4);
      assert.ok(performance.now() - start < 5000);
    }
  }
});

test('long text with carriage returns takes no time', () => {
  const paragraph = '::: a b c d.\r\n'.repeat(6) + '\r\n';
  const unclosed = `::: {.a b=c}\r\n\r\n${'d e f.\r\n\r\n'.repeat(100)}`;
  for (const text of [paragraph.repeat(1000), unclosed.repeat(400)]) {
    const start = performance.now();
    openers(text, 4);
    assert.ok(performance.now() - start < 3000);
  }
});

test('many openers over quotes in the text below take no time', () => {
  const text = "::: {.a b='c}\nIt's d.\n:::\n".repeat(200);
  const start = performance.now();
  openers(text, 4);
  assert.ok(performance.now() - start < 3000);
});

// Openers whose value may end in more than one place.
const QUOTES = [
  '::: {.a b="c d .e}',
  "::: {.a b=’the dogs' .NET’}",
  '::: {.a b="c d="e f"}',
  '::: {.a b="See .NET docs}',
  "::: {.a b=the dogs'}",
  '::: {.a b=Screen 5"}',
  '::: {.a b=Screen 5”}',
  '::: {.a b="c d"e}',
  '::: {.a b="c d .2col}',
  "::: {.a b='90s music}",
  "::: {.a b='c d'wide}",
  '::: {.a b="5"c=d e"}',
  '::: {.a b="c d width:50%}',
  '::: {.a b="5” x 7”}',
  '::: {.a b="5" x 7"}',
  '::: {.a b=‘90s music}',
  "::: {.a b='Tis the season}",
  '::: {.a b=’90s music}',
  '::: {.a b:5% c="d e}',
  '::: {note b="c d .e}',
  '::: {.a - b="c d .e}',
  '::: {.a b="c "d" e}',
];

for (const line of QUOTES) {
  test(`an opener with unclear quotes: ${line}`, () => {
    const text = divOf(line);
    assert.equal(pandocAst(text).blocks[0].t, 'Para');
    const [d, ...rest] = openers(text, 4);
    assert.deepEqual(rest, []);
    assert.equal(
      d.callouts.remedy,
      'Put each value in one pair of straight quotes, with a backslash before any such quote inside it; if it is meant as text, write \\::: instead.',
    );
  });
}

// Each: an opener, the value Pandoc reads, and the pairs the remedy gives: the
// quote closed, and the quote meant.
/** @type {Record<string, [string, string, string, string]>} */
const IN_VALUE = {
  'a double quote': ['::: {.a b="c}', '"c', 'b="c"', 'b="\\"c"'],
  'a single quote': ["::: {.a b='c}", "'c", 'b="c"', 'b="\'c"'],
  'a curly one at its end': ['::: {.a b="c”}', '"c”', 'b="c"', 'b="\\"c”"'],
  'braces over two lines': ['::: {.a\nb="c}', '"c', 'b="c"', 'b="\\"c"'],
  'one of the other kind at its end': [
    '::: {.a b=\'c"}',
    '\'c"',
    'b="c"',
    'b="\'c\\""',
  ],
};

for (const [name, [line, value, closed, meant]] of Object.entries(IN_VALUE)) {
  test(`a quote read in a value: ${name}`, () => {
    const attrOf = (/** @type {string} */ opener) =>
      pandocAst(divOf(opener)).blocks[0].c[0][2];
    assert.deepEqual(attrOf(line), [['b', value]]);
    const [d, ...rest] = lint([{ path: 'a.md', text: divOf(line) }]);
    assert.deepEqual(rest, []);
    assert.deepEqual([d.rule, d.severity], ['div-attribute-quote', 'warn']);
    assert.deepEqual([d.start, d.end], [0, line.split('\n')[0].length]);
    assert.equal(
      d.callouts.remedy,
      `Write ${closed}; if the quote is meant, write ${meant} instead.`,
    );
    assert.deepEqual(attrOf(`::: {${closed}}`), [['b', 'c']]);
    assert.deepEqual(attrOf(`::: {${meant}}`), [['b', value]]);
  });
}

test('a value with a quote never closed: what it may go on over, escaped', () => {
  for (const [line, remedy] of [
    ['::: {.a b="c #1}', 'Put each value in one pair of straight quotes'],
    ['::: {.a b="c .d}', 'Put each value in one pair of straight quotes'],
    ['::: {.a b="“c”}', 'Write b="“c”"; if the'],
    ['::: {.a b="it’s”}', 'Write b="it’s"; if the'],
    ['::: {.a b="c, d=5}', 'Write b="c"; if the'],
    ['::: {.a b="c&trade;}', 'Write b="c&trade;"; if the'],
    ['::: {.a b="c\\,}', 'Write b="c\\,"; if the'],
    ['::: {.a b="c,d=5}', 'Put each value in one pair of straight quotes'],
    ['::: {.a b="5\\"}', 'Put each value in one pair of straight quotes'],
    ["::: {.a b='5”}", 'Put each value in one pair of straight quotes'],
    ['::: {.a b="dogs\\\'}', 'Put each value in one pair of straight quotes'],
    ['::: {.a b="R&D, c=d}', 'Write b="R&D"; if the'],
    ['::: {.a b="c,.d}', 'Put each value in one pair of straight quotes'],
    ['::: {.a b="6\'}', 'Put each value in one pair of straight quotes'],
    ['::: {.a b=" d="5"}', 'Write b=""; if the'],
    ['::: {.a b=\'5"}', 'Put each value in one pair of straight quotes'],
    ['::: {.a b="dogs\'}', 'Put each value in one pair of straight quotes'],
    ['::: {.a b="c:\\\\d\\\\}', 'Write b="c:\\\\d\\\\"; if the'],
    ['::: {.a b="c:\\"}', 'Write b="c:\\\\"; if the'],
    ['::: {.a b="\\LaTeX}', 'Write b="\\LaTeX"; if the'],
    ['::: {.a b="c\u00a0d}', 'Write b="c\u00a0d"; if the'],
  ]) {
    assert.match(pandocAst(divOf(line)).blocks[0].c[0][2][0][1], /^["']/);
    const [d, ...rest] = lint([{ path: 'a.md', text: divOf(line) }]);
    assert.deepEqual(rest, []);
    assert.equal(d.rule, 'div-attribute-quote');
    assert.ok(d.callouts.remedy?.startsWith(remedy), d.callouts.remedy);
  }
});

test('a quote read in a class, an identifier and an escaped value', () => {
  for (const [line, remedy] of [
    ['::: {class="b}', 'Write class="b"; if the'],
    ['::: {.a id="b}', 'Write id="b"; if the'],
    ['::: {.a b="c\\_d}', 'Write b="c\\_d"; if the'],
  ]) {
    const [d, ...rest] = lint([{ path: 'a.md', text: divOf(line) }]);
    assert.deepEqual(rest, []);
    assert.equal(d.rule, 'div-attribute-quote');
    assert.ok(d.callouts.remedy?.startsWith(remedy), d.callouts.remedy);
  }
});

test('a quote in a value, closed, escaped or after it: silent', () => {
  for (const line of [
    '::: {.a b="\'tis c"}',
    '::: {.a b="\\"c\\" d"}',
    '::: {.a b=5" c=d}',
    '::: {.a b=c"}',
    '::: {.a b="" c=\'\' id=""}',
    '::: {.a b="\u00a0c"}',
    '::: {.a b=\'"\' title="c"}',
    '::: {.a b=\'"c\' d="cd"}',
  ]) {
    assert.deepEqual(lint([{ path: 'a.md', text: divOf(line) }]), []);
  }
});

for (const line of COLONS) {
  test(`an opener with an unclear colon: ${line}`, () => {
    const text = divOf(line);
    assert.equal(pandocAst(text).blocks[0].t, 'Para');
    const [d, ...rest] = openers(text, 4);
    assert.deepEqual(rest, []);
    assert.equal(
      d.callouts.remedy,
      "Write each word with a colon as .class, #id or key=value, or in a value's quotes, with only spaces between attributes; if it is meant as text, write \\::: instead.",
    );
  });
}

for (const [name, [text, block, remedy]] of Object.entries(LINES)) {
  test(`a misread opener: ${name}`, () => {
    assert.equal(pandocAst(text).blocks[0].t, block);
    const [d, ...rest] = openers(text, 4);
    assert.deepEqual(rest, []);
    assert.deepEqual(
      [d.start, d.end],
      [text.indexOf(':'), text.search(/\r?\n/)],
    );
    assert.ok(d.callouts.remedy?.startsWith(remedy), d.callouts.remedy);
  });
}

// Each: text whose second line a blank line makes no block of, or whose one
// finding is the opener's.
/** @type {Record<string, [string, string[]]>} */
const ONE_RULE = {
  "a line that ends in an HTML element's tag": ['<div>a\n# b</div>\n', []],
  "a table caption's attributes": [
    '| a |\n|---|\n| b |\n\nTable: c\n::: a {b=c}\n',
    [],
  ],
  'an opener over two lines, a brace in its quoted value': [
    'Text\n::: {a="{b}"\n.c}\nx\n:::\n',
    ['block-in-paragraph'],
  ],
  'an opener over two lines, with text after': [
    'Text\n::: {.a\nb=c} T\nx\n:::\n',
    ['div-opener-as-text'],
  ],
};

for (const [name, [text, rules]] of Object.entries(ONE_RULE)) {
  test(`a line's one finding: ${name}`, () => {
    const found = lint([{ path: 'a.md', text }]);
    assert.deepEqual(
      found.map((d) => d.rule),
      rules,
    );
  });
}

test("an opener in a note only a table's caption holds", () => {
  const text =
    '| a |\n|---|\n| b |\n\nTable: c[^1]\n\n[^1]: n\n\n    ::: a {b=c}\n';
  assert.deepEqual(
    openers(text, 4).map((d) => d.line),
    [9],
  );
});

test('fenced divs turned off: no opener to report', () => {
  for (const line of ['::: {.a} b', '::: .a .b', '::: a {.b c=d}']) {
    const read = { extensions: ['-fenced_divs'] };
    assert.deepEqual(lintSnippet(divOf(line), read), []);
  }
});

test("an opener after an HTML div's tag", () => {
  const [d] = openers('<div>::: a {b=c}\n\nx\n\n</div>\n', 4);
  assert.deepEqual([d.rule, d.column], ['div-opener-as-text', 6]);
  assert.deepEqual(openers('<div>::: {.a b=c}\nx\n:::\n</div>\n', 4), []);
});

test("a swallowed opener's later lines open nothing", () => {
  const text = 'Text\n::: {.a b=c\n- d=e}\n- x\n:::\n';
  assert.deepEqual(Object.keys(problems(text, 4)), ['2', '4']);
});

test('a swallowed opener of one line, a brace closing below: its content', () => {
  const text = 'Text\n::: {.a\nb\n# H\nc}\n:::\n';
  assert.deepEqual(Object.keys(problems(text, 4)), ['2', '4']);
});

test("a swallowed code fence's lines are code", () => {
  const code = '~~~ sh\n# a\n::: {.a b=c\nd=e}\n- b\n~~~\n';
  const text = `Text\n${code}More\n# H\n`;
  assert.deepEqual(Object.keys(problems(text, 4)), ['2', '9']);
});

test("a swallowed code fence's lines after a blank one are code too", () => {
  const code = '~~~ sh\na\n\nb\n# c\n::: a {b=c}\n\n::: .d\n:::\n\n~~~\n';
  const found = lint([{ path: 'a.md', text: `Text\n${code}More\n# H\n` }]);
  assert.deepEqual(
    found.map((d) => d.line),
    [2, 14],
  );
});

test("a note's code, defined below, hides nothing above it", () => {
  const text = 'a[^1]\n\nb\n# H\n\n[^1]: c\n    ~~~\n    # d\n    ~~~\n';
  assert.deepEqual(Object.keys(problems(text, 4)), ['4', '7']);
});

test('two pairs of braces, the second over lines', () => {
  for (const line of ['::: {.a} {b=c\nd=e}', '::: a {b=c}{\nd=e}']) {
    const [d] = openers(divOf(line), 4);
    assert.ok(d.callouts.remedy?.startsWith('Write ::: {.a b=c d=e}'));
  }
});

test('an opener before an HTML tag, its braces on one line or two', () => {
  for (const braces of ['{.a b=c d=e}', '{.a b=c\nd=e}']) {
    for (const before of ['', 'Text\n']) {
      const text = `${before}::: ${braces} <div>\nx\n</div>\n`;
      assert.deepEqual(lint([{ path: 'a.md', text }]), []);
    }
  }
});

test('a misread opener: a no-break space, named', () => {
  for (const line of [':::\u00a0{.a}', '::: {.a}\u00a0', '::: a\u00a0b']) {
    const [d] = openers(divOf(line), 4);
    assert.equal(
      d.callouts.because,
      'Pandoc reads a no-break space as part of a word.',
    );
  }
});

test('a heading in an inline note: no blank line to put before it', () => {
  const text = 'x^[t[^1]\n# Head\nq]\n\n[^1]: Text\n    # Head\n';
  const found = lint([{ path: 'a.md', text }]);
  assert.deepEqual(
    found.map((d) => [d.rule, d.line]),
    [['block-in-paragraph', 6]],
  );
});

test("an opener with an indent past its list item's", () => {
  const [d] = openers('- item\n\n   ::: {.a}\n', 4);
  assert.deepEqual([d.line, d.column], [3, 4]);
  assert.deepEqual(openers('- item\n\n  ::: {.a}\n\n  :::\n', 4), []);
});

test('an opener read as a class: text against its braces', () => {
  const text = divOf('::: {.2col}Title');
  assert.deepEqual(pandocAst(text).blocks[0].c[0], ['', ['{.2col}Title'], []]);
  const [d] = openers(text, 4);
  assert.equal(d.rule, 'div-opener-as-class');
  assert.equal(
    d.callouts.remedy,
    'Write ::: {class=2col} and move the text after it to the next line.',
  );
});

for (const line of ['::: {=html}', '::: a\u00a0b']) {
  test(`an opener read as a class: no div to suggest for ${line}`, () => {
    const [d] = openers(divOf(line), 4);
    assert.equal(d.rule, 'div-opener-as-class');
    assert.equal(d.callouts.remedy, undefined);
  });
}

test("braces over lines leave the paragraphs' other blocks found", () => {
  const text =
    '> Text\n> ::: {.a\n> b <!-- }\n\nText\n# H\n\nText\n# H --> c\n';
  assert.deepEqual(Object.keys(problems(text, 4)), ['2', '6', '9']);
});

test('braces over lines that Pandoc stops reading at', () => {
  for (const text of [
    'Text\n::: {.a\n---\nb: c }\n',
    'Text\n::: {.a\n\\\n---\nb: c: d\n---\n}\n',
  ]) {
    assert.doesNotThrow(() => lint([{ path: 'a.md', text }]));
  }
});
