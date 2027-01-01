// A comment's tags: each with what follows it on its line, and the lines under
// it, up to the next tag.

/** @typedef {import('./comments.js').Line} Line */

/**
 * A tag: its name, where its `@` is and where its name ends; the rest of its
 * line; and the lines under it.
 *
 * @typedef {{name: string, start: number, end: number, head: Line, more: Line[]}} Tag
 */

/** The tags there are. */
export const TAGS = ['class', 'element', 'attr', 'type', 'deprecated', 'see'];

// The tags that make a comment an annotation: an author's own comment may well
// say `@see`.
const DECLARING = ['class', 'element', 'attr', 'type'];

// A slip from one of those, but what an author may well write to themselves.
const NOTES = ['typo', 'attn'];

// Letters alone: a line of text may start with a citation, `@smith2004`.
const TAG = /^\s*@([A-Za-z]+)(?![\p{L}\p{M}\p{N}_-])/u;

// What a citation has next and a tag doesn't: a mark inside it, `@smith:2004`, or
// one after it, `@smith, p. 3`.
const CITATION = /^(?:[:.#$%&+?<>~/][\p{L}\p{N}_]|[,;\]])/u;

/**
 * A comment as an annotation: the lines above its first tag, and its tags; null
 * where it is none.
 *
 * @param {Line[]} comment
 * @returns {{description: Line[], tags: Tag[]} | null}
 */
export function annotationIn(comment) {
  /** @type {Line[]} */
  const description = [];
  /** @type {Tag[]} */
  const tags = [];
  for (const line of comment) {
    const tag = tagAt(line);
    if (tag) tags.push(tag);
    else (tags.at(-1)?.more ?? description).push(line);
  }
  const declares = tags.some(
    ({ name }) =>
      !NOTES.includes(name.toLowerCase()) &&
      nearest(name, DECLARING) !== undefined,
  );
  return declares ? { description, tags } : null;
}

/**
 * The tag a line starts with; null where it starts with none.
 *
 * @param {Line} line
 * @returns {Tag | null}
 */
function tagAt({ text, at }) {
  const match = text.match(TAG);
  if (!match) return null;
  const [{ length: to }, name] = match;
  const rest = text.slice(to);
  if (!TAGS.includes(name) && CITATION.test(rest)) return null;
  // `@atr: a` is a slip; `@smith: it is` isn't.
  if (/^[:.]/.test(rest) && nearest(name, TAGS) === undefined) return null;
  return {
    name,
    start: at + text.indexOf('@'),
    end: at + to,
    head: { text: rest, at: at + to },
    more: [],
  };
}

/**
 * The one of `names` that `name` is, or is one typing slip away from.
 *
 * @param {string} name
 * @param {readonly string[]} names
 * @returns {string | undefined}
 */
export const nearest = (name, names) =>
  names.find((n) => n === name) ??
  names.find((n) => isSlip(name.toLowerCase(), n));

/**
 * Whether `a` is `b` but for one character more, less or other, or two swapped.
 *
 * @param {string} a
 * @param {string} b
 * @returns {boolean}
 */
function isSlip(a, b) {
  let [from, aEnd, bEnd] = [0, a.length, b.length];
  while (from < aEnd && from < bEnd && a[from] === b[from]) from++;
  while (aEnd > from && bEnd > from && a[aEnd - 1] === b[bEnd - 1]) {
    aEnd--;
    bEnd--;
  }
  const [x, y] = [a.slice(from, aEnd), b.slice(from, bEnd)];
  const isSwap = y.length === 2 && x === y[1] + y[0];
  return isSwap || (x.length <= 1 && y.length <= 1);
}
