// Links, images and spans: text in brackets read again as inlines, then a
// target in parentheses, or attributes in braces.
//
// Ported from Pandoc's `Text.Pandoc.Readers.Markdown`, with `combineAttr` of
// `Text.Pandoc.Shared` and `extractIdClass` of `Text.Pandoc.Parsing.General`.
// `inlines.js` imports this module and this one `inlines.js`: what it imports
// from here is a function declaration, and what this reads from it, it reads
// when called.

import * as B from '../ast/builder.js';
import { nullAttr } from '../ast/nodes.js';
import { mapSpans } from '../ast/spans.js';
import {
  char,
  isAlphaNum,
  isSpace,
  noneOf,
  oneOf,
  satisfy,
  spaces,
  string,
} from '../char.js';
import { codePointLength } from '../code-points.js';
import {
  alt,
  attempt,
  FAIL,
  lookAhead,
  many,
  many1,
  manyTill,
  notFollowedBy,
  option,
} from '../core.js';
import { fromEntities } from '../entities.js';
import { logMessage, message } from '../logging.js';
import {
  blanklines,
  charsInBalanced,
  many1Till,
  nonspaceChar,
  notAhead,
  parseFromString,
  parseFromStringFresh,
  skipSpaces,
  spaceChar,
  textOf,
} from '../parsing/general.js';
import { enabled, toKey, updateState, whenEnabled } from '../parsing/state.js';
import { emailAddress, uri } from '../parsing/uris.js';
import { toLower, words } from '../shared.js';
import { SourceText } from '../source-text.js';
import { base64DataURIEnd, escapeURI } from '../uri.js';
import { attributes } from './attributes.js';
import { cite, normalCite } from './citations.js';
import { litChar, skipNonindentSpaces, spnl } from './common.js';
import { code, endline, escapedChar, inlines, math } from './inlines.js';
import { rawHtmlInline } from './raw-html.js';
import { rawLaTeXInlinePrime } from './raw-tex.js';
import { lookupTables, unresolved } from './references.js';

/** @typedef {import('../core.js').Context} Context */
/** @template T @typedef {import('../core.js').Parser<T>} Parser */
/** @typedef {import('../ast/builder.js').Blocks} Blocks */
/** @typedef {import('../ast/builder.js').Inlines} Inlines */
/** @typedef {import('../ast/nodes.js').Attr} Attr */
/**
 * Inlines in brackets: the inlines, and the text read, from `from` to `to`.
 *
 * @typedef {{label: Inlines, raw: string, from: number, to: number}} Reference
 */

/**
 * Text split at its spaces and joined by single ones: Haskell's
 * `T.unwords . T.words`.
 *
 * @see Data.Text.unwords
 * @see Data.Text.words
 * @param {string} text
 * @returns {string}
 */
const unwords = (text) => words(text).join(' ');

/**
 * Text without the spaces, tabs and line breaks at its end.
 *
 * @see Text.Pandoc.Shared.trimr
 * @param {string} text
 * @returns {string}
 */
const trimEnd = (text) => text.replace(/[ \t\r\n]+$/, '');

/**
 * What a note's marker opens with.
 *
 * @see Text.Pandoc.Readers.Markdown.noteMarker
 * @type {Parser<string>}
 */
const noteOpen = string('[^');

/**
 * A note's label and the `]` after it: the label's characters.
 *
 * @see Text.Pandoc.Readers.Markdown.noteMarker
 * @type {Parser<string[]>}
 */
const noteLabel = many1Till(
  satisfy((c) => !'\r\n\t ^[]'.includes(c)),
  char(']'),
);

/**
 * What `noteMarker` runs, built once.
 *
 * @see Text.Pandoc.Readers.Markdown.noteMarker
 * @type {Parser<string>}
 */
const noteMarkerAt = attempt((ctx) => {
  if (noteOpen(ctx) === FAIL) return FAIL;
  const label = noteLabel(ctx);
  return label === FAIL ? FAIL : label.join('');
});

/**
 * `[^`, a label, `]`: the label.
 *
 * @see Text.Pandoc.Readers.Markdown.noteMarker
 * @param {Context} ctx
 * @returns {string | typeof FAIL}
 */
export function noteMarker(ctx) {
  return noteMarkerAt(ctx);
}

/**
 * No note's marker here: brackets that open with one are a note's.
 *
 * @see Text.Pandoc.Readers.Markdown.reference
 * @see Text.Pandoc.Readers.Markdown.bracketedSpan
 * @type {Parser<undefined>}
 */
const noNoteAhead = notAhead(noteMarker);

/**
 * In brackets, what is read past whole: a bracket in it is no bracket.
 *
 * @see Text.Pandoc.Readers.Markdown.inBalancedBracketsFollowedBy
 * @type {Parser<Inlines>}
 */
const bracketSkip = alt(
  escapedChar,
  (ctx) => code(ctx),
  (ctx) => math(ctx),
  (ctx) => endline(ctx),
  (ctx) => rawHtmlInline(ctx),
  (ctx) => rawLaTeXInlinePrime(ctx),
);

