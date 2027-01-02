// The parser's check: it reads a document as Pandoc does, every span nested in
// its parent's, every container's contents mapping each child's span in and back
// out, and a Markdown read's log Pandoc's. It may refuse only what Pandoc refuses.

import { comparable, logCli, readCli } from '../../lib/pandoc.mjs';
import { isLaTeX, Refusal } from '../subject.mjs';
import { failed } from './verdict.mjs';

/** @typedef {import('../cases.mjs').Case} Case */
/** @typedef {import('./verdict.mjs').Failure} Failure */
/** @typedef {import('../subject.mjs').MarkdownRead} MarkdownRead */
/** @typedef {import('../../../packages/pandoc-parser/test/helpers/oracle.js').Message} Message */
/** @typedef {import('../../../packages/pandoc-parser/src/index.js').Node[] & {contents?: import('../../../packages/pandoc-parser/src/source-text.js').SourceText}} Blocks */

/**
 * The parser's read of a case, null where it refuses it; `texts` is its source.
 *
 * @typedef {{texts: [string], read: ReturnType<import('../subject.mjs').Reader['read']> | null}} Made
 */

/**
 * What the parser's own tests hold it to, taken from the version under test.
 *
 * @typedef {object} Helpers
 * @property {typeof import('../../../packages/pandoc-parser/test/helpers/spans.js').assertNested} assertNested
 * @property {typeof import('../../../packages/pandoc-parser/test/helpers/log.js').logsCompared} logsCompared
 */

/**
 * The check of `reader`.
 *
 * @param {import('../subject.mjs').Reader} reader
 * @param {Helpers} helpers
 * @returns {import('./verdict.mjs').Check<Made>}
 */
export const parserCheck = (reader, { assertNested, logsCompared }) => ({
  run(c) {
    try {
      return { texts: [c.doc], read: reader.read(c.doc, c) };
    } catch (e) {
      if (e instanceof Refusal) return { texts: [c.doc], read: null };
      throw e;
    }
  },

  judge(c, { read }, [theirs]) {
    const view = { meta: !isLaTeX(c.format) };
    const want = comparable(theirs.json, view);
    const got = read === null ? 'ERROR' : comparable(reader.plain(read), view);
    // Lua's read leaves tabs unexpanded: the CLI confirms.
    if (got !== want && got !== comparable(readCli(c.doc, c), view)) {
      return failed('differ', `pandoc  ${want}\nours    ${got}`);
    }
    const note = want === 'ERROR' ? 'refused by Pandoc' : undefined;
    if (read === null) return { failures: [], note };
    /** @type {Failure[]} */
    const failures = [];
    try {
      assertNested(read.blocks, 0, c.doc.length, 'document');
    } catch (e) {
      failures.push({ kind: 'span', detail: /** @type {Error} */ (e).message });
    }
    if (!isLaTeX(c.format)) {
      const [unmapped] = contentsFail(read.blocks);
      if (unmapped !== undefined) {
        failures.push({ kind: 'contents', detail: unmapped });
      }
      const markdown = /** @type {MarkdownRead} */ (read);
      const logged = logDiffers(logsCompared, c, markdown, theirs.log);
      if (logged !== null) failures.push({ kind: 'log', detail: logged });
    }
    return { failures, note };
  },
});

/**
 * What is wrong with each container's children: they are in order, and map into
 * its contents and back out to where they start and end.
 *
 * @param {import('../../../packages/pandoc-parser/src/index.js').Content} value
 * @param {string[]} [out] Where it goes.
 * @returns {string[]} `out`, empty where nothing is.
 */
function contentsFail(value, out = []) {
  if (Array.isArray(value)) {
    const { contents } = /** @type {Blocks} */ (value);
    if (contents !== undefined && value.some((b) => b?.t)) {
      let last = 0;
      for (const b of value) {
        if (b?.t === undefined) continue;
        const [from, to] = [
          contents.toInnerStart(b.start),
          contents.toInnerEnd(b.end),
        ];
        const back = [contents.toOuterStart(from), contents.toOuterEnd(to)];
        if (
          from < last ||
          to < from ||
          back[0] !== b.start ||
          back[1] !== b.end
        ) {
          out.push(
            `${b.t} ${b.start}-${b.end} maps to ${from}-${to}, back to ${back}`,
          );
        }
        last = to;
      }
    }
    for (const v of value) contentsFail(v, out);
  } else if (value !== null && typeof value === 'object') {
    for (const v of Object.values(value)) contentsFail(v, out);
  }
  return out;
}

/**
 * Where our log differs from both of Pandoc's, Lua's and the CLI's: the first
 * messages that differ, the CLI's and ours, else null.
 *
 * @param {Helpers['logsCompared']} logsCompared
 * @param {Case} c
 * @param {MarkdownRead} read
 * @param {Message[]} log Lua's.
 * @returns {string | null}
 */
function logDiffers(logsCompared, { doc, tabStop }, read, log) {
  /** @type {(theirs: Message[]) => string | null} */
  const differ = (theirs) => {
    const [got, want] = logsCompared(doc, tabStop, read, theirs).map((side) =>
      side.map((message) => JSON.stringify(message)),
    );
    for (let k = 0; k < Math.max(got.length, want.length); k++) {
      if (got[k] !== want[k]) {
        return `pandoc  #${k} ${want[k]}\nours    #${k} ${got[k]}`;
      }
    }
    return null;
  };
  return differ(log) && differ(logCli(doc, { tabStop }));
}
