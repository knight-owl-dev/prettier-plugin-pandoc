// The colors of divs, spans, attributes and raw text: what Pandoc reads as one, and
// nothing it reads as text.

import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { test } from 'node:test';
import { readMarkdown } from '@knight-owl-llc/pandoc-parser';
import { kindsOf, tokensOf } from './tokens.js';

const NOTE = ['class .note'];
const FENCE = ['fence :::'];

/** @type {Record<string, [string, string[]][]>} */
const SAMPLES = {
  'a fence': [
    [':::', FENCE],
    ['::: note', [...FENCE, 'class note']],
    [':::note', [...FENCE, 'class note']],
    ['::::: {.note} :::', ['fence :::::', ...NOTE, ...FENCE]],
    ['::: {}', FENCE],
    ['> ::: {.note}\n> a\n> :::', [...FENCE, ...NOTE, ...FENCE]],
    ['- a\n\n  ::: {.note}\n  b\n  :::', [...FENCE, ...NOTE, ...FENCE]],
    ['1.  a\n\n    ::: {.note}', [...FENCE, ...NOTE]],
    ['-   ::: {.note}\n    a\n    :::', [...FENCE, ...NOTE, ...FENCE]],
    ['100. a\n\n     ::: {.note}', [...FENCE, ...NOTE]],
  ],
  'a fence over lines': [
    [
      '::: {.note\n    title=a}\n.b',
      [...FENCE, ...NOTE, 'attribute title', 'value a'],
    ],
    ['> ::: {.note\n> #a}\n> #b', [...FENCE, ...NOTE, 'id #a']],
    ['::: {.note\n- .b', [...FENCE, ...NOTE]],
    ['::: {\n.note\n}\n#b', [...FENCE, ...NOTE]],
    ['::: {.note\n#a} :::\n#b', [...FENCE, ...NOTE, 'id #a', ...FENCE]],
  ],
  'no fence': [
    ['::: {.note} Title', []],
    ['::: a note', []],
    [' ::: {.note}', []],
    ['>  ::: {.note}', []],
    ['::: {.note}\na\n  :::', [...FENCE, ...NOTE]],
    ['a ::: {.note}', []],
    ['a\n    ::: {.note}', []],
    ['- **::: note**', []],
    ['[^1]: ::: {.note}', []],
    ['    ::: {.note}', []],
    ['```lua\n::: {.note}\n```', []],
    ['<!--\n::: {.note}\n-->', []],
  ],
  'in a footnote or a definition': [
    ['[^1]:\n    ::: {.note}\n    a\n    :::', [...FENCE, ...NOTE, ...FENCE]],
    ['[^1]: a\n\n    b [c]{.note}\n\nd', NOTE],
    ['[^1]: a\n\n\t::: {.note}', [...FENCE, ...NOTE]],
    ['[^1]: a\n\n    - b\n\n      ::: {.note}', [...FENCE, ...NOTE]],
    ['[^1]: a\n\n        [b]{.c}', []],
    ['[^1]: a\n\nb\n\n    [c]{.d}', []],
    ['a\n\n:   b\n\n    ::: {.note}', [...FENCE, ...NOTE]],
    ['a\n~ ::: {.note}\n  b', [...FENCE, ...NOTE]],
    ['a\n:   b\n\n        [c]{.d}', []],
    ['[^1]:    ::: {.note}\n    a\n    :::', [...FENCE, ...NOTE, ...FENCE]],
    ['[^1]:\t::: {.note}', []],
    ['a\n:\t::: {.note}', [...FENCE, ...NOTE]],
    ['[^1]:\t[a]{.note}', NOTE],
    ['[^1]:    [a]{.note}', NOTE],
    ['[^1]:        [a]{.b}', []],
    ['a\n:\t[b]{.note}', NOTE],
    ['a\n:    [b]{.note}', NOTE],
    ['a\n:       [b]{.c}', []],
  ],
  'each attribute': [
    [
      '[a]{#b .c-d e="f g" h=\'i\' j=k l= -}',
      [
        'id #b',
        'class .c-d',
        'attribute e',
        'value "f g"',
        'attribute h',
        "value 'i'",
        'attribute j',
        'value k',
        'attribute l',
        'class -',
      ],
    ],
    ['[a]{.b.c#d}', ['class .b.c', 'id #d']],
    [
      '[a]{.café lang="a \\" b"}',
      ['class .café', 'attribute lang', 'value "a \\" b"'],
    ],
  ],
  'attributes after an element': [
    ['[a]{.note} b', NOTE],
    ['[a](b){.note}', NOTE],
    ['[a][b]{.note}', NOTE],
    ['![a](b){.note}', NOTE],
    ['[a](b(c) "d)"){.note}', NOTE],
    ['[a](b(c(d))){.note}', NOTE],
    ['[a](b "c \\"d\\""){.note}', NOTE],
    ['[a](b \'c "d"\'){.note}', NOTE],
    ['[a \\[b]{.note}', NOTE],
    ['[C:\\\\]{.note}', NOTE],
    ['[a](C:\\\\){.note}', NOTE],
    ['a \\\\[b]{.note}', NOTE],
    ['\\\\`a`{.note}', NOTE],
    ['[a](b\n"c"){.note}', NOTE],
    ['[a\nb]{.note}', NOTE],
    ['[![a](b)](c){.note}', NOTE],
    ['\\x{a} [b]{.note}', NOTE],
    ['`a`{.note}', NOTE],
    ['`a\\`{.note}', NOTE],
    ['`` a ` b ``{.note}', NOTE],
    ['<https://a.b>{.note}', NOTE],
    ['<a@b.c>{.note}', NOTE],
    ['[^1]: [a]{.note}', NOTE],
    ['[^1]: `a`{.note}', NOTE],
    ['\\index{a}[a]{.note}', NOTE],
    ['\\cite[p. 1]{a}[b]{.note}', NOTE],
    ['*[a]{.note}*', NOTE],
    ['4[^th^]{.note}', NOTE],
    ['<b>a</b> [b]{.note}', NOTE],
    ['<div>\n[a]{.note}\n</div>', NOTE],
    ['- <kbd>a</kbd> [b]{.note}', NOTE],
    ['<!-- a --> [b]{.note}', NOTE],
    ['`a`{=html} `b`{ =tex }', ['format html', 'format tex']],
    ['a`\\`{=latex}', ['format latex']],
  ],
  'a heading': [
    ['# A {.note}', NOTE],
    ['## A ## {-}', ['class -']],
    ['> # A {.note}', NOTE],
    ['# [a]{.b} {.note}', ['class .b', ...NOTE]],
    ['# A {.note} b', []],
    ['# A \\{.note}', []],
    ['# A \\\\{.note}', NOTE],
    ['# A {#a .b} #', []],
    ['> # A {.b} #', []],
    ['1. # A {.b} ##', []],
    ['- a\n\n  ## A {.b} ##', []],
    ['[^1]: a\n\n    # A {.b} #', []],
    ['# [a]{.note} {.b} ##', NOTE],
    ['# [a {#b}](c)', []],
    ['# [a {.b}](c) {.note}', NOTE],
    ['# [a {.b}][c] d', []],
    ['# ![a {.b}](c)', []],
    ['# A ~~b {.c}~~', []],
    ['# A **b {.c}**', []],
  ],
  'a code block': [
    ['``` {.note #a}\n[b]{.c}\n```\n[d]{.e}', [...NOTE, 'id #a', 'class .e']],
    ['~~~{.note}\n```\n~~~~\n[d]{.e}', [...NOTE, 'class .e']],
    ['- ```{=html}\n  a\n  ```\n  [d]{.e}', ['format html', 'class .e']],
    ['> ```\n> {.a}\n> ```', []],
    ['a\n    ```{.python}\n    b\n    ```\nc [b]{.note}', NOTE],
    ['a\n    ```{=tex}\n    b\n    ```', []],
    ['a\n```{.note}\nb\n```', NOTE],
    [
      '[^1]: a\n\n    ```{=tex}\n    b\n    ```\n[d]{.e}',
      ['format tex', 'class .e'],
    ],
    ['    ```{.note}\n    a\n    ```\n\n[d]{.e}', ['class .e']],
    ['```{.note}\n    ```\n[b]{.c}\n```\n[d]{.e}', [...NOTE, 'class .e']],
    ['```{.note}\n```~\n[b]{.c}\n````\n[d]{.e}', [...NOTE, 'class .e']],
    ['- ```{.python}\n  a\n  ```\n  [d]{.e}', ['class .python', 'class .e']],
  ],
  'a sample of Markdown': [
    ['```markdown\n::: {.note}\n```\n[a]{.b}', [...FENCE, ...NOTE, 'class .b']],
    ['```{.markdown}\n# A {.note}\n```', ['class .markdown', ...NOTE]],
    ['- ```md\n  [a]{.note} `b`{=tex}\n  ```', [...NOTE, 'format tex']],
    [
      '````md\n```{.lua}\n[a]{.b}\n```\n[c]{.note}\n````',
      ['class .lua', ...NOTE],
    ],
    ['````md\n```lua\n::: {.a}\n```\n````\n[b]{.note}', NOTE],
    [
      '- ```md\n  ::: {.note}\n  a\n  :::\n  ```',
      [...FENCE, ...NOTE, ...FENCE],
    ],
    ['1.  ```md\n    ::: {.note}\n    ```', [...FENCE, ...NOTE]],
    ['- a\n\n\t```md\n\t::: {.note}\n\t```', [...FENCE, ...NOTE]],
    [
      '-   a\n    -   b\n        -   ```md\n            ::: {.note}\n            ```',
      [...FENCE, ...NOTE],
    ],
    ['[^1]: a\n\n    ```md\n    ::: {.note}\n    ```', [...FENCE, ...NOTE]],
    ['```md\n<!-- @class note -->\n```', ['tag @class', 'class note']],
  ],
  'raw TeX': [
    ['\\begin{a}\n[b]{.c}\n\n# D {.e}\n', ['class .e']],
    ['\\begin{a}\n::: {.b}\n\\end{a}', [...FENCE, 'class .b']],
    ['\\begin{a}\n[b]{.c}\n\n[d]{.e}\n\\end{a}\n\n[f]{.note}', NOTE],
    [
      '\\begin{a}\n\\end{a}\n\n> \\begin{b}\n> [c]{.d}\n> \\end{b}\n>\n> [e]{.note}',
      NOTE,
    ],
    ['\\begin{a-b}\n[c]{.d}\n\\end{a-b}\n\n[e]{.note}', NOTE],
    ['a\n\\begin{b}\n[c]{.d}\n\\end{b}\n[e]{.note}', NOTE],
    ['\\begin{a}\n[b]{.c}\n\\end{a}  \n\n[d]{.note}', NOTE],
    ['\\begin{a}\n\\end{a} [b]{.note}', NOTE],
    ['\\begin{a}[b]{.c}\\end{a} [d]{.note}', NOTE],
    ['a \\begin{b}[c]{.d}\\end{b} [e]{.note}', NOTE],
    ['a|[b]{.note}|c\n---|---|---', NOTE],
    ['a \\footnote{See [b]{.c}} [d]{.note}', NOTE],
    ['a \\x{{b} [c]{.d}} [e]{.note}', NOTE],
    ['`[a]{.b}`{=latex} [c]{.note}', ['format latex', ...NOTE]],
  ],
  'text in braces': [
    ['a {.note}', []],
    ['[a] {.note}', []],
    ['f(a){b}', []],
    ['f(a){.b}', []],
    ['[a](b) (c){.d}', []],
    ['[a\\]{.b}', []],
    ['\\[a]{.b}', []],
    ['[a](b) \\[c]{.d}', []],
    ['\\[a](b){.c}', []],
    ['\\[a\\](b){.c}', []],
    ['[a\\](b){.c}', []],
    ['\\\\[a](b){.note}', NOTE],
    ['\\`a\\`{.b}', []],
    ['\\`a`{.b}', []],
    ['`a` \\`b`{.c}', []],
    ['[a]{.b\u00a0.c}', []],
    ['[a](b\\){.c}', []],
    ['a [^1]{.b}', []],
    ['[a]{.b c d}', []],
    ['[a]{.b 2}', []],
    ['::: {.b 2}', []],
    ['[a]{.5}', []],
    ['[a]{-1}', []],
    ['[a]{.b _c=d}', []],
    ['`a`{._b}', []],
    ['[a]{#5}', ['id #5']],
    ['[a]{.b title=" c"}', []],
    ['\\newcommand{\\x}[1]{#1}', []],
    ['\\x[a=b]{.c}', []],
    ['\\newcommand{\\x}[2][blue]{#1}', []],
    ['\\newcommand*{\\x}[12]{#1}', []],
    ['\\x[3cm][c]{#1}', []],
    ['\\newtcolorbox{note}[1][]{breakable=true}', []],
    ['`[a]{.b}`', []],
    ['<b>a</b> `[b]{.c}` [d]{.note}', NOTE],
    ['- <b>a</b> ``[b]{.c} ` `` `d`{.note}', NOTE],
    ['<td>`[a]{.b}`</td>', []],
    ['<div>\n`[a]{.b}` c [d]{.note}\n</div>', NOTE],
    ['<b>a</b> b\nc `[a]{.b}`', []],
    ['<div>\n```\n[a]{.b}\n::: {.c}\n```\n[d]{.note}\n</div>', NOTE],
    ['<div>\n<!--\n```\n[a]{.b}\n```\n[c]{.d}\n-->\n[d]{.note}', NOTE],
    ['<pre><code>[a]{.b}</code></pre> [c]{.note}', NOTE],
    ['<b>a</b> <textarea>[a]{.b}</textarea>', []],
    ['<div>\n<pre>\n[a]{.b}\n::: {.c}\n</pre>\n[d]{.note}\n</div>', NOTE],
    ['<pre>\n[a]{.b}\n\n::: {.c}\n</pre>\n\n[d]{.note}', NOTE],
    ['> <pre>\n> [a]{.b}\n> </pre>\n>\n> [d]{.note}', NOTE],
    ['| ~ a | b |\n|---|---|\n| [c]{.note} | d |', NOTE],
    ['    <b>a</b> [b]{.c}', []],
    ['<pre>a</pre> `[b]{.c}` [d]{.note}', NOTE],
    ['- a\n\n      <b>a</b> [b]{.note}', NOTE],
    ['<div>\n~~~ lua\n::: {.c}\n~~~\n</div>', []],
    ['- <b>a</b>\n  `[a]{.b}` *c*', []],
  ],
  'what is half typed': [
    ['::: {.note ti', [...FENCE, ...NOTE]],
    ['::: {.note ti}', [...FENCE, ...NOTE]],
    ['::: {.note .}', [...FENCE, ...NOTE]],
    ['[a]{.note title="b c', [...NOTE, 'attribute title', 'value "b c']],
    ['[a]{.note title="b}', [...NOTE, 'attribute title', 'value "b']],
    [
      '::: {.note title="b c\n\nText.',
      [...FENCE, ...NOTE, 'attribute title', 'value "b c'],
    ],
  ],
};

