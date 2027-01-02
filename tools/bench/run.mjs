// Benchmark pandoc-parser, the plugin and pandoc-lint: each case's median time
// over its runs, printed and written to `.scratch/bench/<LABEL>.json` for
// `compare.mjs`. ROOT benchmarks another checkout, a baseline worktree;
// the documents always come from this one, so both measure the same input.
// COMMIT names the commit measured; the image has no git to ask.
//
//   node tools/bench/run.mjs [WHAT] [LABEL] [RUNS]
//
// WHAT: parser, plugin, lint or all (default). LABEL names the result (default
// HEAD).

import { mkdirSync, writeFileSync } from 'node:fs';
import * as prettier from 'prettier';
import { corpusOf } from '../lib/corpus.mjs';
import { args, load } from '../lib/run.mjs';
import { median } from './median.mjs';

const { what, label, runs } = args({ what: 'all', label: 'HEAD', runs: '5' });
const HERE = new URL('../..', import.meta.url).pathname;

const corpus = corpusOf(HERE)
  .map(({ text }) => text)
  .join('\n\n');

/**
 * The texts `part` gives for each number from 0 up to `k`, itself left out, a
 * line break between two.
 *
 * @param {number} k
 * @param {(i: number) => string} part
 * @returns {string}
 */
const times = (k, part) =>
  Array.from({ length: k }, (_, i) => part(i)).join('\n');

/**
 * What is timed: the corpus, and documents of one costly kind each.
 *
 * @type {Record<string, string>}
 */
const DOCUMENTS = {
  corpus,
  'corpus x10': Array(10).fill(corpus).join('\n\n'),
  // A read slower per character than x10's is no longer linear.
  'corpus x20': Array(20).fill(corpus).join('\n\n'),
  prose: times(
    3000,
    (i) =>
      `Paragraph ${i} with *emphasis*, a [link](u) and \`code\` that runs on\nfor a second line of ordinary prose.\n\n- an item\n- another\n`,
  ),
  'mid-line environments': times(
    3000,
    (i) =>
      `Para ${i} with \\begin{x}an env\\end{x} and more text here.\n\n\\begin{y}\nblock\n\\end{y}\n`,
  ),
  'command runs': times(
    3000,
    (i) =>
      `\\newpage \\vspace{1em}\n\\section{S ${i}} text after\n\nPara ${i} \\emph{x}.\n`,
  ),
  containers: times(
    3000,
    (i) =>
      `Term ${i}\n: def ${i} with *x*\nlazy\n\n  more ${i}\n\n      code\n\n: second\n  > q\n\n- item ${i}\n  b\n`,
  ),
};

/**
 * What the lint alone reads closely: div openers it has a finding on, and braces
 * it reads more than one way.
 *
 * @type {Record<string, string>}
 */
const OPENERS = {
  'openers misspelt': times(
    500,
    () => '::: {.a title="Foo bar}\n\nText.\n\n:::\n',
  ),
  'openers in one paragraph': times(300, () => 'Text\n::: {.a title="Foo}\nx'),
  'quotes that close below': times(
    500,
    () => '::: {.a title="Foo}\nUse "x" now.\n:::\n',
  ),
  'divs never closed': times(300, () => '::: {.a b=c}\n\nx\n'),
  'long braces, quotes': `::: {.a ${'b="c '.repeat(1600)}}\n\nx\n\n:::\n`,
  'long braces, colons': `::: {.a ${'b:c; '.repeat(3000)}}\n\nx\n\n:::\n`,
};

/**
 * The median of `runs` timings of `f`, in milliseconds, after one run to warm
 * up.
 *
 * @param {() => unknown} f
 * @returns {Promise<number>}
 */
async function timeOf(f) {
  await f();
  const ms = [];
  for (let k = 0; k < Number(runs); k++) {
    const start = performance.now();
    await f();
    ms.push(performance.now() - start);
  }
  return median(ms);
}

const results = {};

/**
 * Keep a case's time, and print it.
 *
 * @param {string} name
 * @param {number} ms
 * @param {number} chars The length of what was read.
 */
