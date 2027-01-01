// The types a type refers to, by a name or as another attribute's: found, and
// put in its place.

/** @typedef {import('../read/declarations.js').ClassDeclaration} ClassDeclaration */
/** @typedef {import('../types.js').Alternative} Alternative */
/** @typedef {import('../types.js').Type} Type */

/**
 * What an alternative refers to: a name for it, and its type where it is
 * declared; null for an alternative that refers to nothing.
 *
 * @typedef {(alternative: Alternative) => {key: string, type?: Type} | null} Refer
 */

/**
 * The type of an attribute that gives none.
 *
 * @type {Type}
 */
export const TEXT = [{ kind: 'text' }];

/**
 * What a name refers to among `types`.
 *
 * @param {Map<string, Type>} types
 * @returns {Refer}
 */
export const byName = (types) => (alternative) =>
  alternative.kind === 'name' && !alternative.isUndeclared
    ? { key: alternative.name, type: types.get(alternative.name) }
    : null;

/**
 * What `class.attribute` refers to among `classes`.
 *
 * @param {Map<string, ClassDeclaration>} classes
 * @returns {Refer}
 */
export const byAttribute = (classes) => (alternative) => {
  if (alternative.kind !== 'attribute') return null;
  const { class: name, attribute } = alternative;
  const attributes = classes.get(name)?.attributes ?? [];
  const found = attributes.find((a) => a.name === attribute);
  return { key: `${name}.${attribute}`, type: found && (found.type ?? TEXT) };
};

/**
 * `type` with what each alternative refers to in its place; one not declared, or
 * made of itself, stays. A type named again adds nothing. The text beside a name
 * is that of each alternative it stands for that has none.
 *
 * @param {Type} type
 * @param {Refer} refer
 * @param {string[]} [within] The names `type` is inside of.
 * @param {Set<string>} [done] Those already written out.
 * @returns {Type}
 */
export const writtenOut = (type, refer, within = [], done = new Set()) =>
  type.flatMap((alternative) => {
    const to = refer(alternative);
    if (!to?.type || within.includes(to.key)) return alternative;
    if (done.has(to.key)) return [];
    done.add(to.key);
    const whole = writtenOut(to.type, refer, [...within, to.key], done);
    const { text } = alternative;
    return whole.map((a) => ({ ...a, text: a.text ?? text }));
  });

/**
 * Whether `type` refers to `key`, itself or through another.
 *
 * @param {string} key
 * @param {Type} type
 * @param {Refer} refer
 * @param {Set<string>} [seen]
 * @returns {boolean}
 */
export const isMadeOf = (key, type, refer, seen = new Set()) =>
  type.some((alternative) => {
    const to = refer(alternative);
    if (!to?.type || seen.has(to.key)) return false;
    seen.add(to.key);
    return to.key === key || isMadeOf(key, to.type, refer, seen);
  });
