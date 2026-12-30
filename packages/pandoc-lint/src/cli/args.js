// The command line: its options, each checked, and its files.

// @ts-nocheck

import { parseArgs } from 'node:util';
import { formatGithub, formatJson, formatText } from '../index.js';
import { CliError } from './error.js';

const USAGE = `usage: pandoc-lint [--format=text|json|github] [--strict] [--info] [--no-metadata] [--tab-stop=N] [--tree=FILE] [--tree-pos=NAME] [--shortcuts=FILE]... [FILE]...
       pandoc-lint --version`;

/**
 * How each `--format` prints the diagnostics.
 *
 * @type {Record<string, typeof formatText>}
 */
const FORMATS = { text: formatText, json: formatJson, github: formatGithub };

/**
 * How Node is to split the command line.
 *
 * @satisfies {import('node:util').ParseArgsConfig}
 */
const CONFIG = {
  allowPositionals: true,
  tokens: true,
  options: {
    format: { type: 'string', default: 'text' },
    strict: { type: 'boolean', default: false },
    info: { type: 'boolean', default: false },
    'no-metadata': { type: 'boolean', default: false },
    'tab-stop': { type: 'string', default: '4' },
    tree: { type: 'string' },
    'tree-pos': { type: 'string' },
    shortcuts: { type: 'string', multiple: true, default: [] },
  },
};

/**
 * What a run is to do: the files it reads, where its tree goes, if anywhere,
 * how it prints diagnostics, whether a warning fails it, and the linter's
 * options.
 *
 * @typedef {object} Args
 * @property {string[]} paths
 * @property {string[]} shortcuts
 * @property {string} [treePath]
 * @property {(diagnostics: import('../index.js').Diagnostic[]) => string} print
 * @property {boolean} strict
 * @property {import('../index.js').Options & {attribute?: string}} options
 */

/**
 * What the command line `argv` asks for. A `CliError` where an option is wrong
 * or there is no file to read.
 *
 * @param {string[]} argv
 * @returns {Args}
 */
export function parse(argv) {
  const { values, positionals: paths } = split(argv);
  for (const [name, value] of Object.entries(values)) {
    if ([value].flat().includes('')) throw usage(`--${name} needs a value`);
  }
  const { format, strict, info, shortcuts, tree: treePath } = values;
  if (!Object.hasOwn(FORMATS, format)) {
    const names = Object.keys(FORMATS).join(', ');
    throw usage(`--format is one of ${names}: ${format}`);
  }
  const tabStop = values['tab-stop'];
  if (!/^[1-9][0-9]*$/.test(tabStop)) {
    throw usage(`--tab-stop is a whole number from 1: ${tabStop}`);
  }
  if (paths.length + shortcuts.length === 0) throw usage('no files given');
  if (treePath && paths.length === 0) throw usage('--tree needs a manuscript');
  return {
    paths,
    shortcuts,
    treePath,
    print: FORMATS[format],
    strict,
    options: {
      info,
      noMetadata: values['no-metadata'],
      tabStop: Number(tabStop),
      attribute: values['tree-pos'],
    },
  };
}

/**
 * A command line as Node splits it into options and files. A value after a
 * space is refused: in `--tree *.md` it is the first file, to overwrite.
 *
 * @param {string[]} args
 * @returns {ReturnType<typeof parseArgs<typeof CONFIG>>}
 */
function split(args) {
  let found;
  try {
    found = parseArgs({ args, ...CONFIG });
  } catch (e) {
    const { code, message } = /** @type {NodeJS.ErrnoException} */ (e);
    if (code?.startsWith('ERR_PARSE_ARGS_')) throw usage(message);
    throw e;
  }
  for (const t of found.tokens) {
    if (t.kind === 'option' && t.inlineValue === false) {
      throw usage(`${t.rawName} takes its value after =`);
    }
  }
  return found;
}

/**
 * What is wrong with the command line, and how it is written.
 *
 * @param {string} problem
 * @returns {CliError}
 */
const usage = (problem) => new CliError(`${problem}\n${USAGE}`);
