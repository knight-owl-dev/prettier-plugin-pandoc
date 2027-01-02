// The lint's checks: its reading of a div's opener, where it guesses what was
// meant, against pandoc-parser's, which `parser.mjs` holds to Pandoc.

import { EVERY_RULE, Refusal } from '../subject.mjs';
import { failed, NOTHING, verdictOn } from './verdict.mjs';

/** @typedef {import('../../../packages/pandoc-parser/src/index.js').Attr} Attr */
/** @typedef {import('../../../packages/pandoc-parser/src/index.js').Node} Node */
/** @typedef {import('../../../packages/pandoc-lint/src/misreads.js').Misread} Misread */
/** @typedef {import('../../../packages/pandoc-lint/src/rules.js').Read} Read */
/** @typedef {typeof import('../generators/openers.mjs')} openers */
/** @typedef {import('../generators/openers.mjs').Opener} Opener */
/** @typedef {import('./verdict.mjs').Verdict} Verdict */

/**
 * What the checks run: the lint, its findings as data, the rules that word them,
 * and the parser.
 *
 * @typedef {import('../subject.mjs').Linter
 *   & import('../subject.mjs').Finder
 *   & import('../subject.mjs').Reader
 *   & Pick<typeof import('../../../packages/pandoc-lint/src/index.js'), 'RULES'>
 *   & Pick<typeof import('../../../packages/pandoc-parser/src/index.js'), 'attributesEnd'>} Lint
 */

/** @type {Verdict} */
const HELD = { failures: [], note: 'held' };

/**
 * The lint's check on any document: it doesn't crash.
 *
 * @param {import('../subject.mjs').Linter} linter
 * @returns {(c: {doc: string}) => Verdict}
 */
export const crashCheck = (linter) => (c) =>
  verdictOn(({ doc }) => {
    linter.lint(doc, EVERY_RULE);
    return NOTHING;
  }, c);

/**
 * The checks of `lint`, one for each kind of opener. A case is none to check where
 * its slip leaves the div as it was, or Pandoc refuses it.
 */
export class LintChecks {
  /**
   * The checks of `lint`.
   *
   * @param {Lint} lint
   */
  constructor(lint) {
    this.lint = lint;
  }

  /**
   * The verdict on an opener of `kind`.
   *
   * @param {'fragments' | 'slips' | 'swallowed' | 'quotes' | 'blocks'} kind
   * @param {Opener} opener One of that kind.
   * @returns {Verdict}
   */
  verdict(kind, opener) {
    return verdictOn((c) => {
      this.lint.lint(c.doc);
      const check = /** @type {(c: Opener) => Verdict} */ (this[kind]);
      return check.call(this, c);
    }, opener);
  }

  /**
   * Each line given opens a div, and draws no finding of its own.
   *
   * @param {ReturnType<openers['fragments']>} c
   * @returns {Verdict}
   */
  fragments({ doc }) {
    const lines = this.linesGiven(doc);
    if (lines.length === 0) return NOTHING;
    const wrong = lines.find(
      (line) => this.attrOf(line) === null || !this.isClean(line),
    );
    return wrong === undefined ? HELD : failed('line', wrong);
  }

  /**
   * A slip that loses the div, or changes its attributes, is reported, and a line
   * given for it reads as what was meant.
   *
   * @param {ReturnType<openers['slips']>} c
   * @returns {Verdict}
   */
  slips({ doc, attr }) {
    const [opener] = doc.split('\n', 1);
    const meant = JSON.stringify(attr);
    if (JSON.stringify(this.attrOf(opener)) === meant) return NOTHING;
    if (this.isClean(opener)) return failed('missed', `meant ${meant}`);
    const [line] = this.linesGiven(doc);
    if (line === undefined) return NOTHING;
    return JSON.stringify(this.attrOf(line)) === meant
      ? HELD
      : failed('line', `${line}\n  meant ${meant}`);
  }

  /**
   * A div under text is reported where a blank line would have it open, and only
   * there; and no line of its braces is taken for a block of its own.
   *
   * @param {ReturnType<openers['swallowed']>} c
   * @returns {Verdict}
   */
  swallowed({ doc, at, opener, apart }) {
    const opens = blockAt(this.blocksOf(apart.doc), apart.at)?.t === 'Div';
    const found = this.lint.lint(doc);
    const here = found.filter((d) => d.start === at);
    const swallowed = here.find((d) => d.rule === 'block-in-paragraph');
    if (!opens) {
      return swallowed ? failed('false', swallowed.callouts.remedy) : NOTHING;
    }
    if (swallowed === undefined) return failed('missed', 'no finding');
    const other = here.find((d) => d !== swallowed);
    if (other !== undefined) return failed('false', other.callouts.remedy);
    const first = swallowed.line;
    const last = first + this.breaksInBraces(opener);
    const inside = found.find(
      (d) =>
        d.rule === 'block-in-paragraph' && d.line > first && d.line <= last,
    );
    return inside
      ? failed('false', `line ${inside.line}, in its braces`)
      : HELD;
  }