/**
 * The bracket that opens a link's text, and that a definition's URL may not
 * open with.
 *
 * @see Text.Pandoc.Readers.Markdown.inBalancedBracketsFollowedBy
 * @see Text.Pandoc.Readers.Markdown.referenceKey
 * @type {Parser<string>}
 */
const openBracket = char('[');

/**
 * Inlines in balanced brackets, a bracket in a code span, math or an
 * escape not counted: the text between them read again.
 *
 * @see Text.Pandoc.Readers.Markdown.inBalancedBrackets
 * @param {Context} ctx
 * @returns {Inlines | typeof FAIL}
 */
export function inBalancedBrackets(ctx) {
  return inBalancedBracketsAt(ctx);
}

/**
 * `inBalancedBrackets` where `follow` reads what comes after the brackets,
 * looked for before their contents are read.
 *
 * @see Text.Pandoc.Readers.Markdown.inBalancedBracketsFollowedBy
 * @param {Parser<unknown>} follow
 * @returns {Parser<Inlines>}
 */
function inBalancedBracketsFollowedBy(follow) {
  const ahead = lookAhead(follow);
  return attempt((ctx) => {
    if (openBracket(ctx) === FAIL) return FAIL;
    const from = ctx.pos;
    for (let depth = 1; depth > 0; ) {
      const at = ctx.pos;
      if (bracketSkip(ctx) !== FAIL) continue;
      if (ctx.pos !== at) return FAIL;
      const c = ctx.text[at];
      if (c === undefined || c === '\n') return FAIL;
      if (c === ']') depth--;
      else if (c === '[') depth++;
      ctx.pos += codePointLength(ctx.text, at);
    }
    if (ahead(ctx) === FAIL) return FAIL;
    const label = SourceText.slice(ctx.text, from, ctx.pos - 1);
    return parseFromString(ctx, inlines, label);
  });
}

/**
 * What `inBalancedBrackets` runs, built once.
 *
 * @see Text.Pandoc.Readers.Markdown.inBalancedBrackets
 * @type {Parser<Inlines>}
 */
const inBalancedBracketsAt = inBalancedBracketsFollowedBy(() => undefined);

/**
 * Inlines in brackets, and the text read, brackets and all: a link's text,
 * which a reference link's key is made from. Not a note's marker.
 *
 * @see Text.Pandoc.Readers.Markdown.reference
 * @param {Context} ctx
 * @returns {Reference | typeof FAIL}
 */
export function reference(ctx) {
  if (enabled(ctx, 'footnotes') && noNoteAhead(ctx) === FAIL) return FAIL;
  const from = ctx.pos;
  const label = inBalancedBrackets(ctx);
  if (label === FAIL) return FAIL;
  const raw = ctx.text.slice(from, ctx.pos);
  return { label: B.trimInlines(label), raw, from, to: ctx.pos };
}

/**
 * Literal text between `open` and `close`.
 *
 * @see Text.Pandoc.Readers.Markdown.litBetween
 * @param {string} open
 * @param {string} close
 * @returns {Parser<string>}
 */
function litBetween(open, close) {
  const [opening, chars] = [char(open), manyTill(litChar, char(close))];
  return attempt((ctx) => {
    if (opening(ctx) === FAIL) return FAIL;
    const read = chars(ctx);
    return read === FAIL ? FAIL : read.join('');
  });
}

/**
 * The parsers `quotedTitle` made, by their quote.
 *
 * @type {Map<string, Parser<string>>}
 */
const quotedTitles = new Map();

/**
 * A title in quotes `c`, not opening on a space; quotes of its kind inside
 * it, before a letter or digit, nest. Its spaces collapsed.
 *
 * @see Text.Pandoc.Readers.Markdown.quotedTitle
 * @param {string} c
 * @returns {Parser<string>}
 */
export function quotedTitle(c) {
  const known = quotedTitles.get(c);
  if (known !== undefined) return known;
  const quote = char(c);
  const noSpaces = notFollowedBy(spaces);
  const notAlphaNum = notFollowedBy(satisfy(isAlphaNum));
  const ender = attempt((ctx) =>
    quote(ctx) === FAIL ? FAIL : notAlphaNum(ctx),
  );
  const nested = (ctx) => {
    const inner = title(ctx);
    return inner === FAIL ? FAIL : c + inner + c;
  };
  const run = textOf(many1(noneOf(`\\\n&${c}`)));
  const chunks = manyTill(alt(nested, run, litChar), ender);
  /** @type {Parser<string>} */
  const title = attempt((ctx) => {
    if (quote(ctx) === FAIL || noSpaces(ctx) === FAIL) return FAIL;
    const read = chunks(ctx);
    return read === FAIL ? FAIL : unwords(read.join(''));
  });
  quotedTitles.set(c, title);
  return title;
}

/**
 * A title in double or single quotes.
 *
 * @see Text.Pandoc.Readers.Markdown.linkTitle
 * @type {Parser<string>}
 */
