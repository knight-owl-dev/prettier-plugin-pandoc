// The review log of a Pandoc bump, `.scratch/pandoc-<to>/review.yaml`: an entry
// for each upstream definition, data file and library that changed, its verdict
// and note filled in by the reviewer. `drift.mjs` writes it; `restamp.mjs`
// reads it.

import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { Document, isSeq, parseDocument } from 'yaml';
import { ROOT } from './run.mjs';

/** What a change may be judged: docs/bumping-pandoc.md § Review. */
export const VERDICTS = [
  'behavior',
  'unreached',
  'speed',
  'refactor',
  'diverges',
];

/** Where the log keeps what no module defines. */
export const OTHER = 'Libraries and data';

/**
 * How a definition changed, where the port cites it, the verdict and what bears
 * it out; one left blank is null. The reviewer adds a decision where there was
 * one to make: what was settled, why and by whom.
 *
 * @typedef {object} Change
 * @property {string} change
 * @property {string[]} port
 * @property {string | null} verdict
 * @property {string | null} note
 * @property {string} [decision]
 */

/**
 * Changes by module, then by name.
 *
 * @typedef {Record<string, Record<string, Change>>} Changes
 */

/**
 * The log of a bump to `release`.
 *
 * @param {string} release
 * @returns {string}
 */
export const reviewFile = (release) =>
  join(ROOT, `.scratch/pandoc-${release}/review.yaml`);

/**
 * The log in `file`, to be edited in place; an empty one where there is none.
 *
 * @param {string} file
 * @param {string | null} from The release it starts at; null for any.
 * @param {string} to
 * @returns {Document}
 */
export function openReview(file, from, to) {
  if (!existsSync(file)) {
    const log = new Document({ from, to, changes: {} });
    log.commentBefore = ` Verdicts: ${VERDICTS.join(', ')}.\n docs/bumping-pandoc.md § Review`;
    return log;
  }
  const log = parseDocument(readFileSync(file, 'utf8'));
  if (log.errors.length > 0) throw log.errors[0];
  if ((from ?? log.get('from')) !== log.get('from') || log.get('to') !== to) {
    throw new Error(`${file} is not the review from ${from} to ${to}`);
  }
  return log;
}

/**
 * Add a change to judge. One the log has is left as it is; only a blank `port`
 * is filled in.
 *
 * @param {Document} log
 * @param {string} module
 * @param {string} name
 * @param {string} change
 * @param {string[]} [places] Where the port cites it, `file.js:12`.
 */
export function addChange(log, module, name, change, places = []) {
  const path = ['changes', module, name];
  const port = log.createNode(places, { flow: true });
  if (!log.hasIn(path)) {
    const entry = { change, port, verdict: null, note: null };
    log.setIn(path, log.createNode(entry));
    return;
  }
  const had = log.getIn([...path, 'port']);
  const blank = isSeq(had) ? had.items.length === 0 : !had;
  if (blank && places.length > 0) log.setIn([...path, 'port'], port);
}

/**
 * The log's text: what is blank left blank, and each field on a line of its own,
 * so that running again rewraps nothing.
 *
 * @param {Document} log
 * @returns {string}
 */
export const formatLog = (log) =>
  log.toString({ nullStr: '', lineWidth: 0, flowCollectionPadding: false });
