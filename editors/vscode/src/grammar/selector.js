// Where in Markdown a grammar goes: the selector of each.

// A code block of Markdown, which has the colors its text has outside one.
const SAMPLE = 'meta.embedded.block.markdown';

/**
 * Anywhere in Markdown, or in one of `scopes`, but for `except`. And the same in a
 * sample, where what is around the sample doesn't count.
 *
 * @param {{scopes?: string[], except: string[]}} where
 * @returns {string}
 */
export const inMarkdownBut = ({ scopes = [], except }) =>
  ['', `${SAMPLE} `]
    .map((around) => {
      const any = (/** @type {string[]} */ names) =>
        `(${names.map((name) => around + name).join(' | ')})`;
      const inside = scopes.length > 0 ? any(scopes) : around;
      return `L:text.html.markdown ${inside} - ${any(except)}`;
    })
    .join(', ');
