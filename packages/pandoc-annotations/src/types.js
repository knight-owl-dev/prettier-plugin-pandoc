// The types an attribute's value can have, and whether one takes a value.

/**
 * One of a type's alternatives. A `name` is a `@type`'s and an `attribute`
 * another class's: resolving puts what they stand for in their place. A name that
 * `isUndeclared` in its own layer isn't looked up in one over it.
 *
 * @typedef {{kind: 'value', value: string, text?: string}
 *   | {kind: 'integer' | 'number', min?: number, max?: number, text?: string}
 *   | {kind: 'boolean' | 'text', text?: string}
 *   | {kind: 'name', name: string, text?: string, isUndeclared?: boolean}
 *   | {kind: 'attribute', class: string, attribute: string, text?: string}} Alternative
 */

/**
 * A type: a value is its when one of its alternatives takes it.
 *
 * @typedef {Alternative[]} Type
 */

const INTEGER = /^-?\d+$/;
const NUMBER = /^-?(?:\d+\.?\d*|\.\d+)$/;

/**
 * Whether `type` takes `value`. A name not resolved takes anything: what it
 * stands for isn't known.
 *
 * @param {Type} type
 * @param {string} value
 * @returns {boolean}
 */
export const accepts = (type, value) =>
  type.some((alternative) => takes(alternative, value));

/**
 * Whether one alternative takes `value`.
 *
 * @param {Alternative} alternative
 * @param {string} value
 * @returns {boolean}
 */
function takes(alternative, value) {
  switch (alternative.kind) {
    case 'value':
      return alternative.value === value;
    case 'integer':
      return INTEGER.test(value) && isWithin(alternative, Number(value));
    case 'number':
      return NUMBER.test(value) && isWithin(alternative, Number(value));
    case 'boolean':
      return value === 'true' || value === 'false';
    default:
      return true;
  }
}

/**
 * Whether `n` is in a range, its ends included; an end left open is none.
 *
 * @param {{min?: number, max?: number}} range
 * @param {number} n
 * @returns {boolean}
 */
const isWithin = ({ min = -Infinity, max = Infinity }, n) =>
  min <= n && n <= max;
