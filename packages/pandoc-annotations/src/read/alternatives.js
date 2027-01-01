// A type's alternatives, each from the word that writes it.

import { pattern } from './pattern.js';

/** @typedef {import('../types.js').Alternative} Alternative */

/** The types there are without a `@type`. */
export const BUILT_IN = /** @type {const} */ ([
  'integer',
  'number',
  'boolean',
  'text',
]);

const RANGE = /^(integer|number)\((.*)\)$/;

// A range's ends, either left open: `2..4`, `0.5..`, `..1`.
const END = /-?\d+(?:\.\d+)?/;
const ENDS = pattern('')`^(${END})?\.\.(${END})?$`;

/**
 * The alternative `word` writes; null where its range is none.
 *
 * @param {string} word
 * @returns {Alternative | null}
 */
export function alternativeOf(word) {
  if (word.startsWith('"')) return { kind: 'value', value: unquoted(word) };
  const named = BUILT_IN.find((kind) => kind === word);
  if (named) return { kind: named };
  if (word.includes('(')) return rangeOf(word);
  const dot = word.lastIndexOf('.');
  if (dot === -1) return { kind: 'name', name: word };
  const [name, attribute] = [word.slice(0, dot), word.slice(dot + 1)];
  return { kind: 'attribute', class: name, attribute };
}

/**
 * `integer(2..4)` and the like; null where its ends are none, or the wrong way
 * round.
 *
 * @param {string} word
 * @returns {Alternative | null}
 */
function rangeOf(word) {
  const [, kind, inside] = word.match(RANGE) ?? [];
  const ends = inside?.trim().match(ENDS);
  if (!ends) return null;
  const [min, max] = ends.slice(1).map((n) => (n ? Number(n) : undefined));
  if (min === undefined && max === undefined) return null;
  if (min !== undefined && max !== undefined && min > max) return null;
  return {
    kind: /** @type {'integer' | 'number'} */ (kind),
    ...(min !== undefined && { min }),
    ...(max !== undefined && { max }),
  };
}

/**
 * What a word in quotes says.
 *
 * @param {string} word
 * @returns {string}
 */
export const unquoted = (word) => word.slice(1, -1).replace(/\\(["\\])/g, '$1');
