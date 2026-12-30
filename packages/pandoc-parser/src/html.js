// HTML tags in markdown, found as Pandoc's readers find them: TagSoup run
// on the rest of the input, its first tag checked, and the text up to that
// tag's end read.
//
// Ported from Pandoc's `Text.Pandoc.Readers.HTML` (`htmlTag`,
// `htmlInBalanced` and the tag predicates), its `HTML.Parsing` (`closes`)
// and `HTML.TagCategories`, and `renderTags'` of `Text.Pandoc.Shared`.

import { codePointLength } from './code-points.js';
import { FAIL } from './core.js';
import { isAlpha, isAlphaNum } from './data-char.js';
import {
  canonicalizeTag,
  parseOptions,
  parseTagsOptions,
} from './tagsoup/parser.js';
import { renderOptions, renderTagsOptions } from './tagsoup/render.js';

/** @typedef {import('./core.js').Context} Context */
/** @typedef {import('./tagsoup/parser.js').OpenTag} OpenTag */
/** @typedef {import('./tagsoup/parser.js').Tag} Tag */

// cspell:disable

/**
 * Elements that may be blocks or inlines.
 *
 * @see Text.Pandoc.Readers.HTML.TagCategories.eitherBlockOrInline
 * @type {Set<string>}
 */
const EITHER_BLOCK_OR_INLINE = new Set([
  'audio',
  'applet',
  'button',
  'iframe',
  'embed',
  'del',
  'ins',
  'progress',
  'map',
  'area',
  'noscript',
  'script',
  'object',
  'svg',
  'video',
  'source',
  'track',
]);

/**
 * HTML's block elements, and `<?xml` and `<!DOCTYPE`.
 *
 * @see Text.Pandoc.Readers.HTML.TagCategories.blockHtmlTags
 * @type {string[]}
 */
const BLOCK_HTML_TAGS = [
  '?xml',
  '!DOCTYPE',
  'address',
  'article',
  'aside',
  'blockquote',
  'body',
  'canvas',
  'caption',
  'center',
  'col',
  'colgroup',
  'dd',
  'details',
  'dir',
  'div',
  'dl',
  'dt',
  'fieldset',
  'figcaption',
  'figure',
  'footer',
  'form',
  'h1',
  'h2',
  'h3',
  'h4',
  'h5',
  'h6',
  'head',
  'header',
  'hgroup',
  'hr',
  'html',
  'isindex',
  'main',
  'menu',
  'meta',
  'noframes',
  'nav',
  'ol',
  'output',
  'p',
  'pre',
  'section',
  'summary',
  'table',
  'tbody',
  'textarea',
  'thead',
  'tfoot',
  'ul',
  'dd',
  'dt',
  'frameset',
  'li',
  'tbody',
  'td',
  'tfoot',
  'th',
  'thead',
  'tr',
  'script',
  'style',
];

/**
 * DocBook's block elements: raw DocBook may be in markdown.
 *
 * @see Text.Pandoc.Readers.HTML.TagCategories.blockDocBookTags
 * @type {string[]}
 */
const DOC_BOOK_BLOCK_TAGS = [
  'calloutlist',
  'bibliolist',
  'glosslist',
  'itemizedlist',
  'orderedlist',
  'segmentedlist',
  'simplelist',
  'variablelist',
  'caution',
  'important',
  'note',
  'tip',
  'warning',
  'address',
  'literallayout',
  'programlisting',
  'programlistingco',
  'screen',
  'screenco',
  'screenshot',
  'synopsis',
  'example',
  'informalexample',
  'figure',
  'informalfigure',
  'table',
  'informaltable',
  'para',
  'simpara',
  'formalpara',
  'equation',
  'informalequation',
  'figure',
  'screenshot',
  'mediaobject',
  'qandaset',
  'procedure',
  'task',
  'cmdsynopsis',
  'funcsynopsis',
  'classsynopsis',
  'blockquote',
  'epigraph',
  'msgset',
  'sidebar',
  'title',
];

/**
 * EPUB's block elements.
 *
 * @see Text.Pandoc.Readers.HTML.TagCategories.epubTags
 * @type {string[]}
 */
const EPUB_TAGS = ['case', 'switch', 'default'];

// cspell:enable