const linkTitle = alt(quotedTitle('"'), quotedTitle("'"));

/**
 * A title and the space before it, at most one line break in it.
 *
 * @see Text.Pandoc.Readers.Markdown.source
 * @type {Parser<string>}
 */
const titleAfter = attempt((ctx) =>
  spnl(ctx) === FAIL ? FAIL : linkTitle(ctx),
);

/**
 * Text in balanced parentheses, the outer ones dropped.
 *
 * @see Text.Pandoc.Readers.Markdown.source
 * @see Text.Pandoc.Readers.Markdown.referenceTitle
 * @type {Parser<string>}
 */
const inParentheses = charsInBalanced('(', ')', litChar);

/**
 * Text in balanced parentheses, all kept: a part of a URL.
 *
 * @see Text.Pandoc.Readers.Markdown.source
 * @type {Parser<string>}
 */
const parenthesized = attempt((ctx) => {
  const inner = inParentheses(ctx);
  return inner === FAIL ? FAIL : `(${inner})`;
});

/**
 * No space, line break or `)` here, which may end a URL.
 *
 * @see Text.Pandoc.Readers.Markdown.source
 * @type {Parser<undefined>}
 */
const notURLEnd = notFollowedBy(oneOf('\n\r )'));

/**
 * A line break here, not read.
 *
 * @see Text.Pandoc.Readers.Markdown.source
 * @type {Parser<string>}
 */
const lineBreakAhead = lookAhead(oneOf('\n\r'));

/**
 * No title here, after spaces or not.
 *
 * @see Text.Pandoc.Readers.Markdown.source
 * @type {Parser<undefined>}
 */
const noTitleAhead = notFollowedBy(titleAfter);

/**
 * No quote, which may open a title, and no `)` here.
 *
 * @see Text.Pandoc.Readers.Markdown.source
 * @type {Parser<undefined>}
 */
const notQuoteAhead = notFollowedBy(oneOf(`"')`));

/**
 * One or more spaces or tabs.
 *
 * @see Text.Pandoc.Readers.Markdown.source
 * @type {Parser<string>}
 */
const spaceRun = textOf(many1(spaceChar));

/**
 * A piece of a target's URL: text in balanced parentheses, a character but a
 * space or `)`, a line break before no title, or spaces before no quote or `)`.
 *
 * @see Text.Pandoc.Readers.Markdown.source
 * @type {Parser<string>}
 */
const urlChunk = alt(
  parenthesized,
  (ctx) => (notURLEnd(ctx) === FAIL ? FAIL : litChar(ctx)),
  (ctx) =>
    lineBreakAhead(ctx) === FAIL || noTitleAhead(ctx) === FAIL
      ? FAIL
      : litChar(ctx),
  attempt((ctx) => {
    const run = spaceRun(ctx);
    return run === FAIL || notQuoteAhead(ctx) === FAIL ? FAIL : run;
  }),
);

/**
 * The pieces of a target's URL; none for an empty one.
 *
 * @see Text.Pandoc.Readers.Markdown.source
 * @type {Parser<string[]>}
 */
const urlChunks = many(urlChunk);

/**
 * A target's URL with no angle brackets around it, its spaces collapsed.
 *
 * @see Text.Pandoc.Readers.Markdown.source
 * @type {Parser<string>}
 */
const sourceURL = (ctx) => {
  const read = urlChunks(ctx);
  return read === FAIL ? FAIL : unwords(read.join(''));
};

/**
 * A base64 data URI, as written.
 *
 * @see Text.Pandoc.Readers.Markdown.base64DataURI
 * @type {Parser<string>}
 */
function base64DataURI(ctx) {
  const end = base64DataURIEnd(ctx.text, ctx.pos);
  if (end < 0) return FAIL;
  const uri = ctx.text.slice(ctx.pos, end);
  ctx.pos = end;
  return uri;
}

/**
 * What a target opens with.
 *
 * @see Text.Pandoc.Readers.Markdown.source
 * @type {Parser<string>}
 */
const openParen = char('(');

/**
 * What a target closes with.
 *
 * @see Text.Pandoc.Readers.Markdown.source
 * @type {Parser<string>}
 */
const closeParen = char(')');

/**
 * A target's URL, before it is escaped: in angle brackets, a base64 data URI,
 * or bare.
 *
 * @see Text.Pandoc.Readers.Markdown.source
 * @type {Parser<string>}
 */
const url = alt(litBetween('<', '>'), base64DataURI, sourceURL);

/**
 * A target's title, empty where it has none.
 *
 * @see Text.Pandoc.Readers.Markdown.source
 * @type {Parser<string>}
 */
const maybeTitle = option('', titleAfter);

/**
 * A target in parentheses: its URL, escaped, and its title.
 *
 * @see Text.Pandoc.Readers.Markdown.source
 * @type {Parser<{url: string, title: string}>}
 */
