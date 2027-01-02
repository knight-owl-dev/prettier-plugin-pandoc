// Where two versions of the lint differ on a document. A difference may be meant:
// `lint.mjs` says what is wrong. A crash of the later version never is.

import { Crash, EVERY_RULE } from '../subject.mjs';
import { verdictOn } from './verdict.mjs';

/** @typedef {import('../subject.mjs').Linter} Linter */
/** @typedef {import('../subject.mjs').Diagnostics[number]} Diagnostic */
/** @typedef {import('./verdict.mjs').Failure} Failure */

/**
 * What a finding says beside its rule, place and problem.
 *
 * @typedef {Record<string, string | undefined>} Said
 */

/**
 * The check of a version of the lint beside an earlier one: a failure for each
 * finding that is `gone`, `new`, or `changed`, the same problem at the same place
 * with something else said of it.
 *
 * @param {Linter} then
 * @param {Linter} now
 * @returns {(c: {doc: string}) => import('./verdict.mjs').Verdict}
 */
export const compareCheck = (then, now) => (c) =>
  verdictOn(({ doc }) => {
    const is = findingsOf(now, doc);
    return { failures: differencesOf(findingsBefore(then, doc), is) };
  }, c);

/**
 * The earlier version's findings in `doc`: none where it crashes, as it reported
 * none.
 *
 * @param {Linter} linter
 * @param {string} doc
 * @returns {Map<string, Said>}
 */
function findingsBefore(linter, doc) {
  try {
    return findingsOf(linter, doc);
  } catch (e) {
    if (e instanceof Crash) return new Map();
    throw e;
  }
}

/**
 * A version's findings in `doc`, by rule, place and problem, as an opener may
 * have two of one rule.
 *
 * @param {Linter} linter
 * @param {string} doc
 * @returns {Map<string, Said>}
 */
function findingsOf({ lint }, doc) {
  return new Map(
    lint(doc, EVERY_RULE).map((d) => [
      `${d.rule} at ${d.line}:${d.column}, ${d.callouts.problem}`,
      saidBy(d),
    ]),
  );
}

/**
 * What a diagnostic says, each part as text.
 *
 * @param {Diagnostic} d
 * @returns {Said}
 */
const saidBy = ({ severity, endLine, endColumn, callouts }) => ({
  severity,
  end: `${endLine}:${endColumn}`,
  ...Object.fromEntries(
    Object.entries(callouts).map(([name, said]) => [name, String(said)]),
  ),
});

/**
 * Each finding that differs between two versions.
 *
 * @param {Map<string, Said>} before
 * @param {Map<string, Said>} after
 * @returns {Failure[]}
 */
function differencesOf(before, after) {
  const places = new Set([...before.keys(), ...after.keys()]);
  return [...places].flatMap((place) => {
    const [was, is] = [before.get(place), after.get(place)];
    if (was === undefined) return { kind: 'new', detail: told(place, is) };
    if (is === undefined) return { kind: 'gone', detail: told(place, was) };
    const parts = partsChanged(was, is);
    return parts === '' ? [] : { kind: 'changed', detail: place + parts };
  });
}

/**
 * A finding only one version has, in a line.
 *
 * @param {string} place
 * @param {Said | undefined} said
 * @returns {string}
 */
const told = (place, said) => `${place}: ${said?.remedy}`;

/**
 * The parts of a finding that changed, each before and after; empty where none
 * did.
 *
 * @param {Said} was
 * @param {Said} is
 * @returns {string}
 */
const partsChanged = (was, is) =>
  [...new Set([...Object.keys(was), ...Object.keys(is)])]
    .filter((name) => was[name] !== is[name])
    .map((name) => `\n    ${name}\n      - ${was[name]}\n      + ${is[name]}`)
    .join('');
