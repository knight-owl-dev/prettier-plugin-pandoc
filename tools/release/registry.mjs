// What the release tools ask npm's registry, and read of the packages here.

import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { ROOT } from '../lib/run.mjs';

const REGISTRY =
  process.env.NPM_CONFIG_REGISTRY ?? 'https://registry.npmjs.org';

/**
 * A package's `package.json`, the fields the release tools read.
 *
 * @typedef {object} Manifest
 * @property {string} name
 * @property {string} license
 * @property {{type: string, url: string, directory: string}} [repository]
 */

/**
 * The packages' folders in `packages/`.
 *
 * @returns {string[]}
 */
export const folders = () =>
  readdirSync(join(ROOT, 'packages'))
    .filter((f) => existsSync(join(ROOT, 'packages', f, 'package.json')))
    .sort();

/**
 * The name of the package in `packages/<folder>`.
 *
 * @param {string} folder
 * @returns {string}
 */
export const nameOf = (folder) => `@knight-owl-llc/${folder}`;

/**
 * The manifest of the package in `packages/<folder>`.
 *
 * @param {string} folder
 * @returns {Manifest}
 */
export const manifestOf = (folder) =>
  JSON.parse(
    readFileSync(join(ROOT, 'packages', folder, 'package.json'), 'utf8'),
  );

/**
 * A package's latest version on npm, null where npm lacks it. Any other answer
 * throws: a registry that is down doesn't say that a package is missing.
 *
 * @param {string} name
 * @returns {Promise<string | null>}
 */
export async function latestOf(name) {
  // As npm asks before it writes: any other answer may be minutes old, and a name
  // just claimed still missing.
  const url = new URL(`${name.replace('/', '%2f')}?write=true`, REGISTRY);
  const response = await fetch(url, { signal: AbortSignal.timeout(30_000) });
  if (response.status === 404) return null;
  if (!response.ok) throw new Error(`${url}: HTTP ${response.status}`);
  const found = /** @type {{'dist-tags'?: {latest: string}}} */ (
    await response.json()
  );
  const latest = found['dist-tags']?.latest;
  if (latest === undefined) throw new Error(`${name} was unpublished from npm`);
  return latest;
}

/**
 * Whether a version is a claim's placeholder: no release has followed it.
 *
 * @param {string} version
 * @returns {boolean}
 */
export const isPlaceholder = (version) => /^0\.0\.0(-|$)/.test(version);

/**
 * Run a tool, its error printed without a stack.
 *
 * @param {() => Promise<void>} main
 * @returns {Promise<void>}
 */
export const run = (main) =>
  main().catch((error) => {
    console.error(`ERROR: ${error.message}`);
    process.exitCode = 1;
  });