/**
 * Every block element.
 *
 * @see Text.Pandoc.Readers.HTML.TagCategories.blockTags
 * @type {Set<string>}
 */
const BLOCK_TAGS = new Set([
  ...BLOCK_HTML_TAGS,
  ...DOC_BOOK_BLOCK_TAGS,
  ...EPUB_TAGS,
]);

// cspell:disable
const CELLS = ['th', 'td'];
const HEADINGS = ['h1', 'h2', 'h3', 'h4', 'h5', 'h6'];
// What closes a paragraph.
const CLOSE_P = new Set([
  ...['address', 'article', 'aside', 'blockquote', 'dir', 'div', 'dl'],
  ...['fieldset', 'footer', 'form', ...HEADINGS, 'header', 'hr', 'main'],
  ...['menu', 'nav', 'ol', 'p', 'pre', 'section', 'table', 'ul'],
]);
/**
 * The elements each opening tag closes, by name.
 *
 * @see Text.Pandoc.Readers.HTML.Parsing.closes
 * @type {Map<string, string[]>}
 */
const CLOSED_BY = new Map([
  ['body', ['head']],
  ['a', ['a']],
  ['li', ['li']],
  ['th', CELLS],
  ['td', CELLS],
  ['tr', [...CELLS, 'tr', 'colgroup']],
  ['dd', ['dt', 'dd']],
  ['dt', ['dt', 'dd']],
  ['rt', ['rb', 'rt', 'rtc']],
  ['col', ['col']],
  ['colgroup', ['col']],
  ['optgroup', ['optgroup', 'option']],
  ['form', ['form']],
  ['label', ['label']],
  ['map', ['map']],
  ['object', ['object']],
  ['thead', ['colgroup']],
  ['tfoot', ['thead', 'colgroup']],
  ['tbody', ['tbody', 'tfoot', 'thead', 'colgroup']],
]);
// What any opening tag closes.
const CLOSED_BY_ANY = new Set([
  ...['meta', 'option', 'style', 'script', 'textarea', 'title'],
]);
// What closes `CLOSED_BY_HEADINGS`.
const CLOSE_HEADINGS = new Set([
  ...[...HEADINGS, 'dl', 'ol', 'ul', 'table', 'div', 'main', 'p'],
]);
const CLOSED_BY_HEADINGS = new Set([...HEADINGS, 'p']);
// cspell:enable

/**
 * Whether an opening tag `t1` closes an open element `t2`, by HTML's rules
 * for tags left out.
 *
 * @see Text.Pandoc.Readers.HTML.Parsing.closes
 * @param {string} t1
 * @param {string} t2
 * @returns {boolean}
 */
function closes(t1, t2) {
  if (t2 === 'body' || t2 === 'html') return false;
  if (CLOSED_BY.get(t1)?.includes(t2) || CLOSED_BY_ANY.has(t2)) return true;
  if (t2 === 'p' && CLOSE_P.has(t1)) return true;
  if (t2 === 'select' && t1 !== 'option') return true;
  if (CLOSE_HEADINGS.has(t1) && CLOSED_BY_HEADINGS.has(t2)) return true;
  return (
    BLOCK_TAGS.has(t1) && !BLOCK_TAGS.has(t2) && !EITHER_BLOCK_OR_INLINE.has(t2)
  );
}

/**
 * The value of the attribute `name` of `tag`; empty where it has none.
 *
 * @see Text.HTML.TagSoup.Type.fromAttrib
 * @param {string} name
 * @param {OpenTag} tag
 * @returns {string}
 */
const fromAttrib = (name, tag) =>
  tag.attrs.find(([k]) => k === name)?.[1] ?? '';

/**
 * Whether `tag` may stand in a paragraph: a comment, `<script>` of TeX
 * math, `<style>`, or any but a block tag; a processing instruction too.
 *
 * @see Text.Pandoc.Readers.HTML.isInlineTag
 * @param {Tag} tag
 * @returns {boolean}
 */
export function isInlineTag(tag) {
  if (tag.t === 'TagComment') return true;
  if (tag.t !== 'TagOpen' && tag.t !== 'TagClose') return false;
  const { name } = tag;
  if (name === 'script') {
    return (
      tag.t === 'TagClose' || fromAttrib('type', tag).startsWith('math/tex')
    );
  }
  if (name === 'style') return true;
  return !BLOCK_TAGS.has(name) || name.startsWith('?');
}

