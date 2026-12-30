// A file's bytes as text: UTF-8, or Latin-1 from the first byte that isn't.

// @ts-nocheck

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { decode } from '../src/encoding.js';

/**
 * The bytes `parts` spell in Latin-1.
 *
 * @param {...string} parts
 * @returns {Buffer}
 */
const bytes = (...parts) =>
  Buffer.concat(parts.map((p) => Buffer.from(p, 'latin1')));

/**
 * A text's UTF-8, for `bytes` to spell.
 *
 * @param {string} text
 * @returns {string}
 */
const utf8 = (text) => Buffer.from(text).toString('latin1');

test('UTF-8, its byte order mark kept', () => {
  const text = '\ufeffcaf\xe9 \ufffd \u{1f600}\n';
  assert.deepEqual(decode(Buffer.from(text)), { text });
  assert.deepEqual(decode(Buffer.alloc(0)), { text: '' });
});

/** @type {Record<string, [Buffer, number]>} */
const LATIN1 = {
  'at the start': [bytes('\xe9a'), 0],
  'after characters of several bytes': [
    bytes(utf8('\xe9\u{1f600}'), '\xe9'),
    6,
  ],
  'after a U+FFFD the file spells': [bytes(utf8('\ufffda\ufffd'), '\xff'), 7],
  'a character cut short by the end': [bytes('ab', '\xf0\x9f'), 2],
  'a surrogate': [bytes('a', '\xed\xa0\x80'), 1],
  'UTF-16': [bytes('\xff\xfea\0'), 0],
};

for (const [name, [file, notUtf8]] of Object.entries(LATIN1)) {
  test(`Latin-1: ${name}`, () => {
    assert.deepEqual(decode(file), { text: file.toString('latin1'), notUtf8 });
  });
}

const BINARY = {
  'a zip file': 'PK\x03\x04',
  'a PDF': '%PDF-1.7\n',
  'an older Word file': '\xd0\xcf\x11\xe0\xa1\xb1\x1a\xe1',
  'a DjVu file': 'AT&TFORM\0\n\x01\x02DJVM',
};

for (const [name, signature] of Object.entries(BINARY)) {
  test(`${name} is refused, unless it is UTF-8`, () => {
    assert.throws(() => decode(bytes(signature, '\xff')), /binary, not text/);
    const { notUtf8 } = decode(bytes('x', signature, '\xff'));
    assert.notEqual(notUtf8, undefined);
  });
}

test('a PDF of ASCII alone is text, as Pandoc has it', () => {
  assert.deepEqual(decode(bytes('%PDF-1.7\n')), { text: '%PDF-1.7\n' });
});
