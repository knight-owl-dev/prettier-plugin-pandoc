// Benchmark two versions in turn, and print how much slower the second is. A
// process runs fast or slow as a whole, and other work slows the machine for a
// while, so each turn is a process of each, one after the other, and a case's
// change is the median over the turns of how the two compare, with the range it
// lies in: one that holds 0 may be noise.
//
//   BASE=<root> node tools/bench/compare.mjs [WHAT] [TURNS]
//
// BASE is the first version's root, a baseline worktree; the second is this
// checkout. BASE_COMMIT and COMMIT name them. WHAT is `run.mjs`'s.

import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { readFileSync, rmSync } from 'node:fs';
import { basename } from 'node:path';
import { args, baseRoot, ROOT } from '../lib/run.mjs';
import { median, medianRange } from './median.mjs';

/**
 * A version: where it is, the label of its results, and its commit.
 *
 * @typedef {{root: string, label: string, commit: string}} Version
 */

/**
 * A turn: each case's time in milliseconds, in the first version and in the
 * second.
 *
 * @typedef {[Map<string, number>, Map<string, number>]} Turn
 */

const { BASE_COMMIT = 'unknown', COMMIT = 'unknown' } = process.env;
const { what, turns } = args({ what: 'all', turns: '12' });

/** @type {[Version, Version]} */
const VERSIONS = [
  { root: baseRoot(), label: 'base', commit: BASE_COMMIT },
  { root: ROOT, label: 'HEAD', commit: COMMIT },
];

// How many turns run side by side: what one slows, it slows for both versions.
const LANES = 3;

/**
 * Run every turn, `LANES` at a time.
 *
 * @returns {Promise<Turn[]>}
 */
async function takeAll() {
  /** @type {Turn[]} */
  const taken = [];
  let next = 0;
  const lane = async () => {
    while (next < Number(turns)) {
      const turn = next++;
      taken[turn] = await take(turn);
    }
  };
  await Promise.all(Array.from({ length: LANES }, lane));
  return taken;
}

/**
 * Run a turn. Each version goes first in half of them.
 *
 * @param {number} turn
 * @returns {Promise<Turn>}
 */
async function take(turn) {
  /** @type {Turn} */
  const times = [new Map(), new Map()];
  for (const k of turn % 2 === 0 ? [0, 1] : [1, 0]) {
    times[k] = await timesOf(VERSIONS[k], turn);
  }
  return times;
}

/**
 * Benchmark a version once, in a process of its own.
 *
 * @param {Version} version
 * @param {number} turn
 * @returns {Promise<Map<string, number>>} Each case's time.
 */
async function timesOf({ root, label, commit }, turn) {
  // The baseline's name is this run's: another at once has its own.
  const name = `${basename(baseRoot())}-${label}-${turn}`;
  const child = spawn('node', ['tools/bench/run.mjs', what, name, '1'], {
    env: { ...process.env, ROOT: root, COMMIT: commit },
    stdio: ['ignore', 'ignore', 'inherit'],
  });
  const [status] = await once(child, 'exit');
  if (status !== 0) throw new Error(`${name} exited with ${status}`);
  const file = `.scratch/bench/${name}.json`;
  const { results } = JSON.parse(readFileSync(file, 'utf8'));
  rmSync(file);
  return new Map(Object.entries(results).map(([name, { ms }]) => [name, ms]));
}

/**
 * A case's row: its median time in each version, its change, and the range that
 * lies in.
 *
 * @param {string} name
 * @param {Turn[]} taken
 * @returns {string}
 */
function rowOf(name, taken) {
  const [base, head] = [0, 1].map((k) =>
    median(taken.flatMap((turn) => turn[k].get(name) ?? [])),
  );
  const changes = changesOf(name, taken);
  const [low, high] = medianRange(changes);
  return row([
    name,
    shown(base, 'ms'),
    shown(head, 'ms'),
    change(median(changes)),
    `${change(low)} to ${change(high)}`,
  ]);
}

/**
 * How much slower a case is in the second version, in percent, each turn; NaN
 * where a version doesn't have it.
 *
 * @param {string} name
 * @param {Turn[]} taken
 * @returns {number[]}
 */
const changesOf = (name, taken) =>
  taken.map(([base, head]) => {
    const times = [base, head].map((ms) => ms.get(name) ?? Number.NaN);
    return (times[1] / times[0] - 1) * 100;
  });

/**
 * A number in a cell, a dash for NaN.
 *
 * @param {number} x
 * @param {string} unit
 * @returns {string}
 */
const shown = (x, unit) => (Number.isNaN(x) ? '-' : `${x.toFixed(1)}${unit}`);

/**
 * A change in a cell, signed.
 *
 * @param {number} percent
 * @returns {string}
 */
const change = (percent) => (percent < 0 ? '' : '+') + shown(percent, '%');

/**
 * A row of the table, its first cell flush left.
 *
 * @param {string[]} cells
 * @returns {string}
 */
const row = ([name, ...cells]) =>
  [name.padEnd(38), ...cells.map((cell) => cell.padStart(16))].join(' ');

const taken = await takeAll();
console.log(
  row([
    'case',
    ...VERSIONS.map(({ label, commit }) => `${label} ${commit}`),
    'change',
    'between',
  ]),
);
for (const name of new Set(
  taken.flatMap((turn) => turn.flatMap((times) => [...times.keys()])),
)) {
  console.log(rowOf(name, taken));
}
