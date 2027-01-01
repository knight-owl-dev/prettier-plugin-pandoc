// Claim a new package's name on npm, for `publish.yml` to release it: trusted
// publishing needs the package to exist. Logs in, publishes a placeholder, makes
// the workflow the package's trusted publisher, and logs out.
//
//   node tools/release/npm-claim.mjs <folder in packages/>
//
// For a maintainer at a terminal: npm asks for the login and 2FA there. Run again,
// it replaces a trusted publisher that expired: npm drops one that publishes
// nothing in 2 days.

import { spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createInterface } from 'node:readline/promises';
import {
  folders,
  isPlaceholder,
  latestOf,
  manifestOf,
  nameOf,
  run,
} from './registry.mjs';

/** @typedef {import('./registry.mjs').Manifest} Manifest */

const WORKFLOW = 'publish.yml';

await run(async () => {
  const folder = process.argv[2] ?? '';
  if (!folders().includes(folder)) {
    throw new Error(`no package '${folder}': one of ${folders().join(', ')}`);
  }
  const manifest = manifestOf(folder);
  const name = nameOf(folder);
  if (manifest.name !== name) {
    throw new Error(
      `packages/${folder} is named ${manifest.name}, not ${name}`,
    );
  }
  const repository = repositoryOf(manifest);
  const latest = await latestOf(name);
  if (latest !== null && !isPlaceholder(latest)) {
    throw new Error(`${name} is released already, at ${latest}`);
  }

  npm(['login']);
  try {
    if (latest === null) publishPlaceholder(manifest);
    else await revokeTrust(name);
    npm([
      'trust',
      'github',
      name,
      `--file=${WORKFLOW}`,
      `--repo=${repository}`,
      '--allow-publish',
      '--yes',
    ]);
  } catch (error) {
    const { message } = /** @type {Error} */ (error);
    throw new Error(`${message}: the claim isn't finished, run it again`);
  } finally {
    // The token is good until npm is told otherwise. Not `npm`, whose error would
    // hide the one above.
    const { status } = spawnSync('npm', ['logout'], { stdio: 'inherit' });
    if (status !== 0) {
      console.error('npm logout failed: revoke the login token on npmjs.com');
    }
  }
  console.log(`\n${name} is claimed. Release within 2 days: make release`);
});

/**
 * Run npm at this terminal. It asks for 2FA only where its output is one, so none
 * of it is read here.
 *
 * @param {string[]} args
 * @param {string} [cwd]
 */
function npm(args, cwd) {
  const { status, error } = spawnSync('npm', args, { cwd, stdio: 'inherit' });
  if (error) throw error;
  if (status !== 0) throw new Error(`npm ${args[0]} failed`);
}

/**
 * Publish a version with nothing in it but what the package is.
 *
 * @param {Manifest} manifest
 */
function publishPlaceholder({ name, license, repository }) {
  const dir = mkdtempSync(join(tmpdir(), 'claim-'));
  const description = 'A placeholder until the first release';
  writeFileSync(
    join(dir, 'package.json'),
    JSON.stringify(
      { name, version: '0.0.0', description, license, repository },
      null,
      2,
    ),
  );
  writeFileSync(join(dir, 'README.md'), `# ${name}\n\n${description}.\n`);
  try {
    npm(['publish', '--access=public'], dir);
  } finally {
    rmSync(dir, { recursive: true });
  }
}

/**
 * Show a package's trusted publishers and revoke the one named.
 *
 * @param {string} name
 * @returns {Promise<void>}
 */
async function revokeTrust(name) {
  npm(['trust', 'list', name]);
  const terminal = createInterface(process.stdin, process.stdout);
  const id = await terminal.question(
    'The id to replace, or Enter where there is none: ',
  );
  terminal.close();
  if (id.trim() !== '') npm(['trust', 'revoke', name, `--id=${id.trim()}`]);
}

/**
 * A package's repository on GitHub, as `owner/name`.
 *
 * @param {Manifest} manifest
 * @returns {string}
 */
function repositoryOf({ name, repository }) {
  const match = repository?.url?.match(/github\.com\/([^/]+\/[^/]+?)(\.git)?$/);
  if (!match) throw new Error(`${name} has no \`repository.url\` on GitHub`);
  return match[1];
}
