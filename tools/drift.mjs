// What moved upstream between the Pandoc the port was reviewed on
// (`upstream.json`) and the one the oracle runs: each ported module's diff, the
// manual's, each followed library's at the version the new binary links, Pandoc's
// dependencies added and dropped, and its changelog between the two. Sources
// come from Hackage (`lib/hackage.mjs`). Writes `.scratch/pandoc-<to>/`: its
// README.md is the summary the review in docs/bumping-pandoc.md starts from,
// its review.yaml the log, an entry for each definition, data file and library
// that changed. Run again, it leaves what the reviewer wrote.
//
//   node tools/drift.mjs [RECORD]
//
// RECORD: another `upstream.json` to start from, an earlier review's.

import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { format } from 'prettier';
import { digest, unpack } from './lib/hackage.mjs';
import { defines, definitions, modulesIn } from './lib/haskell.mjs';
import { citations, citedIn, PORT, splitCited } from './lib/port.mjs';
import {
  addChange,
  formatLog,
  OTHER,
  openReview,
  reviewFile,
} from './lib/review.mjs';
import { args, load } from './lib/run.mjs';

const { pandocLinks, pandocVersion } = await load(
  'packages/pandoc-parser/test/helpers/oracle.js',
);
const RECORD = join(PORT, 'upstream.json');
const { record } = args({ record: RECORD });
/**
 * What the port follows, as `upstream.json` records it.
 *
 * @typedef {object} UpstreamRecord
 * @property {{release: string, sha256?: string}} pandoc
 * @property {Record<string, string>} modules
 * @property {Record<string, string>} data
 * @property {Record<string, {version: string, sha256?: string, modules: string[]}>} libraries
 */

/**
 * The record in `file`.
 *
 * @param {string} file
 * @returns {UpstreamRecord}
 */
const recordIn = (file) => JSON.parse(readFileSync(file, 'utf8'));
const upstream = recordIn(record);
// The record as it is: what it lists that an earlier one doesn't is new.
const current = recordIn(RECORD);

const from = upstream.pandoc.release;
const to = pandocVersion();
if (to === from) {
  console.log(
    `The port was reviewed on Pandoc ${to}, the one the oracle runs.`,
  );
  process.exit(0);
}
const LOG = reviewFile(to);
const OUT = dirname(LOG);
// Before anything is written there: another review's log stops the run.
openReview(LOG, from, to);
/**
 * What the log is to hold: `addChange`'s arguments.
 *
 * @type {[module: string, name: string, change: string, places?: string[]][]}
 */
const changes = [];

/**
 * The unified diff of `a` and `b` (recursive for directories), written to
 * `file` when they differ, with its lines added and removed.
 *
 * @param {string} a
 * @param {string} b
 * @param {string} file
 * @returns {string | null} The lines, `+3 -1`; null where they are the same.
 */
function diff(a, b, file) {
  const run = spawnSync('diff', ['-ruN', a, b], {
    encoding: 'utf8',
    maxBuffer: 256 * 1024 * 1024,
  });
  if (run.status === null || run.status > 1) throw new Error(run.stderr);
  if (run.status === 0) return null;
  mkdirSync(join(file, '..'), { recursive: true });
  writeFileSync(file, run.stdout);
  const lines = run.stdout.split('\n');
  const count = (sign) =>
    lines.filter((l) => l.startsWith(sign) && !l.startsWith(sign.repeat(3)))
      .length;
  return `+${count('+')} -${count('-')}`;
}

/**
 * The packages the library's `build-depends` name, its common stanzas' too: an
 * entry runs on in lines indented past its field.
 *
 * @param {string} cabal The path of the `.cabal` file.
 * @returns {Set<string>}
 */
function dependencies(cabal) {
  const names = new Set();
  let library = false;
  let listing = -1;
  for (const line of readFileSync(cabal, 'utf8').split('\n')) {
    const indent = line.search(/\S/);
    if (indent === 0) library = /^(library|common)\b/.test(line);
    if (indent >= 0 && indent <= listing) listing = -1;
    const field = line.match(/^\s*build-depends:\s*(.*)$/);
    if (library && field) listing = indent;
    const entry = (field ? field[1] : line).trim();
    if (listing >= 0 && /^[A-Za-z]/.test(entry)) {
      for (const part of entry.split(',')) {
        const name = part.trim().match(/^[A-Za-z][\w-]*/);
        if (name) names.add(name[0]);
      }
    }
  }
  return names;
}

/**
 * Write Markdown beside the log, formatted.
 *
 * @param {string} name
 * @param {string} text
 */
