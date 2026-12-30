// A checked document as Pandoc reads it: a scalar as Aeson's value, `.inf`
// text and `.nan` null; a mapping in its order, a key its scalar's text.
//
// Ported from yamlet-aeson's `Yamlet.Aeson`, and Pandoc's
// `Text.Pandoc.Readers.Metadata` over yamlet's
// `Yamlet.Internal.FromYaml`.

import { describeNode, Failure, scalarValue } from './compose.js';

/** @typedef {import('./compose.js').Mapping} Mapping */
/** @typedef {import('./compose.js').Node} Node */
/** @typedef {import('./compose.js').Scalar} Scalar */
/** @typedef {import('./schema.js').Scientific} Scientific */

/**
 * A decoded value, as Aeson's: a number is `{number}`, an object a `Map`
 * in the order its keys came. What a list or a `Map` holds is a `Value` too,
 * typed `unknown`: TypeScript 6 takes no JSDoc type that holds itself.
 *
 * @typedef {null | boolean | string | {number: Scientific} | unknown[] | Map<string, unknown>} Value
 */

// What a node that fails decodes to: its failures are in the list.
const FAILED = Symbol('failed');

/**
 * A checked node as Aeson's value. Throws the failure first in the text;
 * a node's failures are all found.
 *
 * @see Yamlet.Internal.FromYaml.runParserWithin
 * @param {Node} n
 * @returns {Value}
 */
export function fromYaml(n) {
  const failures = [];
  const v = parseValue(n, failures);
  if (v !== FAILED) return v;
  throw failures.reduce((a, b) => (b.offset < a.offset ? b : a));
}

// Aeson's zero, of exponent -1, as yamlet-aeson gives every zero.
const ZERO = { number: { coefficient: 0n, exponent: -1 } };

/**
 * A checked node as Aeson's value, or `FAILED`, its failures added to
 * `failures`.
 *
 * @see Yamlet.Aeson.FromYaml
 * @param {Node} n
 * @param {Failure[]} failures
 * @returns {Value | typeof FAILED}
 */
function parseValue(n, failures) {
  if (n.kind === 'seq') {
    const xs = n.items.map((x) => parseValue(x, failures));
    return xs.includes(FAILED) ? FAILED : /** @type {Value[]} */ (xs);
  }
  if (n.kind === 'map') return entries(n, failures);
  // The check left no alias.
  const v = scalarValue(/** @type {Scalar} */ (n));
  if (typeof v === 'bigint') return { number: { coefficient: v, exponent: 0 } };
  if (v === null || typeof v !== 'object') return v;
  const f = v.float;
  if (f === 'Infinity') return '+inf';
  if (f === 'NegativeInfinity') return '-inf';
  if (f === 'NaN') return null;
  if (f === 'NegativeZero' || f.coefficient === 0n) return ZERO;
  return { number: f };
}

/**
 * A mapping's entries, each key its scalar's text: a collection key fails;
 * of keys of one text, `1` and `"1"`, the last value in the first's place.
 *
 * @see Text.Pandoc.Readers.Metadata.OrderedYaml
 * @see Text.Pandoc.MetaFields.fromList
 * @param {Mapping} n
 * @param {Failure[]} failures
 * @returns {Map<string, Value> | typeof FAILED}
 */
function entries(n, failures) {
  const out = new Map();
  let failed = false;
  for (const [k, v] of n.pairs) {
    if (k.kind !== 'scalar') {
      const message = `expected a scalar key, but got ${describeNode(k)}`;
      failures.push(new Failure(k.offset, message));
    }
    const x = parseValue(v, failures);
    if (k.kind !== 'scalar' || x === FAILED) failed = true;
    else out.set(k.text, x);
  }
  return failed ? FAILED : out;
}
