// Pandoc as the oracle: its AST of a document, which the port's must equal,
// spans left out. Each format reads with Pandoc's default extensions.

// @ts-nocheck

import { spawnSync } from 'node:child_process';
import {
  existsSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

/** @typedef {import('../../src/index.js').Content} Content */

/**
 * A document in Pandoc's JSON.
 *
 * @typedef {object} Ast
 * @property {number[]} pandoc-api-version
 * @property {Record<string, {t: string, c?: Content}>} meta
 * @property {{t: string, c?: Content}[]} blocks
 */

/**
 * A message in Pandoc's `--log` JSON, and the fields its type has.
 *
 * @typedef {{type: string, verbosity: string, pretty: string, source?: string, line?: number, column?: number} & Record<string, unknown>} Message
 */

// The tab stops every comparison runs at: below, at and above Pandoc's
// default, since each indentation rule moves with it.
export const TAB_STOPS = [2, 4, 8];

/**
 * Pandoc's AST of `text`, its extensions changed by `ext`, as its JSON.
 *
 * @param {string} text
 * @param {number} [tabStop]
 * @param {string} [ext]
 * @returns {Ast}
 */
export function pandocAst(text, tabStop = 4, ext = '') {
  const args = ['-f', `markdown${ext}`, '-t', 'json', `--tab-stop=${tabStop}`];
  return JSON.parse(pandoc(args, text));
}

/**
 * Pandoc's AST of `text` read as LaTeX, its extensions changed by `ext`
 * (`+raw_tex`, …), as its JSON; `args` passed to Pandoc too, run in `cwd`.
 *
 * @param {string} text
 * @param {string} [ext]
 * @param {string[]} [args]
 * @param {string} [cwd]
 * @returns {Ast}
 */
export function pandocLaTeXAst(text, ext = '', args = [], cwd = undefined) {
  const flags = ['-f', `latex${ext}`, '-t', 'json', ...args];
  return JSON.parse(pandoc(flags, text, cwd));
}

/**
 * What Pandoc logs reading `text` from `format`: its `--log` JSON.
 *
 * @param {string} text
 * @param {string} [format]
 * @param {number} [tabStop]
 * @returns {Message[]}
 */
export function pandocLog(text, format = 'markdown', tabStop = 4) {
  const dir = mkdtempSync(join(tmpdir(), 'log-'));
  const log = join(dir, 'log.json');
  try {
    const args = ['-f', format, '-t', 'json', `--tab-stop=${tabStop}`];
    pandoc([...args, `--log=${log}`], text);
    return JSON.parse(readFileSync(log, 'utf8'));
  } finally {
    rmSync(dir, { recursive: true });
  }
}

/**
 * Pandoc's AST and log of `files`, read together as its CLI reads several,
 * at `tabStop`, from `format`.
 *
 * @param {{path: string, text: string | Buffer}[]} files
 * @param {number} [tabStop]
 * @param {string} [format]
 * @returns {{ast: Ast, log: Message[]}}
 */
export function pandocFiles(files, tabStop = 4, format = 'markdown') {
  const dir = mkdtempSync(join(tmpdir(), 'files-'));
  try {
    for (const { path, text } of files) writeFileSync(join(dir, path), text);
    const args = ['-f', format, '-t', 'json', `--tab-stop=${tabStop}`];
    const paths = files.map((f) => f.path);
    const out = pandoc([...args, '--log=log.json', ...paths], '', dir);
    const log = JSON.parse(readFileSync(join(dir, 'log.json'), 'utf8'));
    return { ast: JSON.parse(out), log };
  } finally {
    rmSync(dir, { recursive: true });
  }
}

/**
 * Pandoc's AST of `files`, read together as its CLI reads several.
 *
 * @param {{path: string, text: string}[]} files
 * @returns {Ast}
 */
export const pandocFilesAst = (files) => pandocFiles(files).ast;

/**
 * Pandoc's display width of each of `texts`, by doclayout as its Lua API
 * exposes it.
 *
 * @param {string[]} texts
 * @returns {number[]}
 */
export function pandocRealLength(texts) {
  const script =
    'for line in io.lines() do print(pandoc.layout.real_length(line)) end';
  const out = pandoc(['lua', '-e', script], `${texts.join('\n')}\n`);
  return out.trimEnd().split('\n').map(Number);
}

/**
 * The Pandoc release the oracle runs: `3.11`, `3.9.0.2`.
 *
 * @returns {string}
 */
export function pandocVersion() {
  return pandoc(['--version'], '')
    .split('\n')[0]
    .replace(/^pandoc /, '');
}

/**
 * Each version of each of `names` that Pandoc's binary links, read from the
 * cabal unit ids its static build leaves in it: `doclayout-0.6-<hash>`,
 * `parsec-3.1.18.0-inplace`, and GHC's as its store, `ghc-9.10.3-inplace`.
 *
 * @param {string[]} names
 * @returns {Record<string, string[]>}
 */
export function pandocLinks(names) {
  const dir = (process.env.PATH ?? '')
    .split(':')
    .find((d) => existsSync(join(d, 'pandoc')));
  if (!dir) throw new Error('pandoc is not on PATH');
  const binary = readFileSync(join(dir, 'pandoc'), 'latin1');
  return Object.fromEntries(
    names.map((name) => {
      const quoted = name.replace(/[.-]/g, '\\$&');
      const id = new RegExp(
        `(?<![\\w-])${quoted}-(\\d+(?:\\.\\d+)*)-(?:[0-9a-f]{8,}|inplace)`,
        'g',
      );
      const versions = new Set([...binary.matchAll(id)].map((m) => m[1]));
      return [name, [...versions].sort()];
    }),
  );
}

/**
 * What Pandoc writes, run with `args` on `input`, in `cwd`. Throws where it
 * fails.
 *
 * @param {string[]} args
 * @param {string} input
 * @param {string} [cwd]
 * @returns {string}
 */
function pandoc(args, input, cwd) {
  const run = spawnSync('pandoc', args, {
    input,
    cwd,
    encoding: 'utf8',
    maxBuffer: 64 * 1024 * 1024,
  });
  if (run.error) throw run.error;
  if (run.status !== 0) throw new Error(`pandoc failed: ${run.stderr}`);
  return run.stdout;
}