for (const [name, samples] of Object.entries(SAMPLES)) {
  test(`${name} is colored as Pandoc reads it`, () => {
    for (const [text, colors] of samples) {
      assert.deepEqual(kindsOf(text), colors, text);
    }
  });
}

test('a fence has the color of a keyword, not of punctuation', () => {
  const [fence] = tokensOf('::: note');
  assert.equal(fence.scopes.at(-1), 'keyword.control.div.pandoc');
});

test("a span's brackets are marked, and its text is text", () => {
  const marked = (/** @type {string} */ text) =>
    tokensOf(text)
      .filter((t) => t.scopes.some((s) => /definition\.span|link/.test(s)))
      .map((t) => t.text);
  for (const text of [
    '[a]{.b}',
    'a [b c]{.d}',
    'a [^b^]{.c}',
    '- [a b]{.c}',
    '# A [b]{.c}',
    '| a | [b]{.c} |',
    '[a\nb]{.c}',
  ]) {
    assert.deepEqual(
      marked(text),
      text.includes('\n') ? [']'] : ['[', ']'],
      text,
    );
  }
  assert.deepEqual(marked('[a [b c] d]{.e}'), ['[', ']']);
  for (const link of ['[a](b)', '[a][b]', '[a b][c]', '![a](b)']) {
    assert.deepEqual(marked(`${link}{.c}`), marked(link), link);
  }
});

