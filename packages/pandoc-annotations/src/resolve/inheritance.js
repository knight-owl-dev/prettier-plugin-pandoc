// What a declaration takes from another: a class from its parent, and a class or
// an attribute from the one of its name in a lower layer.

/** @typedef {import('../read/declarations.js').Attribute} Attribute */
/** @typedef {import('../read/declarations.js').ClassDeclaration} ClassDeclaration */

/**
 * A class over `lower`, the key of the one it hides in the layers under it, which
 * gives it attributes and nothing else.
 *
 * @typedef {ClassDeclaration & {lower?: string}} LayeredClass
 */

/**
 * Each class with what it inherits, by its key. A parent's deprecation is its own.
 *
 * @param {Map<string, LayeredClass>} classes
 * @returns {Map<string, ClassDeclaration>}
 */
export const inherited = (classes) =>
  new Map(
    [...classes].map(([key, layered]) => {
      const { lower: _, ...own } = layered;
      const { parent, deprecated } = own;
      const whole = ancestorsOf(key, classes).reduce(classOver, own);
      const attributes = sourcesOf(layered, classes, new Set([key])).reduce(
        (all, from) => attributesOver(all, from.attributes),
        own.attributes,
      );
      return [key, { ...whole, parent, deprecated, attributes }];
    }),
  );

/**
 * A class's parent, its parent's, and so on, as far as they are declared, short
 * of one that is there already.
 *
 * @param {string} key
 * @param {Map<string, ClassDeclaration>} classes
 * @returns {ClassDeclaration[]}
 */
export function ancestorsOf(key, classes) {
  const line = new Set([key]);
  const out = [];
  let parent = classes.get(key)?.parent;
  while (parent !== undefined && !line.has(parent)) {
    const next = classes.get(parent);
    if (!next) break;
    line.add(parent);
    out.push(next);
    ({ parent } = next);
  }
  return out;
}

/**
 * The classes `own` takes attributes from, the first to win first: its parent and
 * all that one takes from, then the same for its `lower`.
 *
 * @param {LayeredClass} own
 * @param {Map<string, LayeredClass>} classes
 * @param {Set<string>} seen The keys there already.
 * @returns {LayeredClass[]}
 */
const sourcesOf = ({ parent, lower }, classes, seen) =>
  [parent, lower].flatMap((key) => {
    if (key === undefined || seen.has(key)) return [];
    seen.add(key);
    const from = classes.get(key);
    return from ? [from, ...sourcesOf(from, classes, seen)] : [];
  });

/**
 * A class that adds to `lower`, the one of its name in a lower layer: as with a
 * parent, but its links join those there.
 *
 * @param {LayeredClass} own
 * @param {LayeredClass} lower
 * @returns {LayeredClass}
 */
export const addedTo = (own, lower) => ({
  ...classOver(own, lower),
  see: [...new Set([...own.see, ...lower.see])],
});

/**
 * A class with what it doesn't write filled in from `base`.
 *
 * @param {ClassDeclaration} own
 * @param {ClassDeclaration} base
 * @returns {ClassDeclaration}
 */
const classOver = (own, base) => ({
  ...own,
  parent: own.parent ?? base.parent,
  elements: own.elements ?? base.elements,
  empty: own.empty || base.empty,
  restricted: own.restricted || base.restricted,
  text: own.text ?? base.text,
  deprecated: own.deprecated ?? base.deprecated,
  see: own.see.length > 0 ? own.see : base.see,
  attributes: attributesOver(own.attributes, base.attributes),
});

/**
 * Attributes, each with what it doesn't write filled in from the one of its name
 * in `base`, then the others there.
 *
 * @param {Attribute[]} own
 * @param {Attribute[]} base
 * @returns {Attribute[]}
 */
export function attributesOver(own, base) {
  const under = new Map(base.map((a) => [a.name, a]));
  const names = new Set(own.map((a) => a.name));
  return [
    ...own.map((a) => attributeOver(a, under.get(a.name))),
    ...base.filter((a) => !names.has(a.name)),
  ];
}

/**
 * An attribute with what it doesn't write filled in from `base`. A default of its
 * own lifts `required`: there is a value where a use gives none.
 *
 * @param {Attribute} own
 * @param {Attribute} [base]
 * @returns {Attribute}
 */
const attributeOver = (own, base) =>
  base
    ? {
        ...own,
        required: own.required || (base.required && own.default === undefined),
        fixed: own.fixed || base.fixed,
        deprecated: own.deprecated || base.deprecated,
        type: own.type ?? base.type,
        default: own.default ?? base.default,
        text: own.text ?? base.text,
      }
    : own;
