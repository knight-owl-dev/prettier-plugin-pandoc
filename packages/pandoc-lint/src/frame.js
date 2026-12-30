// A diagnostic laid out as keystone's manual specifies, so the linter's
// messages read as the engine's own: the severity and the problem on the
// first line, then each callout under a two-space gutter, in the manual's
// order. Prose wraps at 80 columns, a column a code point; relayed text
// keeps its lines behind a quote bar; control characters show in caret
// notation, or as U+FFFD.
//
// @see https://keystone.knight-owl.dev/engine/diagnostics/

// @ts-nocheck

const WIDTH = 80;
const GUTTER = '  ';
const QUOTE = '│ ';
const VALID = 'Valid: ';

// The callouts after the problem, in the order the manual gives them.
const ORDER = [
  'offenders',
  'verbatim',
  'because',
  'effect',
  'choices',
  'remedy',
  'see',
];

/**
 * The columns `s` takes: a code point each.
 *
 * @param {string} s
 * @returns {number}
 */
export const columns = (s) => [...s].length;

/**
 * The words of `s` in lines of at most `width` columns, `first` opening
 * the first line and `rest` each after it; a word too wide for a line has
 * one to itself.
 *
 * @param {string} s
 * @param {number} width
 * @param {string} first
 * @param {string} rest
 * @returns {string[]}
 */
export function wrap(s, width, first, rest) {
  const lines = [];
  let line = '';
  let used = 0;
  for (const word of s.split(/\s+/).filter(Boolean)) {
    const w = columns(word);
    if (line !== '' && used + 1 + w <= width) {
      line += ` ${word}`;
      used += 1 + w;
      continue;
    }
    if (line !== '') lines.push(line);
    const prefix = lines.length === 0 ? first : rest;
    line = prefix + word;
    used = columns(prefix) + w;
  }
  if (line !== '') lines.push(line);
  return lines;
}

/**
 * `line` with each control character but the tab in caret notation, and one
 * past ASCII, which has none, as U+FFFD, as Pandoc shows it.
 *
 * @param {string} line
 * @returns {string}
 */
export const printable = (line) =>
  // biome-ignore lint/suspicious/noControlCharactersInRegex: the characters it shows
  line.replace(/[\0-\x08\x0a-\x1f\x7f-\x9f]/g, (c) => {
    const code = c.charCodeAt(0);
    if (code > 0x7f) return '\ufffd';
    return code === 0x7f ? '^?' : `^${String.fromCharCode(code + 0x40)}`;
  });

/**
 * A callout's value as prose, its parts joined.
 *
 * @param {string | string[]} value
 * @returns {string}
 */
const text = (value) => (Array.isArray(value) ? value.join(' ') : value);

/**
 * Whether a callout has nothing to say.
 *
 * @param {string | string[] | undefined} value
 * @returns {boolean}
 */
const isEmpty = (value) =>
  value === undefined ||
  (Array.isArray(value) ? value.every((v) => v === '') : value === '');

/**
 * The lines callout `key` adds: offenders and relayed text line by line, the
 * URL on its own, the rest wrapped.
 *
 * @param {string} key One of `ORDER`.
 * @param {string | string[]} value
 * @returns {string[]}
 */
function lines(key, value) {
  switch (key) {
    case 'offenders':
    case 'verbatim': {
      const bar = key === 'verbatim' ? QUOTE : '';
      return [value]
        .flat()
        .filter((item) => item !== '')
        .flatMap((item) => item.replace(/\n$/, '').split('\n'))
        .map((line) => `${GUTTER}${bar}${line}`);
    }
    case 'choices': {
      const values = [value].flat().filter((v) => v !== '');
      const under = GUTTER + ' '.repeat(VALID.length);
      return wrap(values.join(', '), WIDTH, GUTTER + VALID, under);
    }
    case 'see':
      return [`${GUTTER}See ${value}`];
    default:
      return wrap(text(value), WIDTH, GUTTER, GUTTER);
  }
}

/**
 * A diagnostic's lines: `lead` and `severity` before its problem, then its
 * callouts.
 *
 * @param {string} severity `ERROR`, `WARN` or `INFO`.
 * @param {Record<string, string | string[]>} callouts
 * @param {string} [lead] What goes first: its location.
 * @returns {string[]}
 */
export function frame(severity, callouts, lead = '') {
  const out = wrap(
    text(callouts.problem),
    WIDTH,
    `${lead}${severity}: `,
    GUTTER,
  );
  for (const key of ORDER) {
    if (!isEmpty(callouts[key])) out.push(...lines(key, callouts[key]));
  }
  return out.map(printable);
}

/**
 * The line `start` is on, numbered `line`, carets under `start` to `end` or the
 * line's end; a tab a space, so that they line up.
 *
 * @param {string} text
 * @param {number} start
 * @param {number} end
 * @param {number} line
 * @returns {string[]} The line, then its carets.
 */
export function codeFrame(text, start, end, line) {
  const lineStart = text.lastIndexOf('\n', start - 1) + 1;
  const found = text.indexOf('\n', start);
  const lineEnd = found === -1 ? text.length : found;
  const content = text.slice(lineStart, lineEnd).replaceAll('\t', ' ');
  const before = [...text.slice(lineStart, start)].length;
  const width = Math.max(
    1,
    [...text.slice(start, Math.min(Math.max(start, end), lineEnd))].length,
  );
  const number = String(line);
  const pad = ' '.repeat(number.length);
  return [
    `${number} | ${content}`,
    `${pad} | ${' '.repeat(before)}${'^'.repeat(width)}`,
  ];
}