/**
 * Whether `tag` may open or close a block: a comment, a processing
 * instruction or declaration, or a block tag or one either block or
 * inline.
 *
 * @see Text.Pandoc.Readers.HTML.isBlockTag
 * @param {Tag} tag
 * @returns {boolean}
 */
export function isBlockTag(tag) {
  if (tag.t === 'TagComment') return true;
  if (tag.t !== 'TagOpen' && tag.t !== 'TagClose') return false;
  const { name } = tag;
  if (name.startsWith('?') || name.startsWith('!')) return true;
  return BLOCK_TAGS.has(name) || EITHER_BLOCK_OR_INLINE.has(name);
}

/**
 * Whether `tag` is text.
 *
 * @see Text.Pandoc.Readers.HTML.isTextTag
 * @param {Tag} tag
 * @returns {boolean}
 */
export const isTextTag = (tag) => tag.t === 'TagText';

/**
 * Whether `tag` is a comment.
 *
 * @see Text.Pandoc.Readers.HTML.isCommentTag
 * @param {Tag} tag
 * @returns {boolean}
 */
export const isCommentTag = (tag) => tag.t === 'TagComment';

// Pandoc's options, positions on; text not merged, which changes no tag
// `htmlTag` reads: merging joins texts, and the positions between them,
// where a first text fails anyway. Merged, a text runs to the next tag,
// where Haskell's laziness reads none of it.
const OPTIONS = { ...parseOptions, tagPosition: true, tagTextMerge: false };

/**
 * Whether a name may have `c` past its first letter: no `.`, which would make
 * `<www.example.org/x>` a tag.
 *
 * @see Text.Pandoc.Readers.HTML.htmlTag
 * @param {string} c
 * @returns {boolean}
 */
const isNameChar = (c) => isAlphaNum(c) || c === ':' || c === '-' || c === '_';

/**
 * Whether `s` is a name: a letter, then letters, digits, `:`, `-` and `_`.
 *
 * @see Text.Pandoc.Readers.HTML.htmlTag
 * @param {string} s
 * @returns {boolean}
 */
const isName = (s) => {
  const [first, ...rest] = s;
  return first !== undefined && isAlpha(first) && rest.every(isNameChar);
};

/**
 * Whether `s` names a processing instruction.
 *
 * @see Text.Pandoc.Readers.HTML.htmlTag
 * @param {string} s
 * @returns {boolean}
 */
const isPI = (s) => s.startsWith('?');

/**
 * The tag at the position where `f` holds of it, and its text, read: the
 * first tag TagSoup finds in the rest of the input, its names lower case.
 * A tag or comment only, its name a name or a processing instruction's, and
 * not a URL's (`<https://example.org>`). A space added after the input puts
 * a position after a tag that ends it, which Pandoc works out.
 *
 * @see Text.Pandoc.Readers.HTML.htmlTag
 * @param {Context} ctx
 * @param {(tag: Tag) => boolean} f
 * @returns {{tag: Tag, raw: string} | typeof FAIL}
 */
export function htmlTag(ctx, f) {
  const { text, pos: start } = ctx;
  if (text[start] !== '<') return FAIL;
  // Each tag read ends at a `>`: with none after, none is, and TagSoup
  // need not lex a tag left open to the end, as it would at each `<`.
  let close = text.indexOf('>', start + 1);
  if (close === -1) return FAIL;
  const tags = parseTagsOptions(OPTIONS, text, start, ' ');
  if (tags.next().value?.t !== 'TagPosition') return FAIL;
  const found = tags.next().value;
  // No text, warning or position passes `htmlTag`'s cases: none is read
  // past, which would lex all the text that merges into it.
  if (
    found?.t !== 'TagOpen' &&
    found?.t !== 'TagClose' &&
    found?.t !== 'TagComment'
  ) {
    return FAIL;
  }
  const tag = canonicalizeTag(found);
  const after = tags.next().value;
  if (after?.t !== 'TagPosition' || !f(tag)) return FAIL;
  if (tag.t === 'TagComment') {
    // As many characters as the comment's text has, whatever they are.
    if (!text.startsWith('<!--', start)) return FAIL;
    let end = start + 4;
    for (let n = [...tag.text].length; n > 0 && end < text.length; n--) {
      end += codePointLength(text, end);
    }
    if (!text.startsWith('-->', end)) return FAIL;
    ctx.pos = end + 3;
    return { tag, raw: `<!--${tag.text}-->` };
  }
  const { name } = tag;
  if (tag.t === 'TagOpen' && !isPI(name)) {
    if (!tag.attrs.every(([k]) => isName(k))) return FAIL;
  }
  if (!(isName(name) || isPI(name)) || name.endsWith(':')) return FAIL;
  // To the first `>` at or past where TagSoup's tag ends.
  while (close !== -1 && close + 1 < after.offset) {
    close = text.indexOf('>', close + 1);
  }
  if (close === -1) return FAIL;
  ctx.pos = close + 1;
  return { tag, raw: text.slice(start, ctx.pos) };
}

