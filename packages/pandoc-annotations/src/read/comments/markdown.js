// The comments in Markdown, where Pandoc reads one: each line of them found in the
// source, whatever holds it there.

import { readMarkdown } from '@knight-owl-llc/pandoc-parser';

/** @typedef {import('../comments.js').Comment} Comment */
/** @typedef {import('../comments.js').Line} Line */

const SPACES = /\s/g;
const COMMENT = /<!--([\s\S]*?)-->/g;

/**
 * The comments in Markdown that Pandoc reads as comments: none in a code sample.
 *
 * @param {string} text
 * @param {{tabStop?: number}} [options]
 * @returns {Comment[]}
 */
export function markdownComments(text, options) {
  const { blocks, meta } = readMarkdown(text, options);
  return oneOfEach(htmlIn([blocks, meta])).flatMap((html) => {
    const lines = writtenLines(html, text);
    if (lines) return commentsIn(lines).map((own) => ({ lines: own }));
    const { raw, start: at } = html;
    const read = raw.split('\n').map((line) => ({ text: line, at }));
    return commentsIn(read).map((own) => ({ lines: own, at }));
  });
}

/**
 * A piece of raw HTML and its span, empty in metadata.
 *
 * @typedef {{raw: string, start: number, end: number}} Html
 */

/**
 * Each raw HTML node in `value` with nothing in it but comments, in order. Pandoc
 * gives each comment a node of its own; a `{=html}` block may have several.
 *
 * @param {unknown} value
 * @returns {Html[]}
 */
function htmlIn(value) {
  if (typeof value !== 'object' || value === null) return [];
  const { t, c, start, end } =
    /** @type {{t?: string, c?: unknown, start: number, end: number}} */ (
      value
    );
  if (t === 'RawBlock' || t === 'RawInline') {
    const [format, raw] = /** @type {[string, string]} */ (c);
    const isComments =
      format === 'html' && raw.replace(COMMENT, '').trim() === '';
    return isComments ? [{ raw, start, end }] : [];
  }
  return Object.values(value).flatMap(htmlIn);
}

/**
 * `html` with one piece for each place: Pandoc repeats a note's contents at each
 * reference to it, and a figure's caption in its image. In metadata, where all are
 * at one place, the text tells them apart.
 *
 * @param {Html[]} html
 * @returns {Html[]}
 */
function oneOfEach(html) {
  const seen = new Set();
  return html.filter(({ raw, start, end }) => {
    const place = start === end ? `${start} ${raw}` : `${start}`;
    if (seen.has(place)) return false;
    seen.add(place);
    return true;
  });
}

/**
 * The lines of a piece of HTML where `text` has them, without what is beside
 * them: a quote's or a list's markers, a table's other cells, the fences of a raw
 * block. Null where they aren't there, as in metadata.
 *
 * @param {Html} html
 * @param {string} text
 * @returns {Line[] | null}
 */
function writtenLines({ raw, start, end }, text) {
  const source = linesOf(text.slice(start, end), start);
  const column = start - (text.lastIndexOf('\n', start - 1) + 1);
  const out = [];
  let next = 0;
  for (const read of raw.split('\n')) {
    /** @type {Line | null} */
    let found = null;
    while (!found && next < source.length) {
      found = partOf(source[next], read, next === 0 ? 0 : column);
      next++;
    }
    if (!found) return null;
    out.push(found);
  }
  return out;
}

/**
 * The lines of `text`, which is at `start`.
 *
 * @param {string} text
 * @param {number} start
 * @returns {Line[]}
 */
function linesOf(text, start) {
  let at = start;
  return text.split('\n').map((line) => {
    const out = { text: line, at };
    at += line.length + 1;
    return out;
  });
}

/**
 * The part of `line` that Pandoc reads as `read`; null where there is none. Spaces
 * aren't compared, since a tab is read as several; the indent `read` has is kept.
 *
 * @param {Line} line
 * @param {string} read
 * @param {number} column Where a part in the middle of its line starts, or after.
 * @returns {Line | null}
 */
function partOf({ text, at }, read, column) {
  const sought = read.replace(SPACES, '');
  if (sought === '') return { text: '', at: at + text.length };
  const places = [...text.matchAll(/\S/g)].map(({ index }) => index);
  const near = places.findIndex((place) => place >= column);
  const first = indexIn(text.replace(SPACES, ''), sought, near);
  if (first === -1) return null;
  let from = places[first];
  const indent = read.search(/\S/);
  for (let n = indent; n > 0 && /\s/.test(text.charAt(from - 1)); n--) from--;
  const to = places[first + sought.length - 1] + 1;
  return { text: text.slice(from, to), at: at + from };
}

/**
 * Where `sought` is in `line`: at its end, or else the first from `near` on, or
 * from the start.
 *
 * @param {string} line
 * @param {string} sought
 * @param {number} near
 * @returns {number} -1 where it isn't there.
 */
function indexIn(line, sought, near) {
  if (line.endsWith(sought)) return line.length - sought.length;
  const at = line.indexOf(sought, near);
  return at === -1 ? line.indexOf(sought) : at;
}

/**
 * Each comment in `lines`, its marks left out.
 *
 * @param {Line[]} lines
 * @returns {Line[][]}
 */
function commentsIn(lines) {
  const joined = lines.map((l) => l.text).join('\n');
  return [...joined.matchAll(COMMENT)].map((match) => {
    const from = match.index + '<!--'.length;
    const [first, ...rest] = linesBetween(lines, from, from + match[1].length);
    return [{ ...first, isBesideMark: true }, ...rest];
  });
}

/**
 * The parts of `lines` between two offsets into them joined.
 *
 * @param {Line[]} lines
 * @param {number} from
 * @param {number} to
 * @returns {Line[]}
 */
function linesBetween(lines, from, to) {
  const out = [];
  let start = 0;
  for (const { text, at } of lines) {
    const [a, b] = [
      Math.max(from - start, 0),
      Math.min(to - start, text.length),
    ];
    if (a <= b) out.push({ text: text.slice(a, b), at: at + a });
    start += text.length + 1;
  }
  return out;
}
