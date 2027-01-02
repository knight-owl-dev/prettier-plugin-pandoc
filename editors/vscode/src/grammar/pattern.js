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

/**
 * What is between two brackets on one line, other pairs of them included, three
 * deep. A backslash before one makes it text.
 *
 * @param {string} open
 * @param {string} close
 * @returns {string}
 */
export function between(open, close) {
  const [first, last] = [open, close].map((bracket) => `\\${bracket}`);
  const plain = String.raw`[^${first}${last}\\]|\\.`;
  return [1, 2, 3].reduce(
    (inner) => pattern`(?:${plain}|${first}${inner}${last})*+`,
    pattern`(?:${plain})*+`,
  );
}
