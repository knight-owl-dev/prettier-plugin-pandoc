// The spec's own examples, Pandoc's declarations, and the exports the README
// lists: each as the reader has it.

import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import * as api from '../src/index.js';
import { SOURCE } from '../src/pandoc/source.js';

const { PANDOC, readAnnotations, resolveAnnotations } = api;

/**
 * One of the package's documents.
 *
 * @param {string} name
 * @returns {string}
 */
const read = (name) =>
  readFileSync(new URL(`../${name}`, import.meta.url), 'utf8');

test("the spec's examples read with no warning", () => {
  const samples = [...read('SPEC.md').matchAll(/^```(\w+)\n([\s\S]*?)^```$/gm)];
  const annotated = samples.filter(([, , text]) => text.includes('@'));
  assert.equal(annotated.length, 4);
  const annotations = annotated.map(([, format, text]) =>
    readAnnotations(text, {
      format: /** @type {'markdown' | 'yaml'} */ (format),
    }),
  );
  const { classes, elements, warnings } = resolveAnnotations([annotations]);
  assert.deepEqual(warnings, []);
  const style = (/** @type {string} */ name) =>
    classes.get(name)?.attributes.get('style');
  assert.deepEqual(
    [...classes.keys()].map((name) => [
      name,
      style(name)?.default,
      style(name)?.type.map((t) => t.kind === 'value' && t.value),
    ]),
    [
      ['pullquote', 'plain', ['plain', 'ruled']],
      ['poem-date', 'right', ['left', 'center', 'right']],
      ['align', 'left', ['left', 'center', 'right']],
    ],
  );
  const image = [...(elements.get('image')?.keys() ?? [])];
  assert.deepEqual(image, ['width', 'height']);
});

test('the spec lists every flag', () => {
  const [, flags] = read('SPEC.md').split(/^### Flags$/m);
  const [section] = flags.split(/^### /m);
  const named = [...section.matchAll(/`([a-z]+)`/g)].map(([, name]) => name);
  const onClass = named.slice(0, named.indexOf('required')).join(', ');
  const onAttribute = named.slice(named.indexOf('required')).join(', ');
  const text = `<!--\n@class a (${onClass})\n@attr b (${onAttribute})\n-->\n`;
  const { classes, warnings } = readAnnotations(text);
  assert.deepEqual(warnings, []);
  assert.deepEqual(classes[0].elements?.length, 7);
});

test("Pandoc's annotations.md is what its module has", () => {
  assert.equal(
    SOURCE,
    read('src/pandoc/annotations.md'),
    'run `make annotations`',
  );
});

test("Pandoc's declarations have no mistake, and each says what it is", () => {
  const { classes, elements, warnings } = resolveAnnotations([[PANDOC]]);
  assert.deepEqual(warnings, []);
  for (const { name, text, elements } of classes.values()) {
    assert.ok(text && elements, name);
  }
  assert.ok(classes.has('smallcaps') && classes.has('unnumbered'));
  assert.ok(elements.get('image')?.has('width'));
  for (const [element, attributes] of elements) {
    for (const { name, text } of attributes.values()) {
      assert.ok(text, `${element} ${name}`);
    }
  }
});

test('the exports are those the README lists', () => {
  const [, section] = read('README.md').split(/^## Exports$/m);
  const [table] = section.split(/^## /m);
  const listed = [...table.matchAll(/^\| `(\w+)/gm)].map(([, name]) => name);
  assert.deepEqual(Object.keys(api).sort(), listed.sort());
});