test("Markdown's own colors stay", () => {
  const plain = (/** @type {string} */ text) =>
    tokensOf(text)
      .map((t) => ({
        ...t,
        scopes: t.scopes.filter((s) => !/^meta\.(foot|def)/.test(s)),
      }))
      .filter((t) => !t.scopes.some((s) => s.includes('.pandoc')));
  const scopesOf = (/** @type {string} */ text, /** @type {string} */ piece) =>
    plain(text).find((t) => t.text.includes(piece))?.scopes;
  assert.deepEqual(scopesOf('# A *b* {.note}', 'b'), scopesOf('# A *b*', 'b'));
  assert.deepEqual(scopesOf('::: note\n**a**', 'a'), scopesOf('**a**', 'a'));
  assert.deepEqual(
    scopesOf('::: {.b\n.c}\n---', '---'),
    scopesOf('a\n\n---', '---'),
  );
  for (const note of [
    '[^1]: *a*',
    '[^1]: b\n\n    *a*',
    '[^1]:\t*a*',
    '[^1]:    *a*',
    'b\n:\t*a*',
    'b\n:    *a*',
    'b\n:   c\n\n    *a*',
  ]) {
    assert.deepEqual(scopesOf(note, 'a'), scopesOf('b *a*', 'a'), note);
  }
  for (const before of [
    '<style>\na { b: c }\n</style>',
    '<pre>\n<b>x</b>\n\n</pre>',
    '> <script>\n> x\n> </script>',
    '<div>\n</div>',
  ]) {
    assert.deepEqual(
      scopesOf(`${before}\n\n# *a* {.b}`, 'a'),
      scopesOf('# *a*', 'a'),
      before,
    );
  }
  for (const cell of ['<b>x</b>', '~ x', ': x']) {
    assert.deepEqual(
      scopesOf(`| ${cell} | y |\n|---|---|\n| *a* | b |`, 'a'),
      scopesOf('| x | y |\n|---|---|\n| *a* | b |', 'a'),
      cell,
    );
  }
  for (const marks of ['*', '**']) {
    assert.deepEqual(
      scopesOf(`${marks}\\x${marks} q`, 'q'),
      scopesOf('a q', 'q'),
      marks,
    );
  }
  for (const before of ['\\newpage', '\\newcommand{\\x}{y}', '\\x{y}']) {
    assert.deepEqual(
      scopesOf(`${before}[q](b)`, 'q'),
      scopesOf('a [q](b)', 'q'),
      before,
    );
  }
  for (const start of ['', '- ', '> ']) {
    assert.deepEqual(
      scopesOf(`${start}\\x[p. 1]{b} *a*`, 'a'),
      scopesOf(`${start}\\x *a*`, 'a'),
      start,
    );
    assert.deepEqual(
      scopesOf(`${start}[b c]{.d} *q*`, 'q'),
      scopesOf(`${start}b *q*`, 'q'),
      start,
    );
  }
  for (const [ours, theirs] of [
    ['``` {.lua}', '```'],
    ['```{.python .numberLines}', '```python'],
    ['```{.jsx}', '```js'],
    ['```{.jsonc}', '```jsonc'],
    ['```{.json .numberLines}', '```json'],
    ['```{.python3 #b}', '```python'],
    ['```{.R}', '```r'],
    ['```{.ruby}', '```ruby'],
    ['```{.rust}', '```rust'],
    ['```{.bash-session}', '```bash'],
  ]) {
    assert.deepEqual(
      scopesOf(`${ours}\nq = 1\n\`\`\``, 'q'),
      scopesOf(`${theirs}\nq = 1\n\`\`\``, 'q'),
      ours,
    );
  }
});

