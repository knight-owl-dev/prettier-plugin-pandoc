// A pattern of VS Code's grammar engine, Oniguruma, laid out over lines from named
// parts. It is text, as JavaScript can't read all of Oniguruma's syntax.

/**
 * A tag for a pattern over several lines: the line breaks and the indents are
 * dropped, and each `${part}` is matched as a group of its own.
 *
 * @param {TemplateStringsArray} text
 * @param {...string} parts
 * @returns {string}
 */
export const pattern = (text, ...parts) =>
  String.raw(text, ...parts.map((part) => `(?:${part})`)).replace(
    /\s*\n\s*/g,
    '',
  );
