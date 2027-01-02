// The colors of annotations in comments, and that they are the spec's own.

import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { readAnnotations } from '@knight-owl-llc/pandoc-annotations';
import { BUILT_IN } from '../../../../packages/pandoc-annotations/src/read/alternatives.js';
import {
  ATTRIBUTE_FLAGS,
  CLASS_FLAGS,
} from '../../../../packages/pandoc-annotations/src/read/declarations.js';
import { TAGS as SPEC_TAGS } from '../../../../packages/pandoc-annotations/src/read/tags.js';
import { ELEMENTS, FLAGS, TAGS, TYPES } from '../../src/grammar/annotations.js';
import { kindsOf, tokensOf } from './tokens.js';

const CLASS = ['tag @class', 'class note'];

test("the tags, flags and types are the reader's", () => {
  assert.deepEqual(Object.keys(TAGS).sort(), [...SPEC_TAGS].sort());
  assert.deepEqual(
    [...ELEMENTS, ...FLAGS].sort(),
    [...new Set([...CLASS_FLAGS, ...ATTRIBUTE_FLAGS])].sort(),
  );
  assert.deepEqual(TYPES, [...BUILT_IN]);
});

/** @type {[string, string[]][]} */
const LINES = [
  ['@class note', CLASS],
  [
    '@class note : base (div, empty, restricted) - A (span) = b.',
    [...CLASS, 'parent base', 'flag div', 'flag empty', 'flag restricted'],
  ],
  ['@class note (dib)', CLASS],
  ['@element image, div - a span', ['tag @element', 'flag image', 'flag div']],
  [
    '@attr xml:lang (required)',
    ['tag @attr', 'attribute xml:lang', 'flag required'],
  ],
  [
    '@attr a : "b - c" | integer(2..4) | size | align.style = "d e" - "f"',
    [
      'tag @attr',
      'attribute a',
      'value "b - c"',
      'type integer',
      'number 2',
      'number 4',
      'type size',
      'class align',
      'attribute style',
      'value "d e"',
    ],
  ],
  ['@attr a = b', ['tag @attr', 'attribute a', 'value b']],
  [
    '@type size : number(0..1)',
    ['tag @type', 'type size', 'type number', 'number 0', 'number 1'],
  ],
  ['| "left" - Flush left.', ['value "left"']],
  ['| center', ['type center']],
  ['| a | b |', []],
  ['@see https://a.b/c', ['tag @see', 'link https://a.b/c']],
  ['@see the manual', ['tag @see']],
  ['@deprecated use `b`', ['tag @deprecated']],
  ['@atr a', []],
  ['@classes a', []],
  ['see @class note', []],
];

test('each line of an annotation is colored, in Markdown and in YAML', () => {
  for (const [line, expected] of LINES) {
    assert.deepEqual(kindsOf(`<!--\n${line}\n-->`), expected, line);
    assert.deepEqual(kindsOf(`<!-- ${line} -->`), expected, line);
    assert.deepEqual(kindsOf(`> <!--\n> ${line}\n> -->`), expected, line);
    assert.deepEqual(kindsOf(`# ${line}`, 'yaml'), expected, line);
    assert.deepEqual(kindsOf(`\`\`\`yaml\n# ${line}\n\`\`\``), expected, line);
    assert.deepEqual(
      kindsOf(`> \`\`\`yaml\n> # ${line}\n> \`\`\``),
      expected,
      line,
    );
    assert.deepEqual(
      kindsOf(`a:\n  # ${line}\n  b: c`, 'yaml'),
      expected,
      line,
    );
  }
});

test('a comment that is no annotation keeps its color', () => {
  for (const text of [
    '<!--\n# @class note\n-->',
    '```html\n<!-- @class note -->\n```',
    '```python\n# @class note\n```',
    '```md\n---\n# @class note\n---\n```',
    '---\n# @class note\na: b\n---',
    '@class note',
  ]) {
    assert.deepEqual(kindsOf(text), [], text);
  }
  for (const text of [
    'a: b # @class note',
    '# # @class note',
    'a: |\n  # @class note',
  ]) {
    assert.deepEqual(kindsOf(text, 'yaml'), [], text);
  }
});

test('a comment still ends where it did', () => {
  for (const line of [
    '@class note',
    '@class note : base',
    '@class note (div',
    '@attr a : "b',
    '@attr a : "b\\',
    '@attr a : integer(1..4',
    '@attr a : b(1',
    '@attr a : b',
    '@attr a = b',
    '@see https://a.b',
  ]) {
    const after = tokensOf(`<!-- ${line}--> b) "c"\nText`).at(-1);
    assert.ok(!after?.scopes.some((s) => s.startsWith('comment')), line);
  }
});

test('no tag, name or value has only scopes that themes mute in a comment', () => {
  const text = '<!-- @attr a (fixed) : "b" | c.d | e | text = f -->';
  const muted =
    /^(comment|punctuation|string|storage\.type|support\.class|entity\.name\.type|variable)/;
  for (const { text: piece, scopes } of tokensOf(text)) {
    if (!scopes.some((s) => s.includes('.pandoc') && !s.startsWith('meta')))
      continue;
    assert.doesNotMatch(scopes.at(-1) ?? '', muted, piece);
  }
});

test("the text keeps the comment's color", () => {
  const text = tokensOf('<!-- @class note - A note. -->').find((t) =>
    t.text.includes('A note'),
  );
  assert.deepEqual(text?.scopes.slice(1), ['comment.block.html']);
});

test("each name Pandoc's annotations declare is colored where it is", () => {
  const file = new URL(
    '../../../../packages/pandoc-annotations/src/pandoc/annotations.md',
    import.meta.url,
  );
  const text = readFileSync(file, 'utf8');
  const starts = text.split('\n').reduce(
    (all, line) => {
      all.push((all.at(-1) ?? 0) + line.length + 1);
      return all;
    },
    [0],
  );
  const tokens = new Map(
    tokensOf(text).map((t) => [starts[t.line] + t.start, t]),
  );
  const { classes, elements } = readAnnotations(text);
  const attributes = [...classes, ...elements].flatMap((d) => d.attributes);
  assert.ok(classes.length > 10 && attributes.length > 10);
  for (const [declared, scope] of /** @type {const} */ ([
    [classes, 'entity.name.type.class.pandoc'],
    [elements, 'constant.language.annotation.pandoc'],
    [attributes, 'entity.other.attribute-name.pandoc'],
  ])) {
    for (const { name, start } of declared) {
      const token = tokens.get(start);
      assert.equal(token?.text, name);
      assert.ok(token.scopes.includes(scope), name);
    }
  }
});
