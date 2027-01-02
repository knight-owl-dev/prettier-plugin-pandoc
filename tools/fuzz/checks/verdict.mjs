// What a check says of a case, and how one is run. A check only judges: the
// fuzzers draw its cases and count what it finds, and `shrink.mjs` asks it again.

import { readAll } from '../../lib/pandoc.mjs';
import { Crash, Refusal } from '../subject.mjs';

/** @typedef {import('../cases.mjs').Case} Case */

/**
 * A way a case failed. `doc` is the document that fails, where it is one made of
 * the case's; `place` is where a crash came from.
 *
 * @typedef {{kind: string, detail: string, doc?: string, place?: string}} Failure
 */

/**
 * What a check says of a case: how it failed, if it did, and a word on how it
 * went for the run to count, as `changed`.
 *
 * @typedef {{failures: Failure[], note?: string}} Verdict
 */

/**
 * A check that needs Pandoc. `run` runs the code under test, and gives the texts
 * Pandoc is to read; `judge` takes what it made, and Pandoc's reads of them.
 *
 * @template {{texts: string[]}} M
 * @typedef {object} Check
 * @property {(c: Case) => M | Promise<M>} run
 * @property {(c: Case, made: M, reads: PandocRead[]) => Verdict} judge
 */

/** @typedef {NonNullable<ReturnType<typeof readAll>[number]>} PandocRead */

/** @type {Verdict} */
export const NOTHING = { failures: [] };

/**
 * The verdict of one failure.
 *
 * @param {string} kind
 * @param {unknown} detail
 * @returns {Verdict}
 */
export const failed = (kind, detail) => ({
  failures: [
    {
      kind,
      detail: typeof detail === 'string' ? detail : JSON.stringify(detail),
    },
  ],
});

/**
 * The verdict of a crash, on the case itself where it is no `Crash`: a check
 * runs more of the code under test as it judges, such as a container's map.
 *
 * @param {unknown} e
 * @returns {Verdict}
 */
function crashed(e) {
  const [error, doc] = e instanceof Crash ? [e.cause, e.text] : [e];
  const stack = `${/** @type {Error} */ (error).stack}`;
  // The engine's own frames, `String.repeat`, are the same for every caller.
  const place = stack.match(/^ +at .*\bfile:.*/m)?.[0];
  return { failures: [{ kind: 'throw', detail: stack, doc, place }] };
}

/**
 * The verdict on a case of a check that needs no Pandoc: none where the code
 * under test refuses it.
 *
 * @template C
 * @param {(c: C) => Verdict} check
 * @param {C} c
 * @returns {Verdict}
 */
export function verdictOn(check, c) {
  try {
    return check(c);
  } catch (e) {
    return e instanceof Refusal ? NOTHING : crashed(e);
  }
}

/**
 * The verdict on each case of a check that needs Pandoc, which reads all their
 * texts at once.
 *
 * @template {{texts: string[]}} M
 * @param {Check<M>} check
 * @param {Case[]} cases
 * @returns {Promise<Verdict[]>}
 */
export async function verdictsOn(check, cases) {
  const made = [];
  for (const c of cases) made.push(await madeOf(check, c));
  const reads = readAll(
    made.flatMap((m, k) => m.texts.map((text) => ({ ...cases[k], text }))),
  );
  const verdicts = [];
  for (const [k, m] of made.entries()) {
    const own = reads.splice(0, m.texts.length);
    verdicts.push('crash' in m ? m.crash : judged(check, cases[k], m, own));
  }
  return verdicts;
}

/**
 * What a check's run makes of a case, or the verdict where it crashes: Pandoc has
 * nothing to read then.
 *
 * @template {{texts: string[]}} M
 * @param {Check<M>} check
 * @param {Case} c
 * @returns {Promise<M | {texts: string[], crash: Verdict}>}
 */
async function madeOf({ run }, c) {
  try {
    return await run(c);
  } catch (e) {
    return { texts: [], crash: crashed(e) };
  }
}

/**
 * A check's judgement, unless it crashes, or Pandoc never came back from one of
 * its texts.
 *
 * @template {{texts: string[]}} M
 * @param {Check<M>} check
 * @param {Case} c
 * @param {M} made
 * @param {(PandocRead | null)[]} reads
 * @returns {Verdict}
 */
function judged({ judge }, c, made, reads) {
  if (!reads.every((read) => read !== null)) {
    return failed('hang', 'Pandoc read for 30 seconds, and was stopped');
  }
  try {
    return judge(c, made, reads);
  } catch (e) {
    return crashed(e);
  }
}
