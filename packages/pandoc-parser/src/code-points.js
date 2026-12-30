// Where a code point ends: Pandoc's input is a stream of code points, and a
// surrogate without its other half is a code point of its own.
//
// The port's own, as JavaScript's strings are UTF-16, but for the order of
// texts, from text's `Data.Text`.

/**
 * The UTF-16 length of the code point at `pos`: 2 for a surrogate pair, else 1.
 *
 * @see none: Haskell's `Char` is a code point
 * @param {string} text
 * @param {number} pos
 * @returns {1 | 2}
 */
export function codePointLength(text, pos) {
  const high = text.charCodeAt(pos);
  if (high < 0xd800 || high > 0xdbff) return 1;
  const low = text.charCodeAt(pos + 1);
  return low >= 0xdc00 && low <= 0xdfff ? 2 : 1;
}

/**
 * The code point at `pos`, as a string.
 *
 * @see Text.Pandoc.Sources.unconsSources
 * @param {string} text
 * @param {number} pos
 * @returns {string}
 */
export const characterAt = (text, pos) =>
  codePointLength(text, pos) === 1 ? text[pos] : text.slice(pos, pos + 2);

/**
 * The code point of the character `c`.
 *
 * @see Data.Char.ord
 * @param {string} c One character.
 * @returns {number}
 */
export const codePoint = (c) => /** @type {number} */ (c.codePointAt(0));

/**
 * Haskell's order of `Text`: by code point, where JavaScript's compares
 * UTF-16 code units.
 *
 * @see Data.Text.compareText
 * @param {string} a
 * @param {string} b
 * @returns {number} Below 0 where `a` comes first, above where `b` does.
 */
export function byCodePoint(a, b) {
  const [x, y] = [[...a], [...b]];
  for (let k = 0; k < Math.min(x.length, y.length); k++) {
    const d = codePoint(x[k]) - codePoint(y[k]);
    if (d !== 0) return d;
  }
  return x.length - y.length;
}
