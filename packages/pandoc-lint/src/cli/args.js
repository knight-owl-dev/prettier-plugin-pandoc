// The command line: its options, each checked, and its files.

import { parseArgs } from 'node:util';
import { formatGithub, formatJson, formatText } from '../index.js';
import { CliError } from './error.js';

const USAGE = `usage: pandoc-lint [--format=text|json|github] [--strict] [--info] [--no-metadata] [--tab-stop=N] [--shortcuts=FILE]... [FILE]...
       pandoc-lint --version`;

const FORMATS = { text: formatText, json: formatJson, github: formatGithub };

const OPTIONS = {
  format: { type: 'string', default: 'text' },
  strict: { type: 'boolean', default: false },
  info: { type: 'boolean', default: false },
  'no-metadata': { type: 'boolean', default: false },
  'tab-stop': { type: 'string', default: '4' },
  shortcuts: { type: 'string', multiple: true, default: [] },
};

/**
 * What a run is to do: the files it reads, how it prints diagnostics,
 * whether a warning fails it, and the linter's options.
 *
 * @typedef {object} Args
 * @property {string[]} paths
 * @property {string[]} shortcuts
 * @property {(diagnostics: import('../index.js').Diagnostic[]) => string} print
 * @property {boolean} strict
 * @property {import('../index.js').Options} options
 */

/**
 * @param {string[]} argv
 * @returns {Args}
 */
export function parse(argv) {
  const { values, positionals: paths } = split(argv);
  for (const [name, value] of Object.entries(values)) {
    if ([value].flat().includes('')) throw usage(`--${name} needs a value`);
  }
  const { format, strict, info, shortcuts } = values;
  if (!Object.hasOwn(FORMATS, format)) {
    const names = Object.keys(FORMATS).join(', ');
    throw usage(`--format is one of ${names}: ${format}`);
  }
  const tabStop = values['tab-stop'];
  if (!/^[1-9][0-9]*$/.test(tabStop)) {
    throw usage(`--tab-stop is a whole number from 1: ${tabStop}`);
  }
  if (paths.length + shortcuts.length === 0) throw usage('no files given');
  return {
    paths,
    shortcuts,
    print: FORMATS[format],
    strict,
    options: {
      info,
      noMetadata: values['no-metadata'],
      tabStop: Number(tabStop),
    },
  };
}

// `argv` as Node splits it into options and files. A value after a space is
// refused: in `--shortcuts *.md` it is the first file.
function split(args) {
  const config = { options: OPTIONS, allowPositionals: true, tokens: true };
  let found;
  try {
    found = parseArgs({ args, ...config });
  } catch (e) {
    if (e.code?.startsWith('ERR_PARSE_ARGS_')) throw usage(e.message);
    throw e;
  }
  const spaced = found.tokens.find((t) => t.inlineValue === false);
  if (spaced) throw usage(`${spaced.rawName} takes its value after =`);
  return found;
}

const usage = (problem) => new CliError(`${problem}\n${USAGE}`);
