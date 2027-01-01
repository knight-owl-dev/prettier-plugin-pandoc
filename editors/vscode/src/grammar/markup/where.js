// Where Pandoc's markup may be in Markdown: the selector the grammars share.

/** The scope of a `<pre>` or the like: what is in it is text. */
export const HTML_VERBATIM = 'meta.html.verbatim.pandoc';

// What holds no markup of Pandoc's, or has been colored already.
const NOT_MARKUP = [
  HTML_VERBATIM,
  'comment',
  'markup.fenced_code',
  'markup.inline.raw',
  'markup.math',
  'markup.raw',
  'meta.attributes.pandoc',
  'meta.div.fence.pandoc',
  'meta.embedded',
  'meta.tag',
].join(' | ');

/**
 * Anywhere in Markdown, or in what `scope` names, but for `except`.
 *
 * @param {{scope?: string, except?: string}} [where]
 * @returns {string}
 */
export const inMarkdown = ({ scope = '', except } = {}) =>
  `L:text.html.markdown ${scope} - (${except ? `${except} | ` : ''}${NOT_MARKUP})`;
