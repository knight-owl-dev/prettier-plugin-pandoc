// A file's bytes as text: UTF-8, else Latin-1.

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { decode } from '../src/encoding.js';

const bytes = (...parts) =>
  Buffer.concat(parts.map((p) => Buffer.from(p, 'latin1')));

test('UTF-8, its byte order mark kept', () => {
  const text = '\ufeffcaf\xe9 \ufffd \u{1f600}\n';
  assert.equal(decode(Buffer.from(text)), text);
  assert.equal(decode(Buffer.alloc(0)), '');
});

const BINARY = {
  'a zip file': 'PK\x03\x04',
  'a PDF': '%PDF-1.7\n',
  'an older Word file': '\xd0\xcf\x11\xe0\xa1\xb1\x1a\xe1',
  'a DjVu file': 'AT&TFORM\0\n\x01\x02DJVM',
};

for (const [name, signature] of Object.entries(BINARY)) {
  test(`${name} is refused, unless it is UTF-8`, () => {
    assert.throws(() => decode(bytes(signature, '\xff')), /binary, not text/);
    assert.equal(decode(bytes('x', signature, '\xff')), `x${signature}\xff`);
  });
}

test('a PDF of ASCII alone is text, as Pandoc has it', () => {
  assert.equal(decode(bytes('%PDF-1.7\n')), '%PDF-1.7\n');
});
