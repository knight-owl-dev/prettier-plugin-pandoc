// A file's bytes as text, as Pandoc's CLI reads them, but for a carriage
// return inside a character: Pandoc drops it first.

import { isUtf8 } from 'node:buffer';

/**
 * `bytes` as UTF-8, or as Latin-1 where they are not. Throws on the binary
 * formats Pandoc refuses.
 *
 * @see Text.Pandoc.App.Input.inputToText
 * @param {Buffer} bytes
 * @returns {string}
 */
export function decode(bytes) {
  if (isUtf8(bytes)) return bytes.toString('utf8');
  const text = bytes.toString('latin1');
  if (isBinary(text)) throw new Error('it is binary, not text');
  return text;
}

// A zip file's, a PDF's, an older Microsoft format's and a DjVu's, whose
// length splits its own.
const isBinary = (text) =>
  ['PK\x03\x04', '%PDF-', '\xd0\xcf\x11\xe0\xa1\xb1\x1a\xe1'].some((s) =>
    text.startsWith(s),
  ) ||
  (text.startsWith('AT&TFORM') && text.startsWith('DJV', 12));
