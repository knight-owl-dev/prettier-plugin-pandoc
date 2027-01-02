// The fuzzers' checks, each given a fault to find: a stand-in for the plugin, the
// parser or the lint that has it. Pandoc's reads are its own.

import assert from 'node:assert/strict';
import { suite, test } from 'node:test';
import * as module from '../packages/pandoc-lint/src/index.js';
import { misreads } from '../packages/pandoc-lint/src/misreads.js';
import * as parser from '../packages/pandoc-parser/src/index.js';
import * as log from '../packages/pandoc-parser/test/helpers/log.js';
import * as spans from '../packages/pandoc-parser/test/helpers/spans.js';
import plugin from '../packages/prettier-plugin-pandoc/src/index.js';
import { crashCheck, LintChecks } from '../tools/fuzz/checks/lint.mjs';
import { compareCheck } from '../tools/fuzz/checks/lint-compare.mjs';
import { parserCheck } from '../tools/fuzz/checks/parser.mjs';
import { printCheck } from '../tools/fuzz/checks/print.mjs';
import { verdictsOn } from '../tools/fuzz/checks/verdict.mjs';
import { smallest } from '../tools/fuzz/smallest.mjs';
import {
  Crash,
  finderOf,
  linterOf,
  printerOf,
  Refusal,
  readerOf,
} from '../tools/fuzz/subject.mjs';

/** @typedef {import('../tools/fuzz/cases.mjs').Case} Case */
/** @typedef {import('../tools/fuzz/checks/verdict.mjs').Verdict} Verdict */
/** @typedef {typeof module.lint} Lint */

/**
 * A verdict's kinds of failure.
 *
 * @param {Verdict} verdict
 * @returns {string[]}
 */
const kindsOf = ({ failures }) => failures.map(({ kind }) => kind);

/**
 * Throw `error`, where an expression is wanted.
 *
 * @param {Error} error
 * @returns {never}
 */
const fail = (error) => {
  throw error;
};

suite('fuzz-print', () => {
  // YAML Pandoc refuses.
  const REFUSED = '---\na: [\n---\n';
  const crash = (text) => new Crash(text, new TypeError('x'));
  const refusal = (text) => new Refusal(text, new Error('x'));
  /**
   * What the plugin might do, by name: `doc`, its format, and what is found.
   *
   * @type {Record<string, {doc?: string, format: (doc: string) => string, kinds: string[], note?: string}>}
   */
  const PLUGINS = {
    'changes nothing': { format: (doc) => doc, kinds: [] },
    'changes the layout': {
      format: (doc) => doc.replace('\nb', ' b'),
      kinds: [],
      note: 'changed',
    },
    'changes the text': {
      format: (doc) => doc.replace('a', 'c'),
      kinds: ['misread'],
      note: 'changed',
    },
    'never settles': {
      format: (doc) => doc.replace(/\n$/, '\n\n'),
      kinds: ['unstable'],
      note: 'changed',
    },
    'crashes on a document': {
      format: (doc) => fail(crash(doc)),
      kinds: ['throw'],
    },
    'crashes on its output': {
      format: (doc) => (doc === 'a b\n' ? fail(crash(doc)) : 'a b\n'),
      kinds: ['throw'],
    },
    'refuses what Pandoc reads': {
      format: (doc) => fail(refusal(doc)),
      kinds: ['refused'],
    },
    'refuses its output, which Pandoc reads': {
      format: (doc) => (doc === 'a b\n' ? fail(refusal(doc)) : 'a b\n'),
      kinds: ['refused'],
    },
    'refuses what Pandoc refuses': {
      doc: REFUSED,
      format: (doc) => fail(refusal(doc)),
      kinds: [],
    },
    'makes what Pandoc refuses': {
      format: (doc) => (doc === REFUSED ? fail(refusal(doc)) : REFUSED),
      kinds: ['misread'],
      note: 'changed',
    },
  };
  for (const [name, stand] of Object.entries(PLUGINS)) {
    test(name, async () => {
      const { doc = 'a\nb\n', format, kinds, note } = stand;
      const check = await printCheck({ format: async (text) => format(text) });
      const [verdict] = await verdictsOn(check, [{ doc, tabStop: 4 }]);
      assert.deepEqual([kindsOf(verdict), verdict.note], [kinds, note]);
    });
  }

  test('a crash on a sample, which prettier swallows', async () => {
    const [[format, printer]] = Object.entries(plugin.printers);
    const embed = () => async () => fail(new TypeError('x'));
    const printers = { [format]: { ...printer, embed } };
    const check = await printCheck(printerOf({ ...plugin, printers }));
    const [verdict] = await verdictsOn(check, [{ doc: 'a\n', tabStop: 4 }]);
    assert.deepEqual(kindsOf(verdict), ['throw']);
  });

  test('a case beside one that crashes has its own verdict', async () => {
    const check = await printCheck({
      format: async (doc) => (doc === 'x\n' ? fail(crash(doc)) : 'c\n'),
    });
    const docs = ['c\n', 'x\n', 'b\n'];
    const verdicts = await verdictsOn(
      check,
      docs.map((doc) => ({ doc, tabStop: 4 })),
    );
    assert.deepEqual(verdicts.map(kindsOf), [[], ['throw'], ['misread']]);
  });
});