export function source(ctx) {
  if (openParen(ctx) === FAIL) return FAIL;
  skipSpaces(ctx);
  const src = url(ctx);
  if (src === FAIL) return FAIL;
  const title = maybeTitle(ctx);
  if (title === FAIL) return FAIL;
  skipSpaces(ctx);
  if (closeParen(ctx) === FAIL) return FAIL;
  return { url: escapeURI(trimEnd(src)), title };
}

/**
 * The attributes after a target or a reference, with `link_attributes`; empty
 * ones where there are none.
 *
 * @see Text.Pandoc.Readers.Markdown.regLink
 * @see Text.Pandoc.Readers.Markdown.referenceLink
 * @type {Parser<Attr>}
 */
const linkAttributes = option(
  nullAttr,
  whenEnabled('link_attributes', attributes),
);

/**
 * A target in parentheses and the attributes after it.
 *
 * @see Text.Pandoc.Readers.Markdown.regLink
 * @type {Parser<{url: string, title: string, attr: Attr}>}
 */
const regLink = attempt((ctx) => {
  const target = source(ctx);
  if (target === FAIL) return FAIL;
  const attr = linkAttributes(ctx);
  return attr === FAIL ? FAIL : { ...target, attr };
});

/**
 * A link: its text in brackets, no link in it, then its target, or a
 * reference to one.
 *
 * @see Text.Pandoc.Readers.Markdown.link
 * @param {Context} ctx
 * @returns {Inlines | typeof FAIL}
 */
export function link(ctx) {
  return ctx.state.allowLinks ? linkAt(ctx) : FAIL;
}

/**
 * What `link` runs where links are allowed. The state is put back once the text
 * is read, as Pandoc puts it back.
 *
 * @see Text.Pandoc.Readers.Markdown.link
 * @type {Parser<Inlines>}
 */
const linkAt = attempt((ctx) => {
  const start = ctx.pos;
  const before = ctx.state;
  updateState(ctx, { allowLinks: false });
  const ref = reference(ctx);
  ctx.state = before;
  if (ref === FAIL) return FAIL;
  const target = regLink(ctx);
  if (target === FAIL) return referenceLink(ctx, B.linkWith, ref, start);
  const { attr, url: href, title } = target;
  return B.linkWith(attr, href, title, ref.label, start, ctx.pos);
});

/**
 * Attributes on a reference combined with its definition's: the first's
 * identifier where it has one, the classes of both, and the first's value of a
 * key both have.
 *
 * @see Text.Pandoc.Shared.combineAttr
 * @param {Attr} attr
 * @param {Attr} defined
 * @returns {Attr}
 */
function combineAttr([id1, classes1, kvs1], [id2, classes2, kvs2]) {
  let kvs = kvs1;
  for (let i = kvs2.length - 1; i >= 0; i--) {
    const [k, v] = kvs2[i];
    if (!kvs.some(([key]) => key === k)) kvs = [[k, v], ...kvs];
  }
  return [
    id1 === '' ? id2 : id1,
    [...new Set([...classes1, ...classes2])],
    kvs,
  ];
}

/**
 * Spaces before the second brackets where `spaced_reference_links` allows.
 *
 * @see Text.Pandoc.Readers.Markdown.referenceLink
 * @type {Parser<undefined>}
 */
const spacing = (ctx) =>
  enabled(ctx, 'spaced_reference_links') ? spnl(ctx) : undefined;

/**
 * Citations in the second brackets: none read, and the reference a shortcut
 * one.
 *
 * @see Text.Pandoc.Readers.Markdown.referenceLink
 * @type {Parser<null>}
 */
const citationsAhead = lookAhead(
  attempt(
    whenEnabled('citations', (ctx) =>
      spacing(ctx) === FAIL || normalCite(ctx) === FAIL ? FAIL : null,
    ),
  ),
);

/**
 * The second brackets, null where there are none or citations are in them.
 *
 * @see Text.Pandoc.Readers.Markdown.referenceLink
 * @type {Parser<Reference | null>}
 */
const secondReference = option(
  null,
  alt(
    citationsAhead,
    attempt((ctx) => (spacing(ctx) === FAIL ? FAIL : reference(ctx))),
  ),
);

/**
 * The text from `from` to `to`, to parse again.
 *
 * @see none: offsets are the port's own
 * @param {Context} ctx
 * @param {number} from
 * @param {number} to
 * @returns {SourceText}
 */
const slice = (ctx, from, to) => SourceText.slice(ctx.text, from, to);

/**
 * A reference to a target defined elsewhere, after a link's text or an
 * image's description `ref`: `[ref]`, `[]`, or nothing with
 * `shortcut_reference_links`; attributes after it. Its key, else its text,
 * names a reference key, else a heading's; with none, the text as read.
 *
 * @see Text.Pandoc.Readers.Markdown.referenceLink
 * @param {Context} ctx
 * @param {typeof B.linkWith} build `B.linkWith` or `B.imageWith`.
 * @param {Reference} ref
 * @param {number} start Where the link starts: its `[`, an image's `!`.
 * @returns {Inlines | typeof FAIL}
 */
