// Pandoc's JSON with source positions: where Pandoc's `sourcepos` puts each
// element, and Pandoc's tree once they are removed.

// @ts-nocheck

import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { test } from 'node:test';
import {
  readMarkdown,
  toSources,
  withoutSpans,
  withPositions,
} from '../src/index.js';
import { pandocFiles, TAB_STOPS } from './helpers/oracle.js';

const CORPUS = new URL(
  '../../prettier-plugin-pandoc/test/corpus/',
  import.meta.url,
);

const WITH_ATTRIBUTES = new Set([
  'Code',
  'CodeBlock',
  'Div',
  'Figure',
  'Header',
  'Image',
  'Link',
  'Span',
  'Table',
]);

/** @typedef {ReturnType<typeof withPositions>} Tree */

/**
 * Files of `texts`, named `f0.md` on.
 *
 * @param {string[]} texts
 * @returns {{path: string, text: string}[]}
 */
const filesOf = (texts) => texts.map((text, k) => ({ path: `f${k}.md`, text }));

/**
 * `files` read as one document, and its JSON with source positions.
 *
 * @param {{path: string, text: string}[]} files
 * @param {{tabStop?: number, attribute?: string}} [options]
 * @returns {{doc: ReturnType<typeof readMarkdown>, tree: Tree}}
 */
const read = (files, { tabStop, attribute } = {}) => {
  const { text, sources } = toSources(files);
  const doc = readMarkdown(text, { tabStop, sources });
  return { doc, tree: withPositions(doc, files, { tabStop, attribute }) };
};

/**
 * Each element's constructor and position, `sourcepos`'s wrappers left out.
 *
 * @param {Tree | import('./helpers/oracle.js').Ast} tree
 * @param {string} [attribute]
 * @returns {[string, string | undefined][]}
 */
function positionsIn(tree, attribute = 'data-pos') {
  const out = [];
  JSON.stringify(tree, (_, v) => {
    if (WITH_ATTRIBUTES.has(v?.t)) {
      const attributes = v.c[v.t === 'Header' ? 1 : 0][2];
      if (!attributes.some(([name]) => name === 'wrapper')) {
        out.push([v.t, attributes.find(([name]) => name === attribute)?.[1]]);
      }
    }
    return v;
  });
  return out;
}

/**
 * A tree without its positions.
 *
 * @param {Tree} tree
 * @param {string} [attribute]
 * @returns {Tree}
 */
const removed = (tree, attribute = 'data-pos') =>
  JSON.parse(
    JSON.stringify(tree, (_, v) => {
      if (!WITH_ATTRIBUTES.has(v?.t)) return v;
      const at = v.t === 'Header' ? 1 : 0;
      const [id, classes, attributes] = v.c[at];
      const others = attributes.filter(([name]) => name !== attribute);
      return { t: v.t, c: v.c.with(at, [id, classes, others]) };
    }),
  );

// Read alike as CommonMark, each element inline and on one line, where the
// two cover the same text.
const ALIKE = {
  // No accent that composes: the CommonMark reader reads its text as NFC.
  'code points': ['x\u0301 漢 😀 `x` [l](u "t")\n'],
  'the last line unended': ['no newline [end](u)'],
  tabs: ['a\t`x`\tb\t[l](u)\n\nabcde\t`y`\n'],
  'a byte order mark': ['\ufeff`x` [l](u)\n\n`y`\n'],
  'carriage returns': ['`x`\r\n`y`\r\n\r\n[l](u)\r\n'],
  'a carriage return in a line': ['a\r `x`\n'],
  'in containers': ['> - a `x`\n>\n>   b [l](u)\n'],
  files: ['`x`\n', '', '\ufeffa\t`y`', '![i](u) z\n'],
};

for (const [name, texts] of Object.entries(ALIKE)) {
  for (const tabStop of TAB_STOPS) {
    test(`as sourcepos: ${name}, tab stop ${tabStop}`, () => {
      const files = filesOf(texts);
      const { ast } = pandocFiles(files, tabStop, 'commonmark_x+sourcepos');
      const ours = positionsIn(read(files, { tabStop }).tree);
      assert.notEqual(ours.length, 0);
      assert.deepEqual(ours, positionsIn(ast));
    });
  }
}

test('one range, to where the text ends', () => {
  const { tree } = read(
    filesOf([
      '# A\n\n> [a\n> b](u) `c`{.d}\n\n![i](u)\n\n| a |\n|---|\n| b |\n',
    ]),
  );
  assert.deepEqual(positionsIn(tree), [
    ['Header', 'f0.md@1:1-1:4'],
    ['Link', 'f0.md@3:3-4:8'],
    ['Code', 'f0.md@4:9-4:16'],
    ['Figure', 'f0.md@6:1-6:8'],
    ['Image', 'f0.md@6:1-6:8'],
    ['Table', 'f0.md@8:1-10:6'],
  ]);
});

test('a range in each file an element covers text of', () => {
  const files = filesOf(['::: d\n\na\n', '', 'b [l](u)\n', 'c\n\n:::\n']);
  assert.deepEqual(positionsIn(read(files).tree), [
    ['Div', 'f0.md@1:1-4:1;f2.md@1:1-2:1;f3.md@1:1-3:4'],
    ['Link', 'f2.md@1:3-1:9'],
  ]);
});

test('the attribute last, in place of one so named', () => {
  const files = filesOf(['`x`{data-pos=mine a=b}\n']);
  const attributes = (tree) => tree.blocks[0].c[0].c[0][2];
  assert.deepEqual(attributes(read(files).tree), [
    ['a', 'b'],
    ['data-pos', 'f0.md@1:1-1:23'],
  ]);
  assert.deepEqual(attributes(read(files, { attribute: 'k/pos' }).tree), [
    ['data-pos', 'mine'],
    ['a', 'b'],
    ['k/pos', 'f0.md@1:1-1:23'],
  ]);
});

test('metadata goes without', () => {
  const { doc, tree } = read(filesOf(['% A `c`\n\n---\nt: "[l](u)"\n---\n']));
  assert.deepEqual(tree.meta, withoutSpans(doc).meta);
});

test('over the corpus: each element has one, and nothing else differs', () => {
  const names = readdirSync(CORPUS).filter((f) => f.endsWith('.md'));
  for (const name of names) {
    const text = readFileSync(new URL(name, CORPUS), 'utf8');
    const { doc, tree } = read([{ path: name, text }]);
    for (const [t, position] of positionsIn(tree)) {
      assert.match(position ?? '', /@\d+:\d+-\d+:\d+$/, `${name}: ${t}`);
    }
    assert.equal(
      JSON.stringify(removed(tree)),
      JSON.stringify(withoutSpans(doc)),
      name,
    );
  }
});