async function writeMarkdown(name, text) {
  const formatted = await format(text, {
    parser: 'markdown',
    proseWrap: 'always',
  });
  writeFileSync(join(OUT, name), formatted);
}

/**
 * The changelog's sections after `from`, up to `to`; empty where it lacks
 * either.
 *
 * @param {string} file
 * @returns {string}
 */
function changelog(file) {
  const heading = (v) =>
    new RegExp(`^## pandoc ${v.replaceAll('.', '\\.')} `, 'm');
  const text = readFileSync(file, 'utf8');
  const start = text.search(heading(to));
  const end = text.search(heading(from));
  return start < 0 || end < start ? '' : text.slice(start, end);
}

/**
 * A Markdown table, or `None.` where it has no rows.
 *
 * @param {string[]} header
 * @param {string[][]} rows
 * @returns {string}
 */
const table = (header, rows) =>
  rows.length === 0
    ? '\nNone.\n'
    : `\n| ${header.join(' | ')} |\n|${header.map(() => ' --- |').join('')}\n${rows
        .map((r) => `| ${r.join(' | ')} |`)
        .join('\n')}\n`;

/**
 * Where the port cites each name of a module.
 *
 * @type {Map<string, Map<string, string[]>>}
 */
const cited = new Map();
for (const { where, target } of citations()) {
  const split = splitCited(citedIn(target));
  if (split === null) continue;
  const [module, name] = split;
  const names = cited.get(module) ?? new Map();
  cited.set(module, names);
  const short = where.replace('packages/pandoc-parser/src/', '');
  names.set(name, [...(names.get(name) ?? []), short]);
}

/**
 * Log each definition of `module`, and its imports, that changed beyond comments
 * and blank lines, and write their diffs, each whole, to `definitions/`.
 *
 * @param {string} module
 * @param {string} before The module's source, empty where it had none.
 * @param {string} after
 */
function review(module, before, after) {
  const [a, b] = [definitions(before), definitions(after)];
  const names = cited.get(module) ?? new Map();
  // What the port cites inside a definition: a local binding, a constructor.
  const inner = [...names.keys()].filter((n) => !a.has(n) && !b.has(n));
  const diffs = [];
  for (const name of new Set([...a.keys(), ...b.keys()])) {
    const [was, is] = [a.get(name), b.get(name)];
    if (was === is) continue;
    const text = `${was ?? ''}\n${is ?? ''}`;
    const places = [name, ...inner.filter((n) => defines(text, n))].flatMap(
      (n) => names.get(n) ?? [],
    );
    changes.push([
      module,
      name,
      was === undefined ? 'added' : is === undefined ? 'removed' : 'changed',
      places,
    ]);
    diffs.push(`=== ${name}\n${wholeDiff(was ?? '', is ?? '')}`);
  }
  if (diffs.length === 0) return;
  mkdirSync(join(OUT, 'definitions'), { recursive: true });
  writeFileSync(join(OUT, `definitions/${module}.diff`), diffs.join('\n'));
}

/**
 * Two texts' diff, every line of them in it.
 *
 * @param {string} a
 * @param {string} b
 * @returns {string}
 */
function wholeDiff(a, b) {
  const [was, is] = [join(tmpdir(), 'was'), join(tmpdir(), 'is')];
  writeFileSync(was, a === '' ? '' : `${a}\n`);
  writeFileSync(is, b === '' ? '' : `${b}\n`);
  const { stdout } = spawnSync('diff', ['-U', '99999', was, is], {
    encoding: 'utf8',
  });
  // Its first lines name the files and the range.
  return stdout.split('\n').slice(3).join('\n');
}

const pandocFrom = await unpack(`pandoc-${from}`, upstream.pandoc.sha256);
const pandocTo = await unpack(`pandoc-${to}`);

// Each ported module and data path by its source path, and the name of its
// diff.
const listed = Object.keys({ ...upstream.modules, ...current.modules });
const ported = [
  ...listed.map((m) => [m, `src/${m.replaceAll('.', '/')}.hs`]),
  ...Object.keys({ ...upstream.data, ...current.data }).map((p) => [p, p]),
  // What pandoc-annotations takes most of Pandoc's classes and attributes from.
  ['MANUAL.txt', 'MANUAL.txt'],
];
const modules = [];
for (const [name, path] of ported) {
  const file = `pandoc/${name.replaceAll('/', '-')}.diff`;
  const moved = existsSync(join(pandocTo, path))
    ? diff(join(pandocFrom, path), join(pandocTo, path), join(OUT, file))
    : 'removed';
  if (!moved) continue;
  modules.push([`\`${name}\``, moved, file]);
  if (name === path) {
    changes.push([OTHER, name, moved === 'removed' ? 'removed' : 'changed']);
  }
}

