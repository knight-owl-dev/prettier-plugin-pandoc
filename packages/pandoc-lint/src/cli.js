#!/usr/bin/env node
// pandoc-lint [--format=text|json|github] [--strict] [--info] [--no-metadata] [--tab-stop=N]
//             [--shortcuts=FILE]... [FILE]...
// pandoc-lint --version
//
// Lints the files as one manuscript, read in the order given, as Pandoc
// reads several, and each shortcuts file's templates. Exits 1 on an error,
// or on any warning with `--strict`; 2 where it cannot lint.

import { readFileSync } from 'node:fs';
import { PANDOC_RELEASE } from '@knight-owl-llc/pandoc-parser/upstream';
import manifest from '../package.json' with { type: 'json' };
import { parse } from './cli/args.js';
import { CliError } from './cli/error.js';
import { decode } from './encoding.js';
import { lint, lintShortcuts } from './index.js';

try {
  process.exit(run(process.argv.slice(2)));
} catch (e) {
  // Anything else is a bug, to report: a parse error is a diagnostic.
  console.error(`pandoc-lint: ${e instanceof CliError ? e.message : e.stack}`);
  process.exit(2);
}

// The run `argv` asks for: its exit status.
function run(argv) {
  // Wherever it falls: a tool adds it to its usual options.
  if (argv.includes('--version')) {
    process.stdout.write(
      `pandoc-lint ${manifest.version}\npandoc ${PANDOC_RELEASE}\n`,
    );
    return 0;
  }
  const { paths, shortcuts, print, strict, options } = parse(argv);
  const diagnostics = [
    ...shortcuts
      .map(read)
      .flatMap(({ path, text, notUtf8 }) =>
        lintShortcuts(path, text, { ...options, notUtf8 }),
      ),
    ...lint(paths.map(read), options),
  ];
  process.stdout.write(print(diagnostics));
  const failing = strict ? ['error', 'warn'] : ['error'];
  return diagnostics.some((d) => failing.includes(d.severity)) ? 1 : 0;
}

function read(path) {
  try {
    return { path, ...decode(readFileSync(path)) };
  } catch (e) {
    throw new CliError(`cannot read ${path}: ${e.code ?? e.message}`);
  }
}