suite('fuzz-parser', () => {
  const { readMarkdown, readLaTeX } = parser;
  /**
   * What the parser might do, by name: the case, the parser's own functions it
   * has in place of ours, and what is found.
   *
   * @type {Record<string, {c?: Partial<Case>, has?: Partial<typeof parser>, kinds: string[], note?: string}>}
   */
  const PARSERS = {
    'reads as Pandoc does': { kinds: [] },
    'reads a tab as the CLI does': { c: { doc: '-\ta\n\n\tb\n' }, kinds: [] },
    'reads otherwise': {
      has: { readMarkdown: () => readMarkdown('other\n') },
      kinds: ['differ'],
    },
    'refuses what Pandoc reads': {
      has: {
        readMarkdown: () => fail(new parser.PandocParseError('x', 0, 1)),
      },
      kinds: ['differ'],
    },
    'refuses what Pandoc refuses': {
      c: { doc: '---\na: [\n---\n' },
      kinds: [],
      note: 'refused by Pandoc',
    },
    'refuses a macro loop, as Pandoc does': {
      c: { doc: '\\newcommand{\\x}{\\x}\n\na \\x b\n' },
      kinds: [],
      note: 'refused by Pandoc',
    },
    'refuses LaTeX that Pandoc refuses': {
      c: { doc: '\\begin{x}', format: 'latex' },
      kinds: [],
      note: 'refused by Pandoc',
    },
    'crashes on what Pandoc refuses': {
      c: { doc: '\\begin{x}', format: 'latex' },
      has: { readLaTeX: () => fail(new TypeError('x')) },
      kinds: ['throw'],
    },
    'fails other than by refusing, on what Pandoc refuses': {
      c: { doc: '---\na: [\n---\n' },
      has: { readMarkdown: () => fail(new Error('x')) },
      kinds: ['throw'],
    },
    'gives a span outside its parent': {
      has: {
        readMarkdown(text, options) {
          const read = readMarkdown(text, options);
          read.blocks[0].end = text.length + 1;
          return read;
        },
      },
      kinds: ['span'],
    },
    'maps a container to the wrong place': {
      has: {
        readMarkdown(text, options) {
          const read = readMarkdown(text, options);
          const [quote] = read.blocks;
          quote.c.contents.toInnerEnd = () => 0;
          return read;
        },
      },
      kinds: ['contents'],
    },
    'crashes on a container once read': {
      has: {
        readMarkdown(text, options) {
          const read = readMarkdown(text, options);
          const [quote] = read.blocks;
          quote.c.contents.toInnerStart = () => fail(new TypeError('x'));
          return read;
        },
      },
      kinds: ['throw'],
    },
    'logs nothing': {
      c: { doc: '[a]: u\n[a]: v\n' },
      has: {
        readMarkdown: (text, options) => ({
          ...readMarkdown(text, options),
          log: [],
        }),
      },
      kinds: ['log'],
    },
  };
  for (const [name, { c, has, kinds, note }] of Object.entries(PARSERS)) {
    test(name, async () => {
      const reader = readerOf({ ...parser, readLaTeX, ...has });
      const check = parserCheck(reader, { ...spans, ...log });
      const found = { doc: '> a *b*\n', tabStop: 4, ...c };
      const [verdict] = await verdictsOn(check, [found]);
      assert.deepEqual([kindsOf(verdict), verdict.note], [kinds, note]);
    });
  }

  test('a case beside one that crashes as it is judged', async () => {
    const withoutSpans = (read) =>
      read.blocks[0].t === 'BlockQuote'
        ? fail(new TypeError('x'))
        : parser.withoutSpans(read);
    const reader = readerOf({ ...parser, withoutSpans });
    const check = parserCheck(reader, { ...spans, ...log });
    const docs = ['a\n', '> b\n', 'c\n'];
    const verdicts = await verdictsOn(
      check,
      docs.map((doc) => ({ doc, tabStop: 4 })),
    );
    assert.deepEqual(verdicts.map(kindsOf), [[], ['throw'], []]);
  });
});