export function referenceLink(ctx, build, ref, start) {
  const spaceAfter = ctx.text[ctx.pos] === ' ';
  const second = secondReference(ctx);
  if (second === FAIL) return FAIL;
  if (second === null && !enabled(ctx, 'shortcut_reference_links')) {
    return FAIL;
  }
  const attr = linkAttributes(ctx);
  if (attr === FAIL) return FAIL;
  const raw = second?.raw ?? '';
  const isImage = build === B.imageWith;
  const key = toKey(raw === '' || raw === '[]' ? ref.raw : raw);
  // What the texts read below look up reaches the output only as text,
  // where the reference resolves to nothing.
  const missedBefore = ctx.state.unresolved;
  const parsedRaw =
    second === null
      ? []
      : parseFromStringFresh(ctx, inlines, slice(ctx, second.from, second.to));
  // An image's description keeps its brackets; a link's text drops them.
  const fallback = isImage
    ? parseFromStringFresh(ctx, inlines, slice(ctx, ref.from, ref.to))
    : parseFromStringFresh(ctx, inlines, slice(ctx, ref.from + 1, ref.to - 1));
  if (parsedRaw === FAIL || fallback === FAIL) return FAIL;
  const end = ctx.pos;
  const { keys, headerKeys } = lookupTables(ctx);
  const defined = keys.get(key);
  if (defined !== undefined) {
    const [[url, title], definedAttr] = defined;
    const combined = combineAttr(attr, definedAttr);
    updateState(ctx, { unresolved: missedBefore });
    return build(combined, url, title, ref.label, start, end);
  }
  const heading = enabled(ctx, 'implicit_header_references')
    ? headerKeys.get(key)
    : undefined;
  if (heading !== undefined) {
    const [[url, title]] = heading;
    updateState(ctx, { unresolved: missedBefore });
    return build(attr, url, title, ref.label, start, end);
  }
  unresolved(ctx, {
    kind: isImage ? 'image' : 'link',
    form:
      second === null
        ? 'shortcut'
        : raw === '' || raw === '[]'
          ? 'collapsed'
          : 'full',
    label: raw === '' || raw === '[]' ? ref.raw : raw,
    start,
    end,
  });
  return B.concat([
    isImage ? B.str('!', start, start + 1) : B.str('[', ref.from, ref.from + 1),
    fallback,
    isImage ? [] : B.str(']', ref.to - 1, ref.to),
    spaceAfter ? B.space(ref.to, ref.to + 1) : [],
    parsedRaw,
  ]);
}

/**
 * What an autolink opens with.
 *
 * @see Text.Pandoc.Readers.Markdown.autoLink
 * @type {Parser<string>}
 */
const lessThan = char('<');

/**
 * What an autolink closes with.
 *
 * @see Text.Pandoc.Readers.Markdown.autoLink
 * @type {Parser<string>}
 */
const greaterThan = char('>');

/**
 * What the URI parser left before the `>`, and the `>`: its characters.
 *
 * @see Text.Pandoc.Readers.Markdown.autoLink
 * @type {Parser<string[]>}
 */
const extraChars = manyTill(nonspaceChar, greaterThan);

/**
 * What an autolink links to: as written, as a URI, and the class it gives the
 * link.
 *
 * @see Text.Pandoc.Readers.Markdown.autoLink
 * @type {Parser<{orig: string, src: string, cls: 'uri' | 'email'}>}
 */
const target = alt(
  (ctx) => {
    const u = uri(ctx);
    return u === FAIL ? FAIL : { ...u, cls: /** @type {const} */ ('uri') };
  },
  (ctx) => {
    const e = emailAddress(ctx);
    return e === FAIL ? FAIL : { ...e, cls: /** @type {const} */ ('email') };
  },
);

/**
 * The attributes after an autolink, which replace its class.
 *
 * @see Text.Pandoc.Readers.Markdown.autoLink
 * @type {Parser<Attr>}
 */
const autoLinkAttributes = attempt(whenEnabled('link_attributes', attributes));

/**
 * A URI or e-mail address in angle brackets: a link to it, classed `uri`
 * or `email` unless attributes follow. What the URI parser leaves before
 * the `>`, trailing punctuation it stops short of, stays in it.
 *
 * @see Text.Pandoc.Readers.Markdown.autoLink
 * @param {Context} ctx
 * @returns {Inlines | typeof FAIL}
 */
export function autoLink(ctx) {
  return ctx.state.allowLinks ? autoLinkAt(ctx) : FAIL;
}

/**
 * What `autoLink` runs where links are allowed.
 *
 * @see Text.Pandoc.Readers.Markdown.autoLink
 * @type {Parser<Inlines>}
 */
