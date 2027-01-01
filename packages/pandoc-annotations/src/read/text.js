// The text in an annotation, from the lines it runs over.

/** @typedef {import('./comments.js').Line} Line */

/**
 * A line's text and the lines after it, as one, a blank line between them kept;
 * undefined where they say nothing.
 *
 * @param {string | undefined} text
 * @param {Line[]} lines
 * @returns {string | undefined}
 */
export function joined(text = '', lines) {
  const gap = lines[0]?.text.trim() === '' ? '\n\n' : '\n';
  return `${text}${gap}${textOf(lines) ?? ''}`.trim() || undefined;
}

/**
 * The texts there are, as paragraphs; undefined where there is none.
 *
 * @param {...(string | undefined)} texts
 * @returns {string | undefined}
 */
export const paragraphs = (...texts) =>
  texts.filter(Boolean).join('\n\n') || undefined;

/**
 * The text of `lines` without the indent they share; undefined where they say
 * nothing.
 *
 * @param {Line[]} lines
 * @returns {string | undefined}
 */
export function textOf(lines) {
  const indented = lines.filter((l) => !l.isBesideMark && l.text.trim() !== '');
  const indent = Math.min(...indented.map((l) => l.text.search(/\S/)));
  const text = lines.map((l) =>
    l.isBesideMark ? l.text.trim() : l.text.slice(indent).trimEnd(),
  );
  return text.join('\n').trim() || undefined;
}