/**
 * The lint's checks, with `has` in place of the lint's own functions.
 *
 * @param {{lint?: Lint, misreads?: typeof misreads}} [has]
 * @returns {LintChecks}
 */
function lintChecks(has = {}) {
  const reader = readerOf(parser);
  return new LintChecks({
    ...reader,
    ...linterOf({ lint: has.lint ?? module.lint }),
    ...finderOf({ misreads: has.misreads ?? misreads }, reader),
    RULES: module.RULES,
    attributesEnd: parser.attributesEnd,
  });
}

/**
 * A lint that reports nothing.
 *
 * @type {Lint}
 */
const silent = () => [];

/**
 * The lint, with `f` making of each of its diagnostics another.
 *
 * @param {(d: ReturnType<Lint>[number]) => Partial<ReturnType<Lint>[number]>} f
 * @returns {Lint}
 */
const lintWith = (f) => (files, options) =>
  module
    .lint(files, options)
    .map((d) => /** @type {typeof d} */ ({ ...d, ...f(d) }));

/**
 * `misreads`, with `f` making of each finding another.
 *
 * @param {(m: ReturnType<typeof misreads>[number]) => Record<string, unknown>} f
 * @returns {typeof misreads}
 */
const misreadsWith =
  (f) =>
  (...args) =>
    misreads(...args).map((m) => /** @type {typeof m} */ ({ ...m, ...f(m) }));

