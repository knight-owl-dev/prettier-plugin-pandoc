// The notices of what the extension bundles, in `dist/vscode/NOTICE.md`: ours, and
// the license of each npm package bundle.sh put in.
//
//   node tools/vscode/notices.mjs

import { existsSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { ROOT } from '../lib/run.mjs';

const BUNDLES = ['extension.cjs', 'server.cjs'];
const PACKAGE = /^.*node_modules\/(?:@[^/]+\/)?[^/]+(?=\/)/;

/**
 * The folder of each npm package in a bundle.
 *
 * @param {string} bundle
 * @returns {string[]}
 */
function foldersIn(bundle) {
  const path = join(ROOT, 'dist', `${bundle}.meta.json`);
  const { inputs } = JSON.parse(readFileSync(path, 'utf8'));
  return Object.keys(inputs).flatMap((file) => {
    const [folder] = file.match(PACKAGE) ?? [];
    return folder ? [join(ROOT, folder)] : [];
  });
}

/**
 * The package's own folders and those of all it depends on, added to `seen`: one
 * may be published with its dependencies' code inside its own.
 *
 * @param {string} folder
 * @param {Set<string>} seen
 * @returns {Set<string>}
 */
function withDependencies(folder, seen) {
  if (seen.has(folder)) return seen;
  seen.add(folder);
  for (const name of Object.keys(manifestOf(folder).dependencies ?? {})) {
    const nested = join(folder, 'node_modules', name);
    const shared = join(ROOT, 'node_modules', name);
    withDependencies(existsSync(nested) ? nested : shared, seen);
  }
  return seen;
}

/**
 * A package's manifest.
 *
 * @param {string} folder
 * @returns {{name: string, version: string, dependencies?: Record<string, string>}}
 */
const manifestOf = (folder) =>
  JSON.parse(readFileSync(join(folder, 'package.json'), 'utf8'));

/**
 * A package's license under its name.
 *
 * @param {string} folder
 * @returns {string}
 */
function noticeOf(folder) {
  const { name } = manifestOf(folder);
  const license = readdirSync(folder).find((f) => /^license/i.test(f));
  if (!license) throw new Error(`${name} has no license to ship`);
  const text = readFileSync(join(folder, license), 'utf8').trim();
  return `### ${name}\n\n\`\`\`text\n${text}\n\`\`\`\n`;
}

/** @type {Set<string>} */
const folders = new Set();
for (const folder of BUNDLES.flatMap(foldersIn)) {
  withDependencies(folder, folders);
}
const sections = new Set([...folders].map(noticeOf).sort());
writeFileSync(
  join(ROOT, 'dist/vscode/NOTICE.md'),
  [
    readFileSync(join(ROOT, 'NOTICE.md'), 'utf8'),
    '## Bundled libraries\n\nThese npm packages are in the extension as published, under the licenses below.\n',
    ...sections,
  ].join('\n'),
);
console.log(
  `notices: ${[...folders]
    .map((f) => manifestOf(f).name)
    .sort()
    .join(', ')}`,
);
