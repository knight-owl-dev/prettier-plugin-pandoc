// Checks where pandoc-parser's `@see` tags point: each names a module that
// `upstream.json` records and something that module itself defines, at the
// version recorded. Prints those that don't, and the functions that cite nothing
// with their reasons when SHOW is `none`; exits 1 on any that don't. Sources
// come from Hackage (`lib/hackage.mjs`), which has none of GHC's own modules:
// what cites those is counted, not checked. A name that exists may still be the
// wrong one: only a reader can tell.
//
//   node tools/citations.mjs [SHOW]

// @ts-nocheck

import { readdirSync, readFileSync } from 'node:fs';
import { dirname, join, relative } from 'node:path';
import { unpack } from './lib/hackage.mjs';
import { args, ROOT } from './lib/run.mjs';

/**
 * An `@see` tag: where it is, and what follows it on its line.
 *
 * @typedef {{where: string, target: string}} Citation
 */

const { show } = args({ show: '' });
const PORT = join(ROOT, 'packages/pandoc-parser');
const upstream = JSON.parse(readFileSync(join(PORT, 'upstream.json'), 'utf8'));

/**
 * The files under `dir` whose names end in one of `endings`.
 *
 * @param {string} dir
 * @param {string[]} endings
 * @returns {string[]}
 */
const files = (dir, endings) =>
  readdirSync(dir, { recursive: true, encoding: 'utf8' })
    .filter((name) => endings.some((ending) => name.endsWith(ending)))
    .map((name) => join(dir, name));

/**
 * A package's modules by name, as their paths give it, each with its source and
 * what that includes: `System.FilePath.Posix` is all in an included file.
 *
 * @param {string} dir
 * @returns {[string, string][]}
 */
const modulesIn = (dir) =>
  files(dir, ['.hs', '.hsc']).map((path) => {
    const [name] = path.match(/([A-Z]\w*\/)*\w+(?=\.hsc?$)/) ?? [path];
    const source = readFileSync(path, 'utf8').replace(
      /^#include "(\w+\.hs)"/gm,
      (_, file) => readFileSync(join(dirname(path), file), 'utf8'),
    );
    return [name.replaceAll('/', '.'), source];
  });

/**
 * Whether a module's source defines `name`: a signature, an equation, a local
 * binding, a field, a type, class or instance, or a constructor.
 *
 * @param {string} text
 * @param {string} name
 * @returns {boolean}
 */
function defines(text, name) {
  // A literal's `=` or `|` makes no equation: `char '='`.
  const source = text.replace(/"(\\.|[^"\\\n])*"|'(\\.|[^'\\\n])'/g, "''");
  const n = RegExp.escape(name);
  const word = `(?<![\\w'])${n}(?![\\w'])`;
  const start = `(^|\\n)[ \\t]*(\\$\\()?((where|let|in)[ \\t]+)*`;
  if (
    [
      `${start}\\(?${n}\\)?(\\s*,\\s*[\\w']+)*\\s*::`,
      // `=` or `|` alone, no part of an operator such as `<|>` or `==`.
      `${start}${n}(\\s[^\\n=|]*)?\\s*(?<![<>/=|])[=|](?![<>=|])`,
      // An operator between its arguments.
      ...(/\w/.test(name)
        ? []
        : [`(^|\\n)[ \\t]*[^\\s=][^\\n=]*\\s${n}\\s[^\\n=]*=(?!=)`]),
      `(^|\\n)(data|newtype|type|class|instance|pattern)\\s([^\\n=]|=>)*${word}`,
    ].some((pattern) => new RegExp(pattern).test(source))
  ) {
    return true;
  }
  const isMade = new RegExp(
    `[=|]\\s*!?${word}|[,{]\\s*([\\w']+\\s*,\\s*)*${word}(\\s*,\\s*[\\w']+)*\\s*::`,
  );
  const types = source.match(/^(data|newtype)\s.*(\n([ \t].*)?)*/gm) ?? [];
  return types.some((type) => isMade.test(type));
}

/**
 * The port's `@see` tags.
 *
 * @returns {Citation[]}
 */
const citations = () =>
  files(join(PORT, 'src'), ['.js']).flatMap((path) =>
    readFileSync(path, 'utf8')
      .split('\n')
      .flatMap((line, k) => {
        const target = /^\s*(?:\/\*)?\*+\s*@see\s+(.*?)\s*(?:\*\/)?$/.exec(
          line,
        );
        const where = `${relative(ROOT, path)}:${k + 1}`;
        return target === null ? [] : [{ where, target: target[1] }];
      }),
  );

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
  // In brackets where TypeScript would misread it: [renderTags'].
  const cited = target.split(/\s/)[0].replace(/^\[(.*)\]$/, '$1');
  if (recorded.has(cited)) return 'names a module alone';
  const [, from, name] = /^((?:[A-Z]\w*\.)*[A-Z]\w*)\.(\S+)$/.exec(cited) ?? [];
  if (from === undefined) return 'names no module';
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
const pandoc = new Map(modulesIn(await unpack(`pandoc-${release}`, sha256)));
for (const module of Object.keys(upstream.modules)) {
  recorded.set(module, pandoc.get(module));
}
for (const [name, library] of Object.entries(upstream.libraries)) {
  const isGHC = library.sha256 === undefined;
  const sources = isGHC
    ? null
    : new Map(
        modulesIn(await unpack(`${name}-${library.version}`, library.sha256)),
      );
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