/** @type {[string, string, string | undefined][]} A text, a piece, its language. */
const EMBEDDED = [
  ['```{=latex}\n\\q\n```', 'q', 'block.latex'],
  ['```{=tex}\n\\q\n```', 'q', 'block.latex'],
  ['```{.latex}\n\\q\n```', 'q', 'block.latex'],
  ['```{=html}\n<q>\n```', 'q', 'block.html'],
  ['```{=html5}\n<q>\n```', 'q', 'block.html'],
  ['```{.yaml #a}\nq: 1\n```', 'q', 'block.yaml'],
  ['```{=typst}\nq\n```', 'q', undefined],
  ['`\\q`{=latex}', 'q', 'inline.latex'],
  ['`` `\\q ``{=tex}', 'q', 'inline.latex'],
  ['`<q>`{=html}', 'q', 'inline.html'],
  ['`q`{=typst}', 'q', undefined],
  ['`q`{.latex}', 'q', undefined],
  ['a \\q{b}', 'q', 'inline.latex'],
  ['a \\b[c]{*q*}', 'q', 'inline.latex'],
  ['a \\b{c\\}*q*}', 'q', 'inline.latex'],
  ['# A \\b{*q*}', 'q', 'inline.latex'],
  ['a \\\\q{b}', 'q', undefined],
  ['a \\b{c} q', 'q', undefined],
  ['\\begin{a}\n*q*\n\\end{a}', 'q', 'block.latex'],
  ['\\begin{a}\n\\begin{b}\n\\end{b}\n*q*\n\\end{a}', 'q', 'block.latex'],
  ['\\begin{a}*q*\\end{a}', 'q', 'inline.latex'],
  ['|\\b{*q*}|c|\n|---|---|', 'q', 'inline.latex'],
  ['\\begin {a}\n*q*\n\\end {a}', 'q', 'block.latex'],
  ['a \\b*{*q*}', 'q', 'inline.latex'],
  ['[a\\\\q](b)', 'q', undefined],
  ['a \\b[c [d]]{q}', 'q', undefined],
  ['\\begin{a-b2}\n*q*\n\\end{a-b2}', 'q', 'block.latex'],
  ['- \\begin{a}\n  *q*\n  \\end{a}', 'q', 'block.latex'],
  ['> \\begin{a}\n>\n> *q*\n> \\end{a}', 'q', 'block.latex'],
  ['\\begin{a}{\n\n::: b\nq', 'q', undefined],
  ['    \\begin{a}\n    *q*', 'q', undefined],
];