/**
 * Elements with no closing tag.
 *
 * @see Text.Pandoc.Readers.HTML.TagCategories.voidTags
 * @type {Set<string>}
 */
export const VOID_TAGS = new Set([
  'area',
  'base',
  'br',
  'col',
  'embed',
  'hr',
  'img',
  'input',
  'link',
  'meta',
  'param',
  'source',
  'track',
  'wbr',
]);

// Tags written `<br />` where nothing is in them.
const MINIMIZE_TAGS = new Set([
  'hr',
  'br',
  'img',
  'meta',
  'link',
  'col',
  'use',
  'path',
  'rect',
]);

// Tags whose text is written as it is.
const RAW_TAGS = new Set(['script', 'style']);

/**
 * Tags as HTML, as Pandoc writes them: void tags closed at once minimized,
 * `<script>` and `<style>` raw.
 *
 * @see [Text.Pandoc.Shared.renderTags']
 * @param {Tag[]} tags
 * @returns {string}
 */
export const renderTags = (tags) =>
  renderTagsOptions(
    {
      ...renderOptions,
      minimize: (name) => MINIMIZE_TAGS.has(lowerCase(name)),
      rawTag: (name) => RAW_TAGS.has(lowerCase(name)),
    },
    tags,
  );

/**
 * A tag's name lowercased: as `T.toLower` does it where the name is ASCII, as
 * every name compared is.
 *
 * @see Data.Text.toLower
 * @param {string} s
 * @returns {string}
 */
const lowerCase = (s) => s.toLowerCase();

const BALANCED_OPTIONS = {
  ...parseOptions,
  tagWarning: true,
  tagPosition: true,
};

/**
 * The tags of an element, its opening tag `open` first, to its closing
 * tag, nested elements of its name between: none where it is not closed.
 *
 * @see [Text.Pandoc.Readers.HTML.htmlInBalanced']
 * @param {OpenTag} open
 * @param {Iterator<Tag>} tags
 * @returns {Tag[]}
 */
function balancedTags(open, tags) {
  /** @type {Tag[]} */
  const out = [open];
  let depth = 1;
  for (let next = tags.next(); !next.done; next = tags.next()) {
    const t = canonicalizeTag(next.value);
    out.push(t);
    if (t.t === 'TagOpen' && t.name === open.name) depth++;
    else if (t.t === 'TagClose' && t.name === open.name && --depth === 0) {
      return out;
    }
  }
  return [];
}

/**
 * The tags of an element, its opening tag `open` first, to its explicit
 * closing tag, HTML's rules closing the elements in it: `[]` where a tag
 * closes the element itself, and the offsets of the elements left open
 * where the text ends first.
 *
 * @see Text.Pandoc.Readers.HTML.htmlElementTags
 * @param {OpenTag} open
 * @param {Iterator<Tag>} tags
 * @returns {Tag[] | Set<number>}
 */
