// A file's bytes as text, as Pandoc's CLI reads them, but for a carriage
// return inside a character: Pandoc drops it first.

// @ts-nocheck

import { isUtf8 } from 'node:buffer';

/**
 * `bytes` as UTF-8, or as Latin-1 where they are not: then `notUtf8` is the
 * offset of the first that isn't, in the bytes and in the text alike. Throws
 * on the binary formats Pandoc refuses.
 *
 * @see Text.Pandoc.App.Input.inputToText
 * @param {Buffer} bytes
 * @returns {{text: string, notUtf8?: number}}
 */
export function decode(bytes) {
  if (isUtf8(bytes)) return { text: bytes.toString('utf8') };
  const text = bytes.toString('latin1');
  if (isBinary(text)) throw new Error('it is binary, not text');
  return { text, notUtf8: firstInvalid(bytes) };
}

/**
 * Whether a file's Latin-1 opens as a zip file's, a PDF's, an older Microsoft
 * format's or a DjVu's, whose length splits its own.
 *
 * @param {string} text
 * @returns {boolean}
 */
const isBinary = (text) =>
  ['PK\x03\x04', '%PDF-', '\xd0\xcf\x11\xe0\xa1\xb1\x1a\xe1'].some((s) =>
    text.startsWith(s),
  ) ||
  (text.startsWith('AT&TFORM') && text.startsWith('DJV', 12));

const REPLACEMENT = Buffer.from('\ufffd');

/**
 * Where decoding first writes U+FFFD for bytes that don't spell it.
 *
 * @param {Buffer} bytes Not all UTF-8.
 * @returns {number}
 */
function firstInvalid(bytes) {
  const decoded = bytes.toString('utf8');
  let from = 0;
  let at = 0;
  for (;;) {
    const found = decoded.indexOf('\ufffd', from);
    at += Buffer.byteLength(decoded.slice(from, found));
    const end = at + REPLACEMENT.length;
    if (!bytes.subarray(at, end).equals(REPLACEMENT)) return at;
    from = found + 1;
    at = end;
  }
}