const autoLinkAt = attempt((ctx) => {
  const start = ctx.pos;
  if (lessThan(ctx) === FAIL) return FAIL;
  const found = target(ctx);
  if (found === FAIL) return FAIL;
  const chars = extraChars(ctx);
  if (chars === FAIL) return FAIL;
  const close = ctx.pos - 1;
  const extra = fromEntities(chars.join(''));
  const read = autoLinkAttributes(ctx);
  /** @type {Attr} */
  const attr = read === FAIL ? ['', [found.cls], []] : read;
  const text = B.str(found.orig + extra, start + 1, close);
  const href = found.src + escapeURI(extra);
  return B.linkWith(attr, href, '', text, start, ctx.pos);
});

/**
 * What an image opens with.
 *
 * @see Text.Pandoc.Readers.Markdown.image
 * @type {Parser<string>}
 */
const bang = char('!');

/**
 * An image: `!`, its description in brackets, then its target. Pandoc
 * adds the default image extension to a target without one; the CLI's
 * default is none.
 *
 * Not ported yet: wikilinks, off by default.
 *
 * @see Text.Pandoc.Readers.Markdown.image
 * @param {Context} ctx
 * @returns {Inlines | typeof FAIL}
 */
export function image(ctx) {
  return imageAt(ctx);
}

/**
 * What `image` runs, built once.
 *
 * @see Text.Pandoc.Readers.Markdown.image
 * @type {Parser<Inlines>}
 */
const imageAt = attempt((ctx) => {
  const start = ctx.pos;
  if (bang(ctx) === FAIL) return FAIL;
  const ref = reference(ctx);
  if (ref === FAIL) return FAIL;
  const target = regLink(ctx);
  if (target === FAIL) return referenceLink(ctx, B.imageWith, ref, start);
  const { attr, url: src, title } = target;
  return B.imageWith(attr, src, title, ref.label, start, ctx.pos);
});

/**
 * Inlines in brackets, then attributes: a span.
 *
 * @see Text.Pandoc.Readers.Markdown.bracketedSpan
 * @param {Context} ctx
 * @returns {Inlines | typeof FAIL}
 */
export function bracketedSpan(ctx) {
  return bracketedSpanAt(ctx);
}

/**
 * A span's contents, in brackets with attributes after them.
 *
 * @see Text.Pandoc.Readers.Markdown.bracketedSpan
 * @type {Parser<Inlines>}
 */
const spanContents = inBalancedBracketsFollowedBy(char('{'));

/**
 * What `bracketedSpan` runs, built once.
 *
 * @see Text.Pandoc.Readers.Markdown.bracketedSpan
 * @type {Parser<Inlines>}
 */
const bracketedSpanAt = whenEnabled(
  'bracketed_spans',
  attempt((ctx) => {
    const start = ctx.pos;
    if (enabled(ctx, 'footnotes') && noNoteAhead(ctx) === FAIL) return FAIL;
    const label = spanContents(ctx);
    if (label === FAIL) return FAIL;
    const attr = attributes(ctx);
    if (attr === FAIL) return FAIL;
    return wrapSpan(attr, label, start, ctx.pos);
  }),
);

/**
 * Whether a `style` is `font-variant: small-caps` alone, spaces and `;` aside.
 *
 * @see Text.Pandoc.Readers.Markdown.isSmallCapsFontVariant
 * @param {string} style
 * @returns {boolean}
 */
const isSmallCapsFontVariant = (style) =>
  toLower(style.replace(/[ \t;]/g, '')) === 'font-variant:small-caps';

/**
 * The element each class of a span names.
 *
 * @see Text.Pandoc.Readers.Markdown.wrapSpan
 * @type {Map<string, (ils: Inlines, start: number, end: number) => Inlines>}
 */
const WRAPPERS = new Map([
  ['smallcaps', B.smallcaps],
  ['ul', B.underline],
  ['underline', B.underline],
]);

/**
 * `ils` in a span of `attr`: its classes `smallcaps`, `ul` and `underline`,
 * and a small-caps `style`, made the elements they name, inside it, the
 * first class outermost; no span where nothing else is left of `attr`.
 *
 * @see Text.Pandoc.Readers.Markdown.wrapSpan
 * @param {Attr} attr
 * @param {Inlines} ils
 * @param {number} start
 * @param {number} end
 * @returns {Inlines}
 */
export function wrapSpan([ident, classes, kvs], ils, start, end) {
  const style = kvs.find(([k]) => k === 'style')?.[1];
  const smallcapsStyle = style !== undefined && isSmallCapsFontVariant(style);
  const pairs = smallcapsStyle ? kvs.filter(([k]) => k !== 'style') : kvs;
  const wrappers = classes.flatMap((c) => WRAPPERS.get(c) ?? []);
  if (smallcapsStyle) wrappers.push(B.smallcaps);
  const wrap = (x) =>
    wrappers.reduceRight((inner, w) => w(inner, start, end), x);
  const others = classes.filter((c) => !WRAPPERS.has(c));
  if (ident === '' && others.length === 0 && pairs.length === 0) {
    return wrappers.length === 0
      ? B.spanWith(nullAttr, ils, start, end)
      : wrap(ils);
  }
  return B.spanWith([ident, others, pairs], wrap(ils), start, end);
}

