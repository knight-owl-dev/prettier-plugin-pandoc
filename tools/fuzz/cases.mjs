// What the fuzzers share: the seeded randomness their cases are drawn with, and
// the record of a run, its failures kept for `shrink.mjs` to take.

import { appendFileSync, mkdirSync, writeFileSync } from 'node:fs';
import { basename, resolve } from 'node:path';
import { ROOT } from '../lib/run.mjs';

/**
 * Where a generator's randomness comes from: `below(k)`, a whole number from 0
 * up to `k`, itself left out; `pick(xs)`, one of `xs`.
 *
 * @typedef {{below: (k: number) => number, pick: <T>(xs: T[]) => T}} Random
 */

/**
 * A fuzzer's case: the document, and how it is read and printed. The parser's
 * fuzzer gives its `format`; the printer's, prettier's options.
 *
 * @typedef {object} Case
 * @property {string} doc
 * @property {number} tabStop
 * @property {string} [format] A reader with extensions, `latex+raw_tex`.
 * @property {number} [tabWidth]
 * @property {'always' | 'never' | 'preserve'} [proseWrap]
 * @property {number} [printWidth]
 * @property {'auto' | 'off'} [embeddedLanguageFormatting]
 */

/**
 * A run's record: `add` takes a case's verdict, and `summary` prints how the run
 * went and gives how many failed, by kind.
 *
 * @typedef {object} Record
 * @property {(c: Case, verdict: import('./checks/verdict.mjs').Verdict) => void} add
 * @property {(none?: string) => Map<string, number>} summary
 */

/**
 * Seeded randomness: the same seed draws the same documents.
 *
 * @param {number} seed
 * @returns {Random}
 */
export function random(seed) {
  let state = seed >>> 0;
  const below = (k) => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return Math.floor((((t ^ (t >>> 14)) >>> 0) / 4294967296) * k);
  };
  return { below, pick: (xs) => xs[below(xs.length)] };
}

/**
 * A run's record: the verdicts on its cases counted, each failure printed while
 * fewer than `show` are, and every one written as a line of
 * `.scratch/fuzz/<name>-<seed>.jsonl`, the cases `shrink.mjs` takes. A baseline's
 * go beside this checkout's, under its name.
 *
 * @param {string} name
 * @param {string} check What `shrink.mjs` checks the cases with again.
 * @param {{seed: string, show: string}} options
 * @returns {Record}
 */
export function recordOf(name, check, { seed, show }) {
  const dir = resolve('.scratch/fuzz');
  mkdirSync(dir, { recursive: true });
  const version = ROOT === process.cwd() ? '' : `${basename(ROOT)}-`;
  const file = `${dir}/${version}${name}-${seed}.jsonl`;
  writeFileSync(file, '');
  const notes = new Map();
  const kinds = new Map();
  let cases = 0;
  let failures = 0;
  return {
    /**
     * Record the verdict on a case.
     *
     * @param {Case} c
     * @param {import('./checks/verdict.mjs').Verdict} verdict
     */
    add(c, verdict) {
      cases++;
      if (verdict.note !== undefined) count(notes, verdict.note);
      for (const { kind, detail, doc = c.doc } of verdict.failures) {
        count(kinds, kind);
        const line = JSON.stringify({ check, kind, ...c, doc });
        appendFileSync(file, `${line}\n`);
        if (++failures > Number(show)) continue;
        console.log(`${kind.toUpperCase()} ${line}`);
        console.log(excerptOf(detail));
      }
    },

    /**
     * Print how the run went, and where its failures are.
     *
     * @param {string} [none] What to say where nothing failed.
     * @returns {Map<string, number>} How many failed, by kind.
     */
    summary(none = 'no failures') {
      const went = [`${cases} cases`, ...listed(notes)].join(', ');
      console.log(`${name}: ${went}: ${listed(kinds).join(', ') || none}`);
      if (kinds.size > 0) console.log(`cases: ${file}`);
      return kinds;
    },
  };
}

/**
 * A failure's detail, short enough for a run's output: the start of each of its
 * first lines, indented.
 *
 * @param {string} detail
 * @returns {string}
 */
const excerptOf = (detail) =>
  detail
    .split('\n', 12)
    .map((line) => `  ${line.slice(0, 300)}`)
    .join('\n');

/**
 * Count one more of `key`.
 *
 * @param {Map<string, number>} counts
 * @param {string} key
 */
const count = (counts, key) => {
  counts.set(key, (counts.get(key) ?? 0) + 1);
};

/**
 * Counts in words, as `3 throw`.
 *
 * @param {Map<string, number>} counts
 * @returns {string[]}
 */
const listed = (counts) => [...counts].map(([key, n]) => `${n} ${key}`);
