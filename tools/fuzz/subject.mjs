// The code under test, as the fuzzers run it. What it throws is told apart here
// alone: it refuses a document, as it may where Pandoc does, or it crashes.

import * as prettier from 'prettier';

/** @typedef {import('./cases.mjs').Case} Case */
/** @typedef {typeof import('../../packages/pandoc-lint/src/index.js')} LintModule */
/** @typedef {ReturnType<LintModule['lint']>} Diagnostics */
/** @typedef {import('../../packages/pandoc-lint/src/misreads.js').Misread} Misread */
/** @typedef {typeof import('../../packages/pandoc-parser/src/index.js')} ParserModule */
/** @typedef {ReturnType<ParserModule['readMarkdown']>} MarkdownRead */
/** @typedef {ReturnType<ParserModule['readLaTeX']>} LaTeXRead */

// Else prettier swallows what the plugin throws on a sample, and prints on.
process.env.PRETTIER_DEBUG = '1';

/** `text` refused: an error thrown on purpose. */
export class Refusal extends Error {
  /**
   * The refusal that is `cause`.
   *
   * @param {string} text
   * @param {unknown} cause
   */
  constructor(text, cause) {
    super('refused', { cause });
    this.text = text;
  }
}

/** A crash on `text`: a bug, whatever Pandoc makes of it. */
export class Crash extends Error {
  /**
   * The crash that is `cause`.
   *
   * @param {string} text
   * @param {unknown} cause
   */
  constructor(text, cause) {
    super('crashed', { cause });
    this.text = text;
  }
}

/**
 * Whether an error is how the Markdown reader refuses a document, by its name:
 * each version has its own class.
 *
 * @param {unknown} e
 * @returns {boolean}
 */
const refusesMarkdown = (e) =>
  e instanceof Error &&
  ['PandocParseError', 'PandocMacroLoop'].includes(e.name);

/**
 * Whether an error may be how the LaTeX reader refuses a document: a plain
 * `Error`, so any but the engine's.
 *
 * @param {unknown} e
 * @returns {boolean}
 */
const refusesLaTeX = (e) =>
  ![TypeError, RangeError, ReferenceError, SyntaxError].some(
    (engine) => e instanceof engine,
  );

/**
 * The plugin, run on a document as a case asks.
 *
 * @typedef {{format: (doc: string, c: Case) => Promise<string>}} Printer
 */

/**
 * The plugin, or a stand-in for it, as a printer.
 *
 * @param {prettier.Plugin} plugin
 * @returns {Printer}
 */
export const printerOf = (plugin) => ({
  async format(doc, c) {
    try {
      return await prettier.format(doc, {
        parser: 'markdown',
        plugins: [plugin],
        pandocTabStop: c.tabStop,
        tabWidth: c.tabWidth,
        proseWrap: c.proseWrap,
        printWidth: c.printWidth,
        embeddedLanguageFormatting: c.embeddedLanguageFormatting,
      });
    } catch (e) {
      throw refusesMarkdown(e) ? new Refusal(doc, e) : new Crash(doc, e);
    }
  },
});

/**
 * The parser: `read` runs it on a document as a case asks, and `plain` gives a
 * read without its spans, as `comparable` takes Pandoc's.
 *
 * @typedef {object} Reader
 * @property {(doc: string, c: Pick<Case, 'format' | 'tabStop'>) => MarkdownRead | LaTeXRead} read
 * @property {(read: MarkdownRead | LaTeXRead) => string} plain
 */

/**
 * The parser, or a stand-in for it, as a reader.
 *
 * @param {Pick<ParserModule, 'readLaTeX' | 'readMarkdown' | 'withoutSpans'>} parser
 * @returns {Reader}
 */
export const readerOf = (parser) => ({
  read(doc, { format = 'markdown', tabStop }) {
    try {
      return isLaTeX(format)
        ? parser.readLaTeX(doc, {
            extensions: format.match(/[+-][a-z_]+/g) ?? [],
          })
        : parser.readMarkdown(doc, { tabStop });
    } catch (e) {
      const refuses = isLaTeX(format) ? refusesLaTeX : refusesMarkdown;
      throw refuses(e) ? new Refusal(doc, e) : new Crash(doc, e);
    }
  },
  plain: (read) => JSON.stringify(parser.withoutSpans(read)),
});

/**
 * Whether a case's format is a LaTeX reader's.
 *
 * @param {string} [format]
 * @returns {boolean}
 */
export const isLaTeX = (format) => format?.startsWith('latex') === true;

/** The lint's options that run every rule, those off by default too. */
export const EVERY_RULE = { info: true, noMetadata: true };

/**
 * The lint, run on a document: its diagnostics.
 *
 * @typedef {{lint: (doc: string, options?: Parameters<LintModule['lint']>[1]) => Diagnostics}} Linter
 */

/**
 * The lint, or a stand-in for it, as a linter. All it throws is a crash: it
 * reports what Pandoc refuses, and what it reads again is its own doing.
 *
 * @param {Pick<LintModule, 'lint'>} module
 * @returns {Linter}
 */
export const linterOf = ({ lint }) => ({
  lint(doc, options) {
    try {
      return lint([{ path: 'a.md', text: doc }], options);
    } catch (e) {
      throw new Crash(doc, e);
    }
  },
});

/**
 * The lint's findings in a document before they are put in words: the line each
 * gives to write is data here.
 *
 * @typedef {{misreads: (doc: string) => Misread[]}} Finder
 */

/**
 * The lint's `misreads`, or a stand-in for it, as a finder, on `reader`'s read.
 *
 * @param {Pick<typeof import('../../packages/pandoc-lint/src/misreads.js'), 'misreads'>} module
 * @param {Reader} reader
 * @returns {Finder}
 */
export const finderOf = ({ misreads }, reader) => ({
  misreads(doc) {
    const read = /** @type {MarkdownRead} */ (reader.read(doc, { tabStop: 4 }));
    try {
      return misreads(read, doc, {});
    } catch (e) {
      throw new Crash(doc, e);
    }
  },
});