/**
 * A paragraph's one image as a figure: the image's description the caption, its
 * identifier the figure's; an `alt` attribute the image's description instead,
 * `latex-placement` the figure's.
 *
 * @see Text.Pandoc.Readers.Markdown.implicitFigure
 * @param {import('../ast/nodes.js').Node} img An image with a description.
 * @param {number} start
 * @param {number} end
 * @returns {Blocks}
 */
export function implicitFigure(img, start, end) {
  const [[ident, classes, kvs], capt, [src, title]] = img.c;
  const altText = kvs.find(([k]) => k === 'alt')?.[1];
  // An alt attribute's text is no text of the source: empty spans where
  // the image starts.
  const description =
    altText === undefined
      ? capt
      : mapSpans(
          B.text(altText),
          () => img.start,
          () => img.start,
        );
  const placement = kvs.find(([k]) => k === 'latex-placement');
  const imageKvs = kvs.filter(([k]) => k !== 'alt' && k !== 'latex-placement');
  /** @type {Attr} */
  const figAttr = [ident, [], placement === undefined ? [] : [placement]];
  const captionStart = capt[0].start;
  const caption = B.simpleCaption(B.plain(capt, captionStart, capt.at(-1).end));
  const body = B.plain(
    B.imageWith(
      ['', classes, imageKvs],
      src,
      title,
      description,
      img.start,
      img.end,
    ),
    img.start,
    img.end,
  );
  return B.figureWith(figAttr, caption, body, start, end);
}

/**
 * Attributes with an `id` or `class` key made the identifier or classes.
 *
 * @see Text.Pandoc.Parsing.General.extractIdClass
 * @param {Attr} attr
 * @returns {Attr}
 */
function extractIdClass([ident, classes, kvs]) {
  const value = (key) => kvs.find(([k]) => k === key)?.[1];
  const id = value('id');
  const cls = value('class');
  return [
    id ?? ident,
    cls === undefined ? classes : words(cls),
    kvs.filter(([k]) => k !== 'id' && k !== 'class'),
  ];
}

/**
 * A line break, null where there is none.
 *
 * @see Text.Pandoc.Readers.Markdown.referenceKey
 * @see Text.Pandoc.Readers.Markdown.referenceTitle
 * @type {Parser<string | null>}
 */
const optionalNewline = option(null, char('\n'));

/**
 * Spaces, a line break, and spaces: where a definition's parts may break.
 *
 * @see Text.Pandoc.Readers.Markdown.referenceKey
 * @see Text.Pandoc.Readers.Markdown.referenceTitle
 * @type {Parser<void>}
 */
const lineSpace = (ctx) => {
  skipSpaces(ctx);
  optionalNewline(ctx);
  skipSpaces(ctx);
};

/**
 * A definition's title: in double or single quotes, or in parentheses.
 *
 * @see Text.Pandoc.Readers.Markdown.referenceTitle
 * @type {Parser<string>}
 */
const referenceTitle = attempt((ctx) => {
  lineSpace(ctx);
  return alt(quotedTitle('"'), quotedTitle("'"), inParentheses)(ctx);
});

/**
 * No title here, which ends a definition's URL.
 *
 * @see Text.Pandoc.Readers.Markdown.referenceKey
 * @type {Parser<undefined>}
 */
const noTitle = notAhead(referenceTitle);

/**
 * No attributes here, which end a definition's URL, with `link_attributes`.
 *
 * @see Text.Pandoc.Readers.Markdown.referenceKey
 * @type {Parser<undefined>}
 */
const noAttributes = notAhead(whenEnabled('link_attributes', attributes));

/**
 * No brackets here, which end a definition's URL.
 *
 * @see Text.Pandoc.Readers.Markdown.referenceKey
 * @type {Parser<undefined>}
 */
const noReference = notAhead(reference);

/**
 * No space or line break here.
 *
 * @see Text.Pandoc.Readers.Markdown.referenceKey
 * @type {Parser<undefined>}
 */
const notSpace = notFollowedBy(satisfy(isSpace));

/**
 * Characters up to a space or line break.
 *
 * @see Text.Pandoc.Readers.Markdown.referenceKey
 * @type {Parser<string[]>}
 */
const wordChars = many1((ctx) =>
  notSpace(ctx) === FAIL ? FAIL : litChar(ctx),
);

/**
 * A word of a definition's URL: not its title, attributes, or a reference.
 *
 * @see Text.Pandoc.Readers.Markdown.referenceKey
 * @type {Parser<string>}
 */
const urlWord = attempt((ctx) => {
  skipSpaces(ctx);
  if (noTitle(ctx) === FAIL || noAttributes(ctx) === FAIL) return FAIL;
  if (noReference(ctx) === FAIL) return FAIL;
  const chars = wordChars(ctx);
  return chars === FAIL ? FAIL : chars.join('');
});

/**
 * The words of a definition's URL; none for an empty one.
 *
 * @see Text.Pandoc.Readers.Markdown.referenceKey
 * @type {Parser<string[]>}
 */