suite('fuzz-lint', () => {
  const BODY = '\n\nx\n\n:::\n';
  const fragment = { doc: `::: {.a k: v}${BODY}`, at: 0 };
  const slip = {
    doc: `::: {.a title: "Foo b"}${BODY}`,
    at: 0,
    attr: /** @type {import('../packages/pandoc-parser/src/index.js').Attr} */ ([
      '',
      ['a'],
      [['title', 'Foo b']],
    ]),
  };
  const swallowed = {
    doc: 'Text\n::: {.a}\nx\n:::\n',
    at: 5,
    opener: '::: {.a}',
    apart: { doc: 'Text\n\n::: {.a}\nx\n:::\n', at: 6 },
  };
  const quote = {
    doc: `::: {.a alt="Foo b=c}${BODY}`,
    at: 0,
    unclosed: { key: 'alt', quote: '"', value: 'Foo' },
  };
  const block = { doc: '::: {.a title="Foo}\nUse "x" now.\n\n:::\n', at: 0 };
  const OPENERS = {
    fragments: fragment,
    slips: slip,
    swallowed,
    quotes: quote,
    blocks: block,
  };
  const KINDS = /** @type {(keyof typeof OPENERS)[]} */ (Object.keys(OPENERS));

  for (const kind of KINDS) {
    test(`${kind}: the lint holds`, () => {
      const verdict = lintChecks().verdict(kind, OPENERS[kind]);
      assert.deepEqual(verdict, { failures: [], note: 'held' });
    });
    test(`${kind}: a crash is a failure, a refusal from inside included`, () => {
      const error = new parser.PandocParseError('x', 0, 1);
      const checks = lintChecks({ lint: () => fail(error) });
      const verdict = checks.verdict(kind, OPENERS[kind]);
      assert.deepEqual(kindsOf(verdict), ['throw']);
    });
  }

  test('a crash on a line given is kept with that line', () => {
    const checks = lintChecks({
      lint: (files, options) =>
        files[0].text === fragment.doc
          ? module.lint(files, options)
          : fail(new TypeError('x')),
    });
    const [failure] = checks.verdict('fragments', fragment).failures;
    assert.equal(failure.kind, 'throw');
    assert.notEqual(failure.doc, fragment.doc);
    assert.match(failure.doc ?? '', /^::: \{/);
  });

  /**
   * A fault, and the kind of failure it is for an opener.
   *
   * @type {[string, keyof typeof OPENERS, Parameters<typeof lintChecks>[0], string][]}
   */
  const FAULTS = [
    ['a slip unreported', 'slips', { lint: silent }, 'missed'],
    ['a swallowed div unreported', 'swallowed', { lint: silent }, 'missed'],
    [
      'a swallowed div under another rule',
      'swallowed',
      { lint: lintWith(() => ({ rule: 'div-opener-as-text' })) },
      'missed',
    ],
    ['a lost div unreported', 'blocks', { lint: silent }, 'missed'],
    ['a quote unreported', 'quotes', { misreads: () => [] }, 'missed'],
    [
      'a sound pair reported',
      'quotes',
      { misreads: misreadsWith(() => ({ key: 'b' })) },
      'false',
    ],
    [
      'a line that opens no div',
      'fragments',
      { misreads: misreadsWith(() => ({ repair: { line: '::: {' } })) },
      'line',
    ],
    [
      'a line that means something else',
      'slips',
      { misreads: misreadsWith(() => ({ repair: { line: '::: {.b}' } })) },
      'line',
    ],
  ];
  for (const [name, kind, has, failure] of FAULTS) {
    test(name, () => {
      const verdict = lintChecks(has).verdict(kind, OPENERS[kind]);
      assert.deepEqual(kindsOf(verdict), [failure]);
    });
  }
});

suite('fuzz-lint-compare', () => {
  const doc = 'Text\n::: {.a}\nx\n:::\n';
  const crashes = () => fail(new TypeError('x'));
  /**
   * Two versions of the lint, and how the later differs.
   *
   * @type {[string, Lint, Lint, string[]][]}
   */
  const PAIRS = [
    ['the same', module.lint, module.lint, []],
    ['a finding more', silent, module.lint, ['new']],
    ['a finding less', module.lint, silent, ['gone']],
    [
      'a finding that says more',
      module.lint,
      lintWith(({ callouts }) => ({
        callouts: { ...callouts, remedy: 'Other.' },
      })),
      ['changed'],
    ],
    ['a crash in the later', module.lint, crashes, ['throw']],
    ['a crash in both', crashes, crashes, ['throw']],
    ['a crash in the earlier', crashes, module.lint, ['new']],
  ];
  for (const [name, then, now, kinds] of PAIRS) {
    test(name, () => {
      const check = compareCheck(
        linterOf({ lint: then }),
        linterOf({ lint: now }),
      );
      assert.deepEqual(kindsOf(check({ doc })), kinds);
    });
  }
});

suite('shrink', () => {
  /**
   * A lint that crashes in one of two places, both inside the engine.
   *
   * @type {Lint}
   */
  const lint = ([{ text }]) => {
    const first = () => 'x'.repeat(-1);
    const second = () => 'x'.repeat(-1);
    if (/one.* two/s.test(text)) first();
    if (text.includes('two')) second();
    return [];
  };
  const check = crashCheck(linterOf({ lint }));
  const failuresOf = async (c) => check(c).failures;

  test('a smaller document crashes in the same place', async () => {
    const c = { kind: 'throw', doc: 'a one b\n\n two c\nd\n', tabStop: 4 };
    const shrunk = await smallest(c, failuresOf);
    assert.equal(shrunk?.doc, 'one two');
    assert.match(shrunk?.failure.detail ?? '', /^ +at first /m);
  });

  test('a case that no longer fails gives none', async () => {
    const c = { kind: 'throw', doc: 'sound\n', tabStop: 4 };
    assert.equal(await smallest(c, failuresOf), null);
  });
});