function htmlElementTags(open, tags) {
  /** @type {Tag[]} */
  const out = [open];
  // The element itself, whose offset nothing reads, then those open in it.
  const stack = [{ name: open.name, offset: 0 }];
  let offset = 0;
  for (let next = tags.next(); !next.done; next = tags.next()) {
    const t = canonicalizeTag(next.value);
    out.push(t);
    if (t.t === 'TagPosition') offset = t.offset;
    else if (t.t === 'TagOpen') {
      while (closes(t.name, stack[stack.length - 1].name)) {
        stack.pop();
        if (stack.length === 0) return [];
      }
      if (!VOID_TAGS.has(t.name)) stack.push({ name: t.name, offset });
    } else if (t.t === 'TagClose') {
      const k = stack.findLastIndex(({ name }) => name === t.name);
      if (k === 0) return out;
      if (k > 0) stack.length = k;
    }
  }
  return new Set(stack.slice(1).map((e) => e.offset));
}

/**
 * Elements a text never closes, by offset: each is one tag, and need not be
 * lexed to the end again.
 *
 * @see Text.Pandoc.Parsing.State.UnclosedHtml
 * @typedef {{text: string, offsets: Set<number>}} UnclosedHtml
 */

/**
 * An element whose opening tag `f` holds of, to its balanced closing tag.
 *
 * @see Text.Pandoc.Readers.HTML.htmlInBalanced
 * @param {Context} ctx
 * @param {(tag: Tag) => boolean} f
 * @returns {string | typeof FAIL}
 */
export function htmlInBalanced(ctx, f) {
  const read = htmlInBalancedWith(ctx, null, balancedTags, f);
  return typeof read === 'string' ? read : FAIL;
}

/**
 * An element whose opening tag `f` holds of, to its explicit closing tag:
 * `FAIL` where another tag closes it, and what is unclosed where nothing
 * does, or `known` holds it.
 *
 * @see Text.Pandoc.Readers.HTML.htmlElementInBalanced
 * @param {Context} ctx
 * @param {UnclosedHtml | null} known
 * @param {(tag: Tag) => boolean} f
 * @returns {string | UnclosedHtml | typeof FAIL}
 */
export const htmlElementInBalanced = (ctx, known, f) =>
  htmlInBalancedWith(ctx, known, htmlElementTags, f);

/**
 * An element whose opening tag `f` holds of, to the closing tag `matchTags`
 * finds, read as written: as many lines as TagSoup counts to the closing
 * tag, as many characters on as its columns differ, then to the next `>`.
 *
 * Pandoc's check that TagSoup warns of nothing at the opening tag tests the
 * opening tag itself, which is no warning: it holds of any.
 *
 * @see Text.Pandoc.Readers.HTML.htmlInBalancedWith
 * @see Text.Pandoc.Readers.HTML.isKnownUnclosed
 * @param {Context} ctx
 * @param {UnclosedHtml | null} known
 * @param {(open: OpenTag, tags: Iterator<Tag>) => Tag[] | Set<number>} matchTags
 * @param {(tag: Tag) => boolean} f
 * @returns {string | UnclosedHtml | typeof FAIL}
 */
function htmlInBalancedWith(ctx, known, matchTags, f) {
  const { text, pos: start } = ctx;
  if (text[start] !== '<') return FAIL;
  // A closing tag is `</` and its name: with none, no element closes, and
  // TagSoup need not lex to the end.
  if (text.indexOf('</', start) === -1) return FAIL;
  const tags = parseTagsOptions(BALANCED_OPTIONS, text, start);
  const first = tags.next().value;
  const found = tags.next().value;
  if (first?.t !== 'TagPosition' || found?.t !== 'TagOpen') return FAIL;
  const open = canonicalizeTag(found);
  if (!f(open) || VOID_TAGS.has(open.name)) return FAIL;
  if (known?.text === text && known.offsets.has(start)) return known;
  const element = matchTags(open, tags);
  if (element instanceof Set) return { text, offsets: element.add(start) };
  const [close, end] = [element.at(-1), element.at(-2)];
  if (close?.t !== 'TagClose' || end?.t !== 'TagPosition') return FAIL;
  let at = start;
  for (let n = end.row - first.row; n > 0; n--) {
    const eol = text.indexOf('\n', at);
    if (eol === -1) return FAIL;
    at = eol + 1;
  }
  for (let n = end.column - first.column; n > 0; n--) {
    if (at >= text.length) return FAIL;
    at += codePointLength(text, at);
  }
  const angle = text.indexOf('>', at);
  if (angle === -1) return FAIL;
  ctx.pos = angle + 1;
  return text.slice(start, ctx.pos);
}