const urlWords = many(urlWord);

/**
 * A definition's URL, before it is escaped: in angle brackets, or bare, its
 * words joined by single spaces.
 *
 * @see Text.Pandoc.Readers.Markdown.referenceKey
 * @type {Parser<string>}
 */
const definitionURL = alt(litBetween('<', '>'), (ctx) => {
  const read = urlWords(ctx);
  return read === FAIL ? FAIL : read.join(' ');
});

/**
 * A definition's title, empty where it has none.
 *
 * @see Text.Pandoc.Readers.Markdown.referenceKey
 * @type {Parser<string>}
 */
const maybeReferenceTitle = option('', referenceTitle);

/**
 * A definition's attributes, with `link_attributes`; empty ones where there are
 * none.
 *
 * @see Text.Pandoc.Readers.Markdown.referenceKey
 * @type {Parser<Attr>}
 */
const definitionAttributes = option(
  nullAttr,
  attempt(
    whenEnabled('link_attributes', (ctx) => {
      lineSpace(ctx);
      return attributes(ctx);
    }),
  ),
);

/**
 * What follows a definition's key.
 *
 * @see Text.Pandoc.Readers.Markdown.referenceKey
 * @type {Parser<string>}
 */
const colon = char(':');

/**
 * No `[` here: a definition's URL does not open with one.
 *
 * @see Text.Pandoc.Readers.Markdown.referenceKey
 * @type {Parser<undefined>}
 */
const noBracket = notFollowedBy(openBracket);

/**
 * A reference key's definition: its key in brackets, `:`, a URL, a title
 * and attributes. Recorded, the last of a key's definitions its target; no
 * block. A key defined again to another target is logged.
 *
 * @see Text.Pandoc.Readers.Markdown.referenceKey
 * @param {Context} ctx
 * @returns {Blocks | typeof FAIL}
 */
export function referenceKey(ctx) {
  return referenceKeyAt(ctx);
}

/**
 * No citation here: its brackets are no definition's key.
 *
 * @see Text.Pandoc.Readers.Markdown.referenceKey
 * @type {Parser<undefined>}
 */
const noCitation = notFollowedBy((ctx) => cite(ctx));

/**
 * What `referenceKey` runs, built once.
 *
 * @see Text.Pandoc.Readers.Markdown.referenceKey
 * @type {Parser<Blocks>}
 */
const referenceKeyAt = attempt((ctx) => {
  const pos = ctx.pos;
  if (skipNonindentSpaces(ctx) === FAIL || noCitation(ctx) === FAIL) {
    return FAIL;
  }
  const start = ctx.pos;
  const ref = reference(ctx);
  if (ref === FAIL || colon(ctx) === FAIL) return FAIL;
  /** @type {[number, number]} */
  const label = [start, ctx.pos];
  lineSpace(ctx);
  if (noBracket(ctx) === FAIL) return FAIL;
  const urlStart = ctx.pos;
  const src = definitionURL(ctx);
  if (src === FAIL) return FAIL;
  const url = spanOf(ctx.text, urlStart, ctx.pos);
  const titleStart = ctx.pos;
  const title = maybeReferenceTitle(ctx);
  if (title === FAIL) return FAIL;
  const titleSpan = spanOf(ctx.text, titleStart, ctx.pos);
  const attrStart = ctx.pos;
  const attr = definitionAttributes(ctx);
  if (attr === FAIL) return FAIL;
  const attrSpan = spanOf(ctx.text, attrStart, ctx.pos);
  const end = ctx.pos;
  if (blanklines(ctx) === FAIL) return FAIL;
  const key = toKey(ref.raw);
  /** @type {[[string, string], Attr]} */
  const value = [[escapeURI(trimEnd(src)), title], extractIdClass(attr)];
  const old = ctx.state.keys.get(key);
  const keys = ctx.state.keys.set(key, value);
  const definitionEnd = spanOf(ctx.text, start, end)[1];
  if (old !== undefined && JSON.stringify(old) !== JSON.stringify(value)) {
    const fields = { contents: ref.raw, pos };
    const msg = message('DuplicateLinkReference', start, definitionEnd, fields);
    logMessage(ctx, msg);
  }
  const definition = {
    key,
    raw: ref.raw,
    start,
    end: definitionEnd,
    label,
    url,
    title: titleSpan[0] === titleSpan[1] ? null : titleSpan,
    attributes: attrSpan[0] === attrSpan[1] ? null : attrSpan,
  };
  const definitions = { item: definition, next: ctx.state.definitions };
  updateState(ctx, { keys, definitions });
  return [];
});

/**
 * The span from `from` to `to` without the whitespace at either end.
 *
 * @see none: offsets are the port's own
 * @param {string} text
 * @param {number} from
 * @param {number} to
 * @returns {[number, number]}
 */
function spanOf(text, from, to) {
  let [a, b] = [from, to];
  while (a < b && /\s/.test(text[a])) a++;
  while (b > a && /\s/.test(text[b - 1])) b--;
  return [a, b];
}