  /**
   * A quote never closed in a div's attribute is reported, and sound ones are not.
   * Of the two pairs given, one keeps the quote, as Pandoc reads it; the other
   * leaves it out, with any separator or closing quote at the value's end.
   *
   * @param {ReturnType<openers['quotes']>} c
   * @returns {Verdict}
   */
  quotes({ doc, unclosed }) {
    const attr = this.attrOf(doc.split('\n', 1)[0]);
    if (attr === null) return NOTHING;
    const read = attr[2].find(([key]) => key === unclosed?.key)?.[1];
    // A quote in a pair after it closes it, and that pair is no longer sound.
    if (unclosed && read !== unclosed.quote + unclosed.value) return NOTHING;
    const found = this.lint
      .misreads(doc)
      .filter((m) => m.type === 'DivAttributeQuote');
    const wrong = found.find((m) => m.key !== unclosed?.key);
    if (wrong !== undefined) return failed('false', wrong.key);
    if (unclosed === null) return HELD;
    if (found.length === 0) return failed('missed', attr);
    const pairs = this.pairsGiven(found[0]);
    if (pairs.length === 0) return HELD;
    const [meant, kept] = pairs.map((pair) => this.valueRead(pair));
    const isRight = kept === read && isLessItsEnd(meant, unclosed.value);
    return isRight ? HELD : failed('line', pairs);
  }

  /**
   * A div lost to a quote that closes in a block below is reported, and one the
   * blocks leave alone is not.
   *
   * @param {ReturnType<openers['blocks']>} c
   * @returns {Verdict}
   */
  blocks({ doc, at }) {
    const opens = blockAt(this.blocksOf(doc), at)?.t === 'Div';
    const found = this.lint
      .lint(doc)
      .find((d) => d.start === at && d.rule === 'div-opener-as-text');
    if (opens && found) return failed('false', found.callouts.remedy);
    if (!opens && !found) return failed('missed', 'no finding');
    return HELD;
  }

  /**
   * Whether the lint has nothing to say of `line` as an opener.
   *
   * @param {string} line
   * @returns {boolean}
   */
  isClean(line) {
    return this.lint.lint(divOf(line)).length === 0;
  }

  /**
   * The lines to write that the opener rules give.
   *
   * @param {string} doc
   * @returns {string[]}
   */
  linesGiven(doc) {
    return this.lint
      .misreads(doc)
      .flatMap((m) =>
        m.type === 'DivOpenerAsText' || m.type === 'DivOpenerAsClass'
          ? (m.repair?.line ?? [])
          : [],
      );
  }

  /**
   * The pairs a finding on a quote gives to write: none, or the one with its quote
   * closed and the one that keeps it.
   *
   * @param {Misread & {type: 'DivAttributeQuote'}} misread
   * @returns {string[]}
   */
  pairsGiven(misread) {
    /** @type {string[]} */
    const pairs = [];
    const written = (/** @type {string} */ pair) => {
      pairs.push(pair);
      return pair;
    };
    // All its callouts take of a read is how it writes Markdown.
    const read = /** @type {Read} */ (/** @type {unknown} */ ({ written }));
    this.lint.RULES.DivAttributeQuote.callouts(misread, read);
    return pairs;
  }

  /**
   * A pair's value as Pandoc reads it in a div's braces, null where it reads none.
   *
   * @param {string} pair
   * @returns {string | null}
   */
  valueRead(pair) {
    return this.attrOf(`::: {${pair}}`)?.[2][0]?.[1] ?? null;
  }

  /**
   * How many line breaks an opener's braces hold, none where they don't parse.
   *
   * @param {string} opener
   * @returns {number}
   */
  breaksInBraces(opener) {
    const braces = opener.slice(opener.indexOf('{'));
    const written = braces.slice(0, this.lint.attributesEnd(braces) ?? 0);
    return written.split('\n').length - 1;
  }

  /**
   * The attributes of the div an opening line opens, null where it opens none.
   *
   * @param {string} line
   * @returns {Attr | null}
   */
  attrOf(line) {
    try {
      const [block] = this.blocksOf(divOf(line));
      return block?.t === 'Div' ? block.c[0] : null;
    } catch (e) {
      if (e instanceof Refusal) return null;
      throw e;
    }
  }

  /**
   * The blocks the parser reads in `doc`.
   *
   * @param {string} doc
   * @returns {Node[]}
   */
  blocksOf(doc) {
    return this.lint.read(doc, { tabStop: 4 }).blocks;
  }
}

/**
 * Whether `meant` is `value`, or is but for separators and closing quotes at its
 * end.
 *
 * @param {string | null} meant
 * @param {string} value
 * @returns {boolean}
 */
const isLessItsEnd = (meant, value) =>
  meant !== null &&
  value.startsWith(meant) &&
  /^[,;”’]*$/.test(value.slice(meant.length));

/**
 * A document of one div, `line` its opener.
 *
 * @param {string} line
 * @returns {string}
 */
const divOf = (line) => `${line}\n\nx\n\n:::\n`;

/**
 * The block that starts at `at`, the outermost, null where none does.
 *
 * @param {unknown} value A read's blocks, or what a block holds.
 * @param {number} at
 * @returns {Node | null}
 */
function blockAt(value, at) {
  if (Array.isArray(value)) {
    for (const v of value) {
      const found = blockAt(v, at);
      if (found !== null) return found;
    }
    return null;
  }
  const node = /** @type {Node | null | undefined} */ (value);
  if (node?.t === undefined) return null;
  return node.start === at ? node : blockAt(node.c, at);
}
