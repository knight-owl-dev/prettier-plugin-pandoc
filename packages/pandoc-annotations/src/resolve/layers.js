// The layers a project's declarations come in: what each declares, and the layers
// as one.

import { firstOfEach } from '../read/declarations.js';
import { addedTo, attributesOver, inherited } from './inheritance.js';
import { toldApart } from './names.js';
import { byAttribute, byName, TEXT, writtenOut } from './references.js';

/** @typedef {import('../read/annotations.js').Annotations} Annotations */
/** @typedef {import('../read/declarations.js').Attribute} Attribute */
/** @typedef {import('../read/declarations.js').ClassDeclaration} ClassDeclaration */
/** @typedef {import('../read/declarations.js').ElementDeclaration} ElementDeclaration */
/** @typedef {import('../read/declarations.js').TypeDeclaration} TypeDeclaration */
/** @typedef {import('../read/declarations.js').Warn} Warn */
/** @typedef {import('../types.js').Type} Type */

/** @typedef {Attribute & {type: Type}} ResolvedAttribute */

/** @typedef {Map<string, ResolvedAttribute>} Attributes */

/**
 * A class with all it takes: its attributes by name.
 *
 * @typedef {Omit<ClassDeclaration, 'attributes'> & {attributes: Attributes}} ResolvedClass
 */

/**
 * The classes by key, and each element's attributes.
 *
 * @typedef {object} Declared
 * @property {Map<string, ClassDeclaration>} classes
 * @property {Map<string, Attribute[]>} elements
 */

/** @typedef {Declared & {types: Map<string, TypeDeclaration>}} Written */

/**
 * One layer, over those below it.
 *
 * @typedef {object} Layer
 * @property {Written} written What its annotations say.
 * @property {Map<string, Type>} types What a type's name means in it.
 * @property {Declared} declared What it declares, each such name replaced by its
 *   type.
 */

/**
 * Layers as one.
 *
 * @typedef {object} Combined
 * @property {Map<string, ClassDeclaration>} inherits The classes with what they
 *   inherit, a type that is another attribute's still by its name.
 * @property {Map<string, ResolvedClass>} classes
 * @property {Map<string, Attributes>} elements
 */

/**
 * The layers of a project, the upper ones first.
 *
 * @param {Annotations[][]} layers
 * @param {Warn} warn
 * @returns {Layer[]}
 */
export function stacked(layers, warn) {
  const written = toldApart(layers.map((layer) => writtenIn(layer, warn)));
  /** @type {Layer[]} */
  const stack = [];
  for (const own of written.toReversed()) {
    stack.unshift(layerOver(stack[0], own));
  }
  return stack;
}

/**
 * What a layer's annotations say, one declaration of each name.
 *
 * @param {Annotations[]} layer
 * @param {Warn} warn
 * @returns {Written}
 */
function writtenIn(layer, warn) {
  const classes = layer.flatMap((a) => a.classes);
  const elements = layer.flatMap((a) => a.elements);
  const types = layer.flatMap((a) => a.types);
  return {
    classes: firstOfEach('class', classes, warn),
    elements: attributesByElement(elements, warn),
    types: firstOfEach('type', types, warn),
  };
}

/**
 * Each element's attributes, from every declaration that adds to it.
 *
 * @param {ElementDeclaration[]} elements
 * @param {Warn} warn
 * @returns {Map<string, Attribute[]>}
 */
function attributesByElement(elements, warn) {
  const names = new Set(elements.map((e) => e.name));
  /** @type {(name: string) => Attribute[]} */
  const attributesOf = (name) => {
    const own = elements.filter((e) => e.name === name);
    const all = own.flatMap((e) => e.attributes);
    return [...firstOfEach(`${name} attribute`, all, warn).values()];
  };
  return new Map([...names].map((name) => [name, attributesOf(name)]));
}

/**
 * A layer over the one below it: a type's name means its own, or else what it
 * means there.
 *
 * @param {Layer | undefined} below
 * @param {Written} written
 * @returns {Layer}
 */
function layerOver(below, written) {
  const types = new Map([
    ...(below ? mapped(below.types, (t) => meaningOf(t, below.types)) : []),
    ...mapped(written.types, (t) => t.type),
  ]);
  /** @type {(attributes: Attribute[]) => Attribute[]} */
  const typed = (attributes) =>
    attributes.map((a) => ({
      ...a,
      type: a.type && meaningOf(a.type, types),
    }));
  return {
    written,
    types,
    declared: {
      classes: withAttributes(written.classes, typed),
      elements: mapped(written.elements, typed),
    },
  };
}

/**
 * `type` with each name in it replaced by its type in `types`; one that has none
 * there is marked so, for the layers over this one to leave it.
 *
 * @param {Type} type
 * @param {Map<string, Type>} types
 * @returns {Type}
 */
const meaningOf = (type, types) =>
  writtenOut(type, byName(types)).map((a) =>
    a.kind === 'name' ? { ...a, isUndeclared: true } : a,
  );

/**
 * The layers as one, the upper over the lower: each class with what it inherits,
 * and every type written out.
 *
 * @param {Layer[]} layers
 * @param {Map<string, ClassDeclaration>} [others] The classes of every layer, for
 *   what those here refer to and only a layer above declares.
 * @returns {Combined}
 */
export function combined(layers, others = new Map()) {
  const classes = merged(
    layers.map((l) => l.declared.classes),
    addedTo,
  );
  const elements = merged(
    layers.map((l) => l.declared.elements),
    attributesOver,
  );
  const inherits = merged(
    [inherited(new Map([...others, ...classes])), others],
    withOthersOf,
  );
  const refer = byAttribute(inherits);
  /** @type {(attributes: Attribute[]) => Attributes} */
  const typed = (attributes) =>
    new Map(
      attributes.map((a) => [
        a.name,
        { ...a, type: writtenOut(a.type ?? TEXT, refer) },
      ]),
    );
  return {
    inherits,
    classes: withAttributes(inherits, typed),
    elements: mapped(elements, typed),
  };
}

/**
 * A class with the attributes only `other` has.
 *
 * @param {ClassDeclaration} own
 * @param {ClassDeclaration} other
 * @returns {ClassDeclaration}
 */
function withOthersOf(own, other) {
  const names = new Set(own.attributes.map((a) => a.name));
  const others = other.attributes.filter((a) => !names.has(a.name));
  return { ...own, attributes: [...own.attributes, ...others] };
}

/**
 * `classes` with `f` of each one's attributes.
 *
 * @template T
 * @param {Map<string, ClassDeclaration>} classes
 * @param {(attributes: Attribute[]) => T} f
 * @returns {Map<string, Omit<ClassDeclaration, 'attributes'> & {attributes: T}>}
 */
const withAttributes = (classes, f) =>
  mapped(classes, (c) => ({ ...c, attributes: f(c.attributes) }));

/**
 * Layers' maps as one, `join` putting an upper declaration over a lower one.
 *
 * @template T
 * @param {Map<string, T>[]} maps
 * @param {(upper: T, lower: T) => T} join
 * @returns {Map<string, T>}
 */
function merged(maps, join) {
  const out = new Map();
  for (const [name, lower] of maps.flatMap((map) => [...map])) {
    const upper = out.get(name);
    out.set(name, upper === undefined ? lower : join(upper, lower));
  }
  return out;
}

/**
 * `map` with `f` of each value.
 *
 * @template T, U
 * @param {Map<string, T>} map
 * @param {(value: T) => U} f
 * @returns {Map<string, U>}
 */
const mapped = (map, f) =>
  new Map([...map].map(([name, value]) => [name, f(value)]));
