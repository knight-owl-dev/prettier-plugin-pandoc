// A project's classes from the layers that declare them: each with what it
// inherits and what the layers under it add, its types written out.

import { combined, stacked } from './layers.js';
import { checkLayer } from './mistakes.js';
import { named } from './names.js';

/** @typedef {import('../read/annotations.js').Annotations} Annotations */
/** @typedef {import('../read/annotations.js').Warning} Warning */
/** @typedef {import('../read/declarations.js').Place} Place */
/** @typedef {import('../read/declarations.js').Warn} Warn */
/** @typedef {import('./layers.js').Attributes} Attributes */
/** @typedef {import('./layers.js').ResolvedClass} ResolvedClass */

/**
 * The classes by name, each element's attributes whatever its class, and every
 * mistake: each text's own, and those that show only when they are put together.
 *
 * @typedef {object} Resolved
 * @property {Map<string, ResolvedClass>} classes
 * @property {Map<string, Attributes>} elements
 * @property {Warning[]} warnings
 */

/**
 * The classes `layers` declare, the upper layers first: a project's own
 * annotations, each library's, Pandoc's.
 *
 * @param {Annotations[][]} layers
 * @returns {Resolved}
 */
export function resolveAnnotations(layers) {
  const { warnings, warn } = collector(
    layers.flat().flatMap((a) => a.warnings),
  );
  const stack = stacked(layers, warn);
  const whole = combined(stack);
  stack.forEach((layer, i) => {
    checkLayer(layer, combined(stack.slice(i), whole.inherits), warn);
  });
  return { ...named(whole), warnings };
}

/**
 * `warnings`, and a function that adds to them, each once: an attribute of several
 * elements is checked for each.
 *
 * @param {Warning[]} warnings
 * @returns {{warnings: Warning[], warn: Warn}}
 */
function collector(warnings) {
  /** @type {Map<Place, Set<string>>} */
  const told = new Map();
  return {
    warnings,
    warn(at, message) {
      const messages = told.get(at) ?? new Set();
      if (messages.has(message)) return;
      told.set(at, messages.add(message));
      const { source, start, end } = at;
      warnings.push({ source, start, end, message });
    },
  };
}
