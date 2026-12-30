// Pandoc's reads, for the tools: many documents through one `pandoc lua`
// process, and one through the CLI, which expands tabs before reading as
// the Lua reader does not.

// @ts-nocheck

import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const LUA = `local cases = pandoc.json.decode(io.read('a'))
local out = {}
for i, c in ipairs(cases) do
  local logged = #PANDOC_STATE.log
  local ok, d = pcall(pandoc.read, c.text, c.format, {tab_stop = c.tabStop})
  local log = {}
  for k = logged + 1, #PANDOC_STATE.log do
    log[#log + 1] = PANDOC_STATE.log[k]
  end
  out[i] = {
    json = ok and pandoc.write(d, 'json') or ('ERROR ' .. tostring(d)),
    log = pandoc.json.encode(log),
  }
end
io.write(pandoc.json.encode(out))`;

/** @typedef {import('../../packages/pandoc-parser/test/helpers/oracle.js').Message} Message */

/**
 * A document to read.
 *
 * @typedef {object} Read
 * @property {string} text
 * @property {string} [format] A reader with extensions, `latex+raw_tex`.
 * @property {number} [tabStop]
 */

/**
 * One `pandoc lua` run that reads every case: its output is `LUA`'s JSON,
 * unless it fails or runs past `seconds`.
 *
 * @param {Read[]} cases
 * @param {number} seconds
 * @returns {import('node:child_process').SpawnSyncReturns<string>}
 */
function runLua(cases, seconds) {
  const input = JSON.stringify(
    cases.map(({ text, format = 'markdown', tabStop = 4 }) => ({
      text,
      format,
      tabStop,
    })),
  );
  return spawnSync('pandoc', ['lua', '-e', LUA], {
    input,
    encoding: 'utf8',
    maxBuffer: 1 << 30,
    timeout: seconds * 1000,
  });
}

/**
 * Each case's read as Pandoc's JSON, `ERROR …` where reading fails, null
 * where it takes longer than `seconds`: a batch that times out is split
 * until the case that hangs stands alone. With `log`, each read beside
 * Pandoc's log of it, as `--log` writes it.
 *
 * @param {Read[]} cases
 * @param {{batch?: number, seconds?: number, log?: boolean}} [options]
 * @returns {(string | null | {json: string, log: Message[]})[]}
 */
export function readAll(
  cases,
  { batch = 100, seconds = 30, log = false } = {},
) {
  const read = (part) => {
    const run = runLua(part, seconds);
    if (run.status === 0) {
      return JSON.parse(run.stdout).map((r) =>
        log ? { json: r.json, log: listOf(JSON.parse(r.log)) } : r.json,
      );
    }
    if (part.length === 1) return [null];
    const half = Math.ceil(part.length / 2);
    return [...read(part.slice(0, half)), ...read(part.slice(half))];
  };
  const out = [];
  for (let i = 0; i < cases.length; i += batch) {
    out.push(...read(cases.slice(i, i + batch)));
  }
  return out;
}

/**
 * A list out of Lua's JSON, where an empty table is an object.
 *
 * @template T
 * @param {T[] | Record<string, never>} x
 * @returns {T[]}
 */
const listOf = (x) => (Array.isArray(x) ? x : []);

/**
 * The CLI's read of `text` as JSON, or `ERROR …`.
 *
 * @param {string} text
 * @param {{format?: string, tabStop?: number}} [options]
 * @returns {string}
 */
export function readCli(text, { format = 'markdown', tabStop = 4 } = {}) {
  const args = ['-f', format, '-t', 'json', `--tab-stop=${tabStop}`];
  const run = spawnSync('pandoc', args, { input: text, encoding: 'utf8' });
  return run.status === 0 ? run.stdout : `ERROR ${run.stderr.trim()}`;
}

/**
 * The CLI's log of reading `text`, as `--log` writes it.
 *
 * @param {string} text
 * @param {{format?: string, tabStop?: number}} [options]
 * @returns {Message[]}
 */
export function logCli(text, { format = 'markdown', tabStop = 4 } = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'log-'));
  const file = join(dir, 'log.json');
  try {
    const args = ['-f', format, '-t', 'json', `--tab-stop=${tabStop}`];
    spawnSync('pandoc', [...args, `--log=${file}`], { input: text });
    return JSON.parse(readFileSync(file, 'utf8'));
  } catch {
    return [];
  } finally {
    rmSync(dir, { recursive: true });
  }
}

/**
 * The CLI's native rendering of `text`, for reading by eye, or `ERROR …`.
 *
 * @param {string} text
 * @param {{format?: string, tabStop?: number}} [options]
 * @returns {string}
 */
export function nativeCli(text, { format = 'markdown', tabStop = 4 } = {}) {
  const args = ['-f', format, '-t', 'native', `--tab-stop=${tabStop}`];
  const run = spawnSync('pandoc', args, { input: text, encoding: 'utf8' });
  return run.status === 0 ? run.stdout : `ERROR ${run.stderr.trim()}`;
}

/**
 * A read to compare: its blocks, and its metadata where `meta`, soft breaks as
 * spaces where `soft`, and code in a language `sample` names by its attributes
 * alone, prettier's to lay out. `ERROR` for a read that failed, `HANG` for one
 * that timed out.
 *
 * @param {string | null} json A read as `readAll` gives it.
 * @param {{meta?: boolean, soft?: boolean, sample?: (language: string) => boolean}} [options]
 * @returns {string}
 */
export function comparable(json, { meta = false, soft = false, sample } = {}) {
  if (json === null) return 'HANG';
  if (json.startsWith('ERROR')) return 'ERROR';
  const doc = JSON.parse(json, (_, v) => {
    if (soft && v?.t === 'SoftBreak') return { t: 'Space' };
    const language = v?.t === 'CodeBlock' ? v.c[0][1][0] : undefined;
    if (language !== undefined && sample?.(language)) {
      return { t: 'CodeBlock', c: [v.c[0]] };
    }
    return v;
  });
  return JSON.stringify(meta ? [doc.meta, doc.blocks] : doc.blocks);
}
