#!/usr/bin/env node
// pandoc-lint [--format=text|json|github] [--strict] [--info] [--no-metadata] [--tab-stop=N]
//             [--tree=FILE] [--tree-pos=NAME] [--shortcuts=FILE]... [FILE]...
// pandoc-lint --version
//
// Lints the files as one manuscript, read in the order given, as Pandoc
// reads several, and each shortcuts file's templates. Exits 1 on an error,
// or on any warning with `--strict`; 2 where it cannot lint. `--tree` writes
// the manuscript as it was read, Pandoc's JSON with source positions.

// @ts-nocheck

import { PANDOC_RELEASE } from '@knight-owl-llc/pandoc-parser/upstream';
import manifest from '../package.json' with { type: 'json' };
import { parse } from './cli/args.js';
import { CliError } from './cli/error.js';
import { openTree, readInput } from './cli/files.js';
import { lint, lintShortcuts, lintWithTree } from './index.js';

try {
  process.exit(run(process.argv.slice(2)));
} catch (e) {
  // Anything else is a bug, to report: a parse error is a diagnostic.
  console.error(
    `pandoc-lint: ${e instanceof CliError ? e.message : /** @type {Error} */ (e).stack}`,
  );
  process.exit(2);
}

/**
 * The run `argv` asks for: its exit status.
 *
 * @param {string[]} argv
 * @returns {number}
 */
function run(argv) {
  // Wherever it falls: a tool adds it to its usual options.
  if (argv.includes('--version')) {
    process.stdout.write(
      `pandoc-lint ${manifest.version}\npandoc ${PANDOC_RELEASE}\n`,
    );
    return 0;
  }
  const { paths, shortcuts, treePath, print, strict, options } = parse(argv);
  const inputs = [...shortcuts, ...paths].map(readInput);
  // Only once each input is read: the tree's file could be any other.
  const writeTree =
    treePath === undefined ? undefined : openTree(treePath, inputs);
  const templates = inputs
    .slice(0, shortcuts.length)
    .flatMap(({ path, text, notUtf8 }) =>
      lintShortcuts(path, text, { ...options, notUtf8 }),
    );
  const files = inputs.slice(shortcuts.length);
  const manuscript = writeTree
    ? lintWithTree(files, options)
    : { diagnostics: lint(files, options), tree: null };
  const diagnostics = [...templates, ...manuscript.diagnostics];
  process.stdout.write(print(diagnostics));
  if (writeTree && manuscript.tree) writeTree(manuscript.tree);
  const failing = strict ? ['error', 'warn'] : ['error'];
  return diagnostics.some((d) => failing.includes(d.severity)) ? 1 : 0;
}
