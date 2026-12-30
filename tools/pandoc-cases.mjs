// Pandoc's own test cases, read by pandoc-parser and by Pandoc: the inputs of
// `test/command/*.md` and the readers' test files, from the sdist of the
// release the oracle runs. A LaTeX input is read as raw TeX and inside
// Markdown too. Each difference prints with where the two reads part.
//
//   node tools/pandoc-cases.mjs [MATCH] [SHOW]
//
// MATCH keeps the cases whose name contains it; SHOW is how many differences
// print.

// @ts-nocheck

import { spawn } from 'node:child_process';
import { readdirSync, readFileSync } from 'node:fs';
import { availableParallelism, tmpdir } from 'node:os';
import { join } from 'node:path';
import { unpack } from './lib/hackage.mjs';
import { comparable } from './lib/pandoc.mjs';
import { args, load, ROOT } from './lib/run.mjs';

const { match, show } = args({ match: '', show: '4' });
const parser = await load('packages/pandoc-parser/src/index.js');
const { pandocVersion } = await load(
  'packages/pandoc-parser/test/helpers/oracle.js',
);
const { pandoc } = JSON.parse(
  readFileSync(join(ROOT, 'packages/pandoc-parser/upstream.json'), 'utf8'),
);
const release = pandocVersion();
// A release not reviewed yet has no digest on record.
const sha256 = release === pandoc.release ? pandoc.sha256 : undefined;
const dir = join(await unpack(`pandoc-${release}`, sha256), 'test');

// Extensions the port does not read, all off by default.
const UNPORTED = [
  ...['alerts', 'ascii_identifiers', 'emoji', 'gfm_auto_identifiers'],
  ...['wikilinks_title_after_pipe', 'wikilinks_title_before_pipe'],
];

const FILES = [
  ...['latex-reader.latex', 'markdown-citations.txt'],
  ...['markdown-reader-more.txt', 'pipe-tables.txt', 'tables.txt'],
  'testsuite.txt',
];

/** @type {{name: string, format: string, text: string}[]} */
const cases = [];
let unported = 0;

/**
 * Add a case whose name has `match`, counted instead where its format needs an
 * extension the port does not read.
 *
 * @param {string} name
 * @param {string} format
 * @param {string} text
 */
function add(name, format, text) {
  if (!name.includes(match)) return;
  if (UNPORTED.some((e) => format.includes(`+${e}`))) unported++;
  else cases.push({ name: `${name} [${format}]`, format, text });
}

// A command test: a fenced block of `% pandoc ARGS`, the input, and `^D`.
const COMMAND =
  /^(`{3,})[^\n]*\n% pandoc([^\n]*)\n([\s\S]*?)\n\^D\n[\s\S]*?^\1$/gm;
const commands = join(dir, 'command');
for (const file of readdirSync(commands).filter((f) => f.endsWith('.md'))) {
  const tests = readFileSync(join(commands, file), 'utf8').matchAll(COMMAND);
  for (const [k, [, , options, input]] of [...tests].entries()) {
    const [, given = 'markdown'] =
      /(?:-f|--from)[ =]?(\S+)/.exec(options) ?? [];
    if (!/^(?:latex|markdown)(?:[+-][a-z_]+)*$/.test(given)) continue;
    const formats = given.startsWith('latex')
      ? new Set([given, 'latex+raw_tex', 'markdown'])
      : [given];
    for (const format of formats) add(`${file}#${k + 1}`, format, `${input}\n`);
  }
}
for (const file of FILES) {
  const format = file.endsWith('.latex') ? 'latex' : 'markdown';
  add(file, format, readFileSync(join(dir, file), 'utf8'));
}
if (cases.length === 0) {
  console.error(`no case's name contains ${JSON.stringify(match)}`);
  process.exit(2);
}

/**
 * Pandoc's read as JSON, or `ERROR …`. Run where no file a case includes
 * exists, as the port has none.
 *
 * @param {string} format
 * @param {string} text
 * @returns {Promise<string>}
 */
const pandocRead = (format, text) =>
  new Promise((done, fail) => {
    const run = spawn('pandoc', ['-f', format, '-t', 'json'], {
      cwd: tmpdir(),
    });
    let out = '';
    let err = '';
    run.stdout.setEncoding('utf8').on('data', (s) => {
      out += s;
    });
    run.stderr.setEncoding('utf8').on('data', (s) => {
      err += s;
    });
    run.on('error', fail);
    run.on('close', (status) => done(status === 0 ? out : `ERROR ${err}`));
    // Pandoc closes its input early where it refuses the format.
    run.stdin.on('error', () => {});
    run.stdin.end(text);
  });

/**
 * The port's read as JSON, or `ERROR …`.
 *
 * @param {string} format
 * @param {string} text
 * @returns {string}
 */
function portRead(format, text) {
  const extensions = format.match(/[+-][a-z_]+/g) ?? [];
  const read = format.startsWith('latex')
    ? parser.readLaTeX
    : parser.readMarkdown;
  try {
    return JSON.stringify(parser.withoutSpans(read(text, { extensions })));
  } catch (e) {
    return `ERROR ${/** @type {Error} */ (e).message}`;
  }
}

let refused = 0;
const different = [];
const queue = [...cases];

/**
 * Compare cases off the queue until it is empty: one of several at once.
 *
 * @returns {Promise<void>}
 */
async function work() {
  for (let c = queue.shift(); c !== undefined; c = queue.shift()) {
    const want = comparable(await pandocRead(c.format, c.text), { meta: true });
    const got = comparable(portRead(c.format, c.text), { meta: true });
    if (want !== got) different.push({ ...c, want, got });
    else if (want === 'ERROR') refused++;
  }
}
const workers = Math.max(1, availableParallelism() - 2);
await Promise.all(Array.from({ length: workers }, work));

different.sort((a, b) => (a.name < b.name ? -1 : 1));
for (const { name, want, got } of different.slice(0, Number(show))) {
  let at = 0;
  while (at < want.length && want[at] === got[at]) at++;
  const from = Math.max(0, at - 80);
  console.log(`DIFFERS ${name}`);
  console.log(`  pandoc ...${want.slice(from, at + 200)}`);
  console.log(`  ours   ...${got.slice(from, at + 200)}`);
}
console.log(
  `Pandoc ${release}: ${cases.length} cases, ` +
    `${different.length} read differently, ${refused} refused by both; ` +
    `${unported} skipped for extensions not ported`,
);
process.exitCode = different.length === 0 ? 0 : 1;
