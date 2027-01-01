// Which class a name means, where several layers declare one of that name. A class
// that says what it is hides the lower ones from the layers above; a lower layer
// still means its own.

/** @typedef {import('../read/declarations.js').Attribute} Attribute */
/** @typedef {import('../read/declarations.js').ClassDeclaration} ClassDeclaration */
/** @typedef {import('../types.js').Type} Type */
/** @typedef {import('./inheritance.js').LayeredClass} LayeredClass */
/** @typedef {import('./layers.js').Attributes} Attributes */
/** @typedef {import('./layers.js').Combined} Combined */
/** @typedef {import('./layers.js').Written} Written */

/**
 * `layers` with each class by its key, and that key wherever a class is named: its
 * name, or for a hidden one, its name and its layer's number.
 *
 * @param {Written[]} layers
 * @returns {Written[]}
 */
export function toldApart(layers) {
  const { keys, lower } = keysIn(layers.map((l) => l.classes));
  return layers.map((layer, i) => {
    // Its own layer's, or one further down, or else the nearest above.
    const order = [...keys.slice(i), ...keys.slice(0, i).reverse()];
    /** @type {(name: string) => string} */
    const keyOf = (name) => order.find((k) => k.has(name))?.get(name) ?? name;
    return keyed(layer, keyOf, lower);
  });
}

/**
 * A layer with keys for its classes' names.
 *
 * @param {Written} layer
 * @param {(name: string) => string} keyOf
 * @param {Map<string, string>} lower The key of the class each one hides.
 * @returns {Written}
 */
function keyed({ classes, elements, types }, keyOf, lower) {
  /** @type {(a: Attribute) => Attribute} */
  const attribute = (a) => ({ ...a, type: a.type && renamed(a.type, keyOf) });
  // One that several elements have stays one, for its mistakes to be told once.
  const shared = new Map(
    [...elements.values()].flat().map((a) => [a, attribute(a)]),
  );
  /** @type {(own: ClassDeclaration) => [string, LayeredClass]} */
  const entry = (own) => {
    const key = keyOf(own.name);
    const parent = own.parent === undefined ? undefined : keyOf(own.parent);
    const attributes = own.attributes.map(attribute);
    return [key, { ...own, parent, attributes, lower: lower.get(key) }];
  };
  return {
    classes: new Map([...classes.values()].map(entry)),
    elements: new Map(
      [...elements].map(([name, all]) => [
        name,
        all.map((a) => shared.get(a) ?? a),
      ]),
    ),
    types: new Map(
      [...types].map(([name, t]) => [
        name,
        { ...t, type: renamed(t.type, keyOf) },
      ]),
    ),
  };
}

/**
 * `type` with `f` of each class it names.
 *
 * @param {Type} type
 * @param {(name: string) => string} f
 * @returns {Type}
 */
const renamed = (type, f) =>
  type.map((t) => (t.kind === 'attribute' ? { ...t, class: f(t.class) } : t));

/**
 * The key each layer's classes have, by name, and for each key that of the class
 * it hides.
 *
 * @param {Map<string, ClassDeclaration>[]} layers
 * @returns {{keys: Map<string, string>[], lower: Map<string, string>}}
 */
function keysIn(layers) {
  /** @type {Map<string, string>} */
  const lower = new Map();
  /** @type {Map<string, {key: string, own: ClassDeclaration}>} */
  const last = new Map();
  const keys = layers.map((classes, i) => {
    /** @type {(own: ClassDeclaration) => [string, string]} */
    const entry = (own) => {
      const above = last.get(own.name);
      const hides = above && isItsOwn(above.own);
      const key = hides ? `${own.name} ${i}` : (above?.key ?? own.name);
      if (hides) lower.set(above.key, key);
      last.set(own.name, { key, own });
      return [own.name, key];
    };
    return new Map([...classes.values()].map(entry));
  });
  return { keys, lower };
}

/**
 * Whether a class says what it is, by its text, elements or parent, and so isn't
 * the one of its name in a lower layer: the two may share it by chance. Any other
 * adds to that one.
 *
 * @param {ClassDeclaration} own
 * @returns {boolean}
 */
const isItsOwn = ({ text, elements, parent }) =>
  [text, elements, parent].some((part) => part !== undefined);

/**
 * The name in a key, of a class or of a class's attribute. A name has no space.
 *
 * @param {string} key
 * @returns {string}
 */
export const nameOf = (key) => key.replace(/ \d+/, '');

/**
 * What the layers declare, with names for keys and without the hidden classes.
 *
 * @param {Pick<Combined, 'classes' | 'elements'>} whole
 * @returns {Pick<Combined, 'classes' | 'elements'>}
 */
export function named({ classes, elements }) {
  // A type left unresolved still names a class.
  /** @type {(attributes: Attributes) => Attributes} */
  const attributes = (all) =>
    new Map(
      [...all].map(([name, a]) => [
        name,
        { ...a, type: renamed(a.type, nameOf) },
      ]),
    );
  const seen = [...classes].filter(([key]) => key === nameOf(key));
  return {
    classes: new Map(
      seen.map(([name, own]) => [
        name,
        {
          ...own,
          parent: own.parent && nameOf(own.parent),
          attributes: attributes(own.attributes),
        },
      ]),
    ),
    elements: new Map(
      [...elements].map(([name, all]) => [name, attributes(all)]),
    ),
  };
}
