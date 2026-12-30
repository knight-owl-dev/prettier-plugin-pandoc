// Many files as Pandoc's CLI reads them: one text, each file in turn, and
// the way back from an offset in it to the file and the offset there.
//
// Pandoc reads its inputs as one document: each file, a byte order mark
// dropped, ending in a newline, one added where it has none (an empty file
// adds nothing), then a newline more. So a definition in one file serves
// the others, and a fence or div left open runs on into the next. Each
// file keeps positions of its own, which raw TeX's extent compares, so
// `readMarkdown` takes the files as `sources`.
//
// Ported from Pandoc's `Text.Pandoc.Sources` and commonmark's
// `Commonmark.Types`.

import { readerPositions } from './input.js';
import { lastStarting } from './source-text.js';

/**
 * The text of `files` joined as Pandoc joins them, and where an offset in
 * it is: its file's path, and the offset there. An offset in what the join
 * added is at the end of the file before it.
 *
 * @see Text.Pandoc.Sources.toSources
 * @param {{path: string, text: string}[]} files
 * @returns {{text: string, sources: {path: string, at: number}[], locate: (offset: number) => {path: string, offset: number}}}
 */
export function toSources(files) {
  const pieces = [];
  let text = '';
  for (const { path, text: source } of files) {
    const skip = source.startsWith('﻿') ? 1 : 0;
    const body = source.slice(skip);
    const ended = body === '' || body.replaceAll('\r', '').endsWith('\n');
    pieces.push({ at: text.length, path, skip, length: body.length });
    text += `${body}${ended ? '' : '\n'}\n`;
  }
  const locate = (offset) => {
    let lo = 0;
    let hi = pieces.length - 1;
    while (lo < hi) {
      const mid = (lo + hi + 1) >> 1;
      if (pieces[mid].at <= offset) lo = mid;
      else hi = mid - 1;
    }
    const { at, path, skip, length } = pieces[lo];
    return { path, offset: skip + Math.min(offset - at, length) };
  };
  const sources = pieces.map(({ path, at }) => ({ path, at }));
  return { text, sources, locate };
}

/**
 * A span of `files`' joined text as Pandoc's `sourcepos` writes a range,
 * `file@line:col-line:col`, its end exclusive: one range for each file it
 * covers text of, `;` between them.
 *
 * @see Commonmark.Types.prettyRange
 * @param {{path: string, text: string}[]} files
 * @param {number} tabStop
 * @returns {(start: number, end: number) => string}
 */
export function sourceRanges(files, tabStop) {
  const { sources, locate } = toSources(files);
  const places = files.map((f) => readerPositions(f.text, tabStop));
  return (start, end) => {
    const ranges = [];
    let k = lastStarting(sources, start, true);
    do {
      const next = sources[k + 1]?.at ?? Number.POSITIVE_INFINITY;
      const from = locate(Math.max(start, sources[k].at)).offset;
      // The join's last newline is no file's: before it is the file's end.
      const to = locate(Math.min(end, next - 1)).offset;
      if (from < to || ranges.length === 0) {
        const [a, b] = [places[k](from), places[k](Math.max(from, to))];
        ranges.push(
          `${sources[k].path}@${a.line}:${a.column}-${b.line}:${b.column}`,
        );
      }
      k++;
    } while (k < sources.length && sources[k].at < end);
    return ranges.join(';');
  };
}