test("raw text has its own language's colors", () => {
  for (const [text, piece, language] of EMBEDDED) {
    const token = tokensOf(text).findLast((t) => t.text.includes(piece));
    const embedded = token?.scopes.findLast((s) =>
      s.startsWith('meta.embedded'),
    );
    assert.equal(embedded, language && `meta.embedded.${language}`, text);
  }
});

test("an environment's `\\end` has the colors of its `\\begin`", () => {
  for (const name of ['center', 'figure*', 'equation', 'tabular']) {
    const tokens = tokensOf(`\\begin{${name}}\na\n\\end{${name}}`);
    const [begin, end] = [0, 2].map((line) =>
      tokens
        .filter((t) => t.line === line)
        .map((t) => [t.text.replace('begin', 'end'), t.scopes.at(-1)]),
    );
    assert.deepEqual(end, begin, name);
  }
});

test('Markdown after a TeX environment has its own colors', () => {
  const last = (/** @type {string} */ text) => {
    const all = tokensOf(text);
    return all.filter((t) => t.line === all.at(-1)?.line).map((t) => t.scopes);
  };
  for (const end of ['{a}', '{a}  ', '{a} b', ' {a}']) {
    assert.deepEqual(
      last(`\\begin{a}\n\\end${end}\n\n*a* [b]{.c}`),
      last('b\n\n*a* [b]{.c}'),
    );
  }
});