const record = (name, ms, chars) => {
  results[name] = { ms: Math.round(ms * 10) / 10, chars };
  const perChar = ((ms * 1e6) / chars).toFixed(0);
  console.log(
    `${name.padEnd(44)} ${ms.toFixed(1).padStart(9)}ms ${perChar.padStart(6)}ns/char`,
  );
};

if (what === 'parser' || what === 'all') {
  const parser = await load('packages/pandoc-parser/src/index.js');
  // The combinator core alone: a floor, a tokenizer mixing alternatives,
  // and a lookahead on every character.
  const line =
    'Paragraph with **strong** text, a [link](u) and `code` that runs on, ';
  const text = `${line}\n`.repeat(Math.ceil(380_000 / (line.length + 1)));
  const core = await load('packages/pandoc-parser/src/core.js');
  const { alt, attempt, FAIL, lookAhead, many, many1 } = core;
  const { notFollowedBy, parse, skipMany } = core;
  const { anyChar, char, letter, newline, oneOf, string } = await load(
    'packages/pandoc-parser/src/char.js',
  );
  const twoStars = string('**');
  const peekStars = lookAhead(twoStars);
  const notTick = notFollowedBy(char('`'));
  /**
   * The combinators timed, each over the whole text.
   *
   * @type {Record<string, import('../../packages/pandoc-parser/src/core.js').Parser<unknown>>}
   */
  const CORE = {
    'skipMany anyChar': skipMany(anyChar),
    tokens: many(
      alt(
        many1(letter),
        many1(oneOf(' \t')),
        newline,
        attempt(string('**s')),
        anyChar,
      ),
    ),
    'lookahead per char': skipMany(
      alt(
        (ctx) => (peekStars(ctx) === FAIL ? FAIL : twoStars(ctx)),
        (ctx) => (notTick(ctx) === FAIL ? FAIL : anyChar(ctx)),
        char('`'),
      ),
    ),
  };
  for (const [name, p] of Object.entries(CORE)) {
    record(`core: ${name}`, await timeOf(() => parse(p, text)), text.length);
  }
  for (const [name, doc] of Object.entries(DOCUMENTS)) {
    const ms = await timeOf(() => parser.readMarkdown(doc));
    record(`read: ${name}`, ms, doc.length);
  }
}

if (what === 'plugin' || what === 'all') {
  const plugin = (await load('packages/prettier-plugin-pandoc/src/index.js'))
    .default;
  /**
   * `doc` as the plugin formats it.
   *
   * @param {string} doc
   * @param {'preserve' | 'always' | 'never'} proseWrap
   * @returns {Promise<string>}
   */
  const format = (doc, proseWrap) =>
    prettier.format(doc, {
      parser: 'markdown',
      plugins: [plugin],
      proseWrap,
    });
  for (const proseWrap of /** @type {const} */ ([
    'preserve',
    'always',
    'never',
  ])) {
    const ms = await timeOf(() => format(corpus, proseWrap));
    record(`format ${proseWrap}: corpus`, ms, corpus.length);
  }
  for (const [name, doc] of Object.entries(DOCUMENTS)) {
    if (name.startsWith('corpus')) continue;
    const part = doc.slice(0, 40_000);
    const ms = await timeOf(() => format(part, 'always'));
    record(`format always: ${name}`, ms, part.length);
  }
}

if (what === 'lint' || what === 'all') {
  const { lint } = await load('packages/pandoc-lint/src/index.js');
  const { corpus, prose } = DOCUMENTS;
  for (const [name, text] of Object.entries({ corpus, prose, ...OPENERS })) {
    const ms = await timeOf(() => lint([{ path: 'a.md', text }]));
    record(`lint: ${name}`, ms, text.length);
  }
}

const commit = process.env.COMMIT ?? 'unknown';
mkdirSync('.scratch/bench', { recursive: true });
const file = `.scratch/bench/${label}.json`;
writeFileSync(file, `${JSON.stringify({ label, commit, results }, null, 2)}\n`);
console.log(`${label} (${commit}): ${file}`);