{
  const [was, is] = [modulesIn(pandocFrom), modulesIn(pandocTo)];
  for (const module of listed) {
    review(module, was.get(module) ?? '', is.get(module) ?? '');
  }
}

const before = dependencies(join(pandocFrom, 'pandoc.cabal'));
const after = dependencies(join(pandocTo, 'pandoc.cabal'));
const added = [...after].filter((n) => !before.has(n)).sort();
const dropped = [...before].filter((n) => !after.has(n)).sort();
diff(
  join(pandocFrom, 'pandoc.cabal'),
  join(pandocTo, 'pandoc.cabal'),
  join(OUT, 'pandoc.cabal.diff'),
);

const names = Object.keys(upstream.libraries);
const links = pandocLinks([...names, ...added]);
const libraries = [];
for (const name of names) {
  const { version: follows, sha256 } = upstream.libraries[name];
  const linked = links[name];
  if (linked.join() === follows) continue;
  changes.push([OTHER, name, linked.length === 0 ? 'removed' : 'moved']);
  if (linked.length !== 1 || name === 'ghc') {
    libraries.push([name, follows, linked.join(', ') || 'none', '', '']);
    continue;
  }
  const file = `libraries/${name}-${follows}-${linked[0]}.diff`;
  const was = await unpack(`${name}-${follows}`, sha256);
  const is = await unpack(`${name}-${linked[0]}`);
  const moved = diff(was, is, join(OUT, file));
  const [a, b] = [modulesIn(was), modulesIn(is)];
  const followed = [upstream, current].flatMap(
    ({ libraries }) => libraries[name]?.modules ?? [],
  );
  for (const module of new Set(followed)) {
    review(module, a.get(module) ?? '', b.get(module) ?? '');
  }
  const id = `${name}-${linked[0]}`;
  libraries.push([
    name,
    follows,
    linked[0],
    `\`${digest(id)}\``,
    moved ? file : '',
  ]);
}
for (const name of added) {
  const linked = links[name];
  if (linked.length === 1) await unpack(`${name}-${linked[0]}`);
}

/**
 * An added dependency, the version Pandoc links and its sdist's sha256.
 *
 * @param {string} name
 * @returns {string}
 */
function addedEntry(name) {
  const linked = links[name];
  if (linked.length !== 1)
    return `${name} (${linked.join(', ') || 'not linked'})`;
  return `${name} ${linked[0]} (\`${digest(`${name}-${linked[0]}`)}\`)`;
}

// What Pandoc took on, or the port did since the record it starts from.
const taken = Object.keys(current.libraries).filter((n) => !names.includes(n));
for (const name of new Set([...added, ...taken])) {
  changes.push([OTHER, name, 'added']);
}

mkdirSync(OUT, { recursive: true });
// Read only now: the reviewer may have written in it since the run began.
const log = openReview(LOG, from, to);
for (const change of changes) addChange(log, ...change);
writeFileSync(LOG, formatLog(log));

await writeMarkdown(
  'changelog.md',
  `# Pandoc's changelog, ${from} → ${to}

${changelog(join(pandocTo, 'changelog.md'))}`,
);

const paths = ported.map(([, path]) => path);

await writeMarkdown(
  'README.md',
  `# Pandoc ${from} → ${to}

What moved upstream since the port was reviewed on ${from}; the review:
docs/bumping-pandoc.md. Sources unpacked in \`.scratch/hackage/\`; Pandoc's
changes in its own words in \`changelog.md\`. The log to fill in, an entry for
each definition, data file and library that changed: \`review.yaml\`.

Pandoc ${to}'s sdist sha256, for the restamp: \`${digest(`pandoc-${to}`)}\`.

## Ported modules and data that changed
${table(['Upstream', 'Lines', 'Diff'], modules)}
${ported.length - modules.length} others unchanged.

## Libraries the port follows, moved
${table(['Library', 'Follows', 'Linked', 'Linked sha256', 'Diff'], libraries)}
## Pandoc's dependencies

Added: ${added.map(addedEntry).join(', ') || 'none'}.
Dropped: ${dropped.join(', ') || 'none'}. In full: \`pandoc.cabal.diff\`.

## Commits

\`\`\`sh
git -C <pandoc clone> log --format='%h %ad %s' --date=short ${from}..${to} -- \\
  ${paths.join(' \\\n  ')}
\`\`\`
`,
);
console.log(join(OUT, 'README.md'));
console.log(LOG);
