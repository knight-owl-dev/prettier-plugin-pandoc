// What no corpus file can hold, as each ends in a line break: a document that
// doesn't.

import assert from 'node:assert/strict';
import { test } from 'node:test';
import * as prettier from 'prettier';
import plugin from '../src/index.js';

const BLOCKS = ['# Notes', '---', '<hr>', '::: {.a}\nx\n:::', '```\nx\n```'];
const DEFINITIONS = ['[1]: https://pandoc.org', '[^1]: A note.'];

for (const block of BLOCKS) {
  for (const definition of DEFINITIONS) {
    const text = `${block}\n${definition}`;
    test(`a definition that ends the file: ${JSON.stringify(text)}`, async () => {
      const formatted = await prettier.format(text, {
        parser: 'markdown',
        plugins: [plugin],
      });
      assert.equal(formatted, `${block}\n\n${definition}\n`);
    });
  }
}
