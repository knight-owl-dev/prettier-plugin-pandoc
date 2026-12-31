// A regular expression laid out over lines, from named parts.

/**
 * A tag for a regular expression over several lines: the line breaks and the
 * indents are dropped, and each `${part}` is matched as a group of its own.
 *
 * @param {string} flags
 * @returns {(text: TemplateStringsArray, ...parts: RegExp[]) => RegExp}
 */
export const pattern =
  (flags) =>
  (text, ...parts) =>
    new RegExp(
      String.raw(text, ...parts.map((part) => `(?:${part.source})`)).replace(
        /\s*\n\s*/g,
        '',
      ),
      flags,
    );
