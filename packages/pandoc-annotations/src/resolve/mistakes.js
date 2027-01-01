// The mistakes that show only when declarations are put together, each at the
// declaration that writes it.

import { accepts } from '../types.js';
import { ancestorsOf } from './inheritance.js';
import { nameOf } from './names.js';
import { byAttribute, byName, isMadeOf } from './references.js';

/** @typedef {import('../read/declarations.js').Attribute} Attribute */
/** @typedef {import('../read/declarations.js').ClassDeclaration} ClassDeclaration */
/** @typedef {import('../read/declarations.js').Place} Place */
/** @typedef {import('../read/declarations.js').Warn} Warn */
/** @typedef {import('./references.js').Refer} Refer */
/** @typedef {import('./layers.js').Combined} Combined */
/** @typedef {import('./layers.js').Layer} Layer */
/** @typedef {import('./layers.js').ResolvedAttribute} ResolvedAttribute */
/** @typedef {import('../types.js').Type} Type */

/**
 * Warns of the mistakes in what a layer writes. What it takes from the layers
 * under it is theirs to answer for.
 *
 * @param {Layer} layer
 * @param {Combined} whole The layer and those under it, as one, with the classes
 *   only those above have.
 * @param {Warn} warn
 */
export function checkLayer({ written, types }, whole, warn) {
  const [named, attribute] = [byName(types), byAttribute(whole.inherits)];
  /** @type {Refer} */
  const refer = (alternative) => named(alternative) ?? attribute(alternative);

  for (const type of written.types.values()) {
    checkType(type, type.type, type.name, refer, warn);
  }
  for (const [key, own] of written.classes) {
    checkParent(own, key, whole.inherits, warn);
    const resolved = whole.classes.get(key)?.attributes;
    for (const a of own.attributes) {
      checkType(a, a.type, `${key}.${a.name}`, refer, warn);
      checkDefault(a, resolved?.get(a.name), warn);
    }
  }
  for (const [name, attributes] of written.elements) {
    for (const a of attributes) {
      checkType(a, a.type, undefined, refer, warn);
      checkDefault(a, whole.elements.get(name)?.get(a.name), warn);
    }
  }
}

/**
 * Warns of a parent that isn't declared, or is the class itself.
 *
 * @param {ClassDeclaration} own
 * @param {string} key
 * @param {Map<string, ClassDeclaration>} classes
 * @param {Warn} warn
 */
function checkParent(own, key, classes, warn) {
  const { name, parent } = own;
  if (parent === undefined) return;
  if (!classes.has(parent)) {
    warn(own, `class ${name} inherits from ${nameOf(parent)}, not declared`);
    return;
  }
  const last = ancestorsOf(key, classes).at(-1) ?? own;
  if (last.parent === key) warn(own, `class ${name} inherits from itself`);
}

/**
 * Warns of each type `type` names that isn't declared, and of one made of itself.
 *
 * @param {Place} at
 * @param {Type | undefined} type
 * @param {string | undefined} key What others refer to it by.
 * @param {Refer} refer
 * @param {Warn} warn
 */
function checkType(at, type = [], key, refer, warn) {
  for (const alternative of type) {
    const to = refer(alternative);
    if (to && !to.type) warn(at, `type ${nameOf(to.key)} is not declared`);
  }
  if (key !== undefined && isMadeOf(key, type, refer)) {
    warn(at, `type ${nameOf(key)} is made of itself`);
  }
}

/**
 * Warns of a default the type doesn't take, where the attribute writes either,
 * and of `fixed` with no default.
 *
 * @param {Attribute} own
 * @param {ResolvedAttribute | undefined} resolved
 * @param {Warn} warn
 */
function checkDefault(own, resolved, warn) {
  if (!resolved) return;
  const { name, type, default: value } = resolved;
  if (value === undefined) {
    if (own.fixed) warn(own, `attribute ${name} is fixed and has no default`);
    return;
  }
  const isOwn = own.type !== undefined || own.default !== undefined;
  if (isOwn && !accepts(type, value)) {
    warn(own, `attribute ${name}'s type doesn't take its default, ${value}`);
  }
}
