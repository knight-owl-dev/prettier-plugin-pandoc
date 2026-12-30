// Checks where pandoc-parser's `@see` tags point: each names a module that
// `upstream.json` records and something that module itself defines, at the
// version recorded. Prints those that don't, and the functions that cite nothing
// with their reasons when SHOW is `none`; exits 1 on any that don't. Sources
// come from Hackage (`lib/hackage.mjs`), which has none of GHC's own modules:
// what cites those is counted, not checked. A name that exists may still be the
// wrong one: only a reader can tell.
//
//   node tools/citations.mjs [SHOW]

import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { unpack } from './lib/hackage.mjs';
import { defines, modulesIn } from './lib/haskell.mjs';
import { citations, citedIn, PORT, splitCited } from './lib/port.mjs';
import { args } from './lib/run.mjs';

const { show } = args({ show: '' });
const upstream = JSON.parse(readFileSync(join(PORT, 'upstream.json'), 'utf8'));

/**
 * What is wrong with a target, or null.
 *
 * @param {string} target
 * @param {Map<string, string | null | undefined>} recorded Each module `upstream.json`
 *   lists, and its source: undefined where its package has no such module, null
 *   for GHC's own, which are in no sdist.
 * @returns {string | null}
 */
function fault(target, recorded) {
  const cited = citedIn(target);
  if (recorded.has(cited)) return 'names a module alone';
  const split = splitCited(cited);
  if (split === null) return 'names no module';
  const [from, name] = split;
  if (!recorded.has(from)) return `${from} is not in upstream.json`;
  const source = recorded.get(from);
  if (source === undefined) return `no module ${from} in its package`;
  if (source === null || defines(source, name)) return null;
  return `${from} does not define ${name}`;
}

const { release, sha256 } = upstream.pandoc;
/**
 * Each module `upstream.json` lists, and its source, as `fault` takes them.
 *
 * @type {Map<string, string | null | undefined>}
 */
const recorded = new Map();
/**
 * Pandoc's modules, and their sources.
 *
 * @type {Map<string, string>}
 */
const pandoc = modulesIn(await unpack(`pandoc-${release}`, sha256));
for (const module of Object.keys(upstream.modules)) {
  recorded.set(module, pandoc.get(module));
}
for (const [name, library] of Object.entries(upstream.libraries)) {
  const isGHC = library.sha256 === undefined;
  const sources = isGHC
    ? null
    : modulesIn(await unpack(`${name}-${library.version}`, library.sha256));
  for (const module of library.modules) {
    recorded.set(module, sources === null ? null : sources.get(module));
  }
}
const all = citations();
const own = all.filter(({ target }) => target.startsWith('none:'));
const wrong = all
  .filter(({ target }) => !target.startsWith('none:'))
  .map(({ where, target }) => [where, target, fault(target, recorded)])
  .filter(([, , why]) => why !== null);
const unchecked = all.filter(({ target }) =>
  [...recorded].some(
    ([module, source]) => source === null && target.startsWith(`${module}.`),
  ),
);
if (show === 'none') {
  for (const { where, target } of own) console.log(`${where} ${target}`);
}
for (const [where, target, why] of wrong)
  console.log(`${where} ${target}: ${why}`);
console.log(
  `${all.length} citations: ${own.length} of the port's own, ${unchecked.length} of GHC's not checked, ${wrong.length} wrong`,
);
process.exitCode = wrong.length > 0 ? 1 : 0;