const CORPUS = new URL(
  '../../../../packages/prettier-plugin-pandoc/test/corpus/',
  import.meta.url,
);

// Small caps are an element, and a fence right under a paragraph's text is its text.
const NOT_CLASSES = ['smallcaps', 'not-a-div'];

// A code block of Markdown: its classes are no document's.
const SAMPLE = /^(`{3,})(?:markdown|md)\n[\s\S]*?^\1$/gm;

/**
 * The strings anywhere in `value`.
 *
 * @param {unknown} value
 * @returns {string[]}
 */
function stringsIn(value) {
  if (typeof value === 'string') return [value];
  if (typeof value !== 'object' || value === null) return [];
  return Object.values(value).flatMap(stringsIn);
}

test('each class colored in the corpus is one Pandoc reads', () => {
  let count = 0;
  for (const file of readdirSync(CORPUS).filter((f) => f.endsWith('.md'))) {
    const text = readFileSync(new URL(file, CORPUS), 'utf8');
    const read = new Set([...stringsIn(readMarkdown(text)), ...NOT_CLASSES]);
    for (const color of kindsOf(text.replace(SAMPLE, ''))) {
      const [, name] = color.match(/^class \.?(?!-$)(.*)$/) ?? [];
      if (!name) continue;
      count++;
      assert.ok(read.has(name), `${file}: ${name}`);
    }
  }
  assert.ok(count > 20);
});

test('a long line is no slower than it is long', () => {
  for (const text of [
    `[a]{${'.a.b:c-'.repeat(5000)} !`,
    `::: {${'a=b '.repeat(5000)} !}`,
    `${'['.repeat(2000)}a${']{.b'.repeat(2000)}`,
    '[a](b){.c} '.repeat(1500),
    '[a]{.b} `c`{.d} \\[e] '.repeat(1500),
    `<b>a</b> ${'`b`{.c} '.repeat(1500)}`,
    `<b>a</b> ${'`'.repeat(3000)}`,
    '`'.repeat(3000),
    `[a](${'b'.repeat(900)}){.c} `.repeat(30),
    `(${'a'.repeat(900)}){.c} `.repeat(30),
    '\\x{a}[b]{.c} '.repeat(3000),
    '\\x{'.repeat(3000),
    `a ${'\\begin{a} '.repeat(3000)}`,
    `|${'[a]{.b}|'.repeat(1000)}`,
    `|${'\\x{a}|'.repeat(1000)}`,
    `\\x${'[a'.repeat(3000)}`,
    `\\x${'{{a}'.repeat(3000)}`,
    '`\\x`{=tex} '.repeat(1500),
    `\\begin{a}${'{'.repeat(3000)}`,
  ]) {
    const start = performance.now();
    kindsOf(text);
    assert.ok(performance.now() - start < 2000, text.slice(0, 20));
  }
});
