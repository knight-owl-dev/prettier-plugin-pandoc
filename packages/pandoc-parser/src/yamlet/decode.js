// YAML documents as Pandoc reads them: as yamlet decodes them into Aeson's
// values. The `yaml` package parses, its failsafe schema leaving each
// scalar the text it was written as; yamlet's checks, resolution and
// conversion apply on top.
//
// Ported from yamlet's `Yamlet` and `Yamlet.Error`, and of its
// `Yamlet.Internal.Parser` the checks of a stream's characters, of what
// follows a block mapping's key and of a flow collection's closing bracket.

import { isAlias, isMap, isScalar, isSeq, parseAllDocuments } from 'yaml';
import { isSpace } from '../data-char.js';
import { fromYaml } from './aeson.js';
import {
  aliasLimit,
  childrenOf,
  Failure,
  isPrint,
  prepareWithin,
  showText,
} from './compose.js';

/** @typedef {import('./aeson.js').Value} Value */
/** @typedef {import('./compose.js').Node} Node */
/** @typedef {import('./compose.js').Scalar} Scalar */
/** @typedef {import('yaml').CST.Token} Token */
/** @typedef {import('yaml').CST.CollectionItem} CollectionItem */
/** @typedef {import('yaml').CST.FlowCollection} FlowCollection */

/**
 * A document Pandoc cannot decode: its error, and the span in the text of
 * what fails.
 *
 * @see Yamlet.Error.Error
 */
export class YamlError extends Error {
  /**
   * An error over `span`, empty for a point.
   *
   * @param {string} message
   * @param {[number, number]} span
   */
  constructor(message, span) {
    super(message);
    this.span = span;
  }
}

/**
 * Each document of `text`, decoded. A syntax error in any document comes
 * first, the `yaml` package's message; then each document's first failure
 * in turn, its path before it: `author[0]: duplicate key "name"`.
 *
 * Differs from Pandoc on purpose (prettier-plugin-pandoc#353): a byte order
 * mark that starts a blank line, a comment, `---` or `...` is an error, but
 * in a text of comments and blank lines alone. Read as a space, it could make
 * a comment part of a block scalar.
 *
 * @see Yamlet.decodeAll
 * @see Yamlet.decodeDocuments
 * @param {string} text
 * @returns {Value[]}
 */
export function decodeAll(text) {
  const control = text.search(CONTROL);
  if (control !== -1) throw invalidCharacter(text, control);
  // The `yaml` package reads a mark before a comment as a scalar's first
  // character, and yamlet as nothing: a space, to it, in the mark's place.
  const read = NO_CONTENT.test(text)
    ? text.replace(LEADING_MARKS, (marks) => ' '.repeat(marks.length))
    : text;
  const docs = parseAllDocuments(read, {
    schema: 'failsafe',
    uniqueKeys: false,
    merge: false,
    prettyErrors: false,
    resolveKnownTags: false,
    keepSourceTokens: true,
  });
  if (!Array.isArray(docs)) return [];
  const roots = docs.map((doc) => {
    if (doc.errors.length > 0) {
      const [{ message, pos }] = doc.errors;
      throw syntaxError(message, text, pos);
    }
    return syntax(doc.contents, text, -1, doc.range[0]);
  });
  restricted(read, roots);
  const limit = aliasLimit(roots);
  let added = 0;
  return roots.map((root) => {
    try {
      let prepared;
      [prepared, added] = prepareWithin(limit, added, root);
      return fromYaml(prepared);
    } catch (e) {
      if (!(e instanceof Failure)) throw e;
      const path = renderPath(nodePath(e.offset, root));
      const message = path === '' ? e.message : `${path}: ${e.message}`;
      throw new YamlError(message, [e.offset, e.offset]);
    }
  });
}

// What no YAML holds: the C0 controls but the tab and the line breaks.
// biome-ignore lint/suspicious/noControlCharactersInRegex: the characters it finds
const CONTROL = /[\0-\x08\x0b\x0c\x0e-\x1f]/;

// What only a quoted scalar holds: DEL, the C1 controls but NEL, U+FFFE and
// U+FFFF.
const QUOTED_ONLY = /[\x7f-\x84\x86-\x9f\ufffe\uffff]/;

const BOM = '\ufeff';

const LEADING_MARKS = /(?<=^|\n)\ufeff+/g;

// A block of comments and blank lines alone, byte order marks before them.
const NO_CONTENT = /^---\n(?:\ufeff*[ \t]*(?:#[^\n]*)?\n)*\.\.\.\n$/;

/**
 * Fail at the first character of `text` that only a quoted scalar holds,
 * where none of `roots` does. A byte order mark may also start a line
 * outside a scalar.
 *
 * @see Yamlet.Internal.Parser.parseStream
 * @param {string} text
 * @param {Node[]} roots
 */
function restricted(text, roots) {
  const found = new RegExp(`${QUOTED_ONLY.source}|${BOM}`, 'g');
  if (text.startsWith(BOM)) found.lastIndex = BOM.length;
  let scalars;
  for (let m = found.exec(text); m !== null; m = found.exec(text)) {
    scalars ??= roots.flatMap(scalarsOf);
    const at = m.index;
    const scalar = scalars.find((n) => n.offset <= at && at < n.end);
    if (scalar?.quoted) continue;
    if (m[0] !== BOM) throw invalidCharacter(text, at);
    if (scalar || !startsLine(text, at)) {
      throw unexpectedMark(at);
    }
  }
}

/**
 * The scalars in `n`, itself included, in the text's order.
 *
 * @see Yamlet.Internal.Parser.parseStream
 * @param {Node} n
 * @returns {Scalar[]}
 */
const scalarsOf = (n) =>
  n.kind === 'scalar' ? [n] : childrenOf(n).flatMap(scalarsOf);

/**
 * Whether only byte order marks are before `at` on its line.
 *
 * @see Yamlet.Internal.Parser.Scan.isStartOfLine
 * @param {string} text
 * @param {number} at
 * @returns {boolean}
 */
function startsLine(text, at) {
  let from = at;
  while (text[from - 1] === BOM) from -= 1;
  return from === 0 || '\r\n'.includes(text[from - 1]);
}

/**
 * The error `message` at `span`, or the one that names the character there
 * when only a quoted scalar holds it.
 *
 * @see Yamlet.Internal.Parser.parseStream
 * @param {string} message
 * @param {string} text
 * @param {[number, number]} span
 * @returns {YamlError}
 */
function syntaxError(message, text, span) {
  const [at] = span;
  if (QUOTED_ONLY.test(text[at])) return invalidCharacter(text, at);
  if (text[at] === BOM) return unexpectedMark(at);
  return new YamlError(message, span);
}

/**
 * The error for a byte order mark at `at`.
 *
 * @see Yamlet.Internal.Parser.parseStream
 * @param {number} at
 * @returns {YamlError}
 */
const unexpectedMark = (at) =>
  new YamlError('unexpected byte order mark', [at, at + 1]);

/**
 * The error for a character at `at` that YAML does not allow there, named by
 * its code point: it may not show.
 *
 * @see Yamlet.Internal.Parser.parseStream
 * @see Yamlet.Internal.Parser.Hints.codePointName
 * @param {string} text
 * @param {number} at
 * @returns {YamlError}
 */
function invalidCharacter(text, at) {
  const hex = text.charCodeAt(at).toString(16).toUpperCase().padStart(4, '0');
  return new YamlError(`invalid character U+${hex}`, [at, at + 1]);
}

/**
 * A node of the `yaml` package's as yamlet's: a missing one an empty plain
 * scalar `at`. Fails, in the text's order, what yamlet's parser refuses and
 * the package reads: see `afterKey`, `closing` and `pairedSurrogates`.
 *
 * @see Yamlet.Internal.Parser.mkNode
 * @param {import('yaml').ParsedNode | null | undefined} node
 * @param {string} text
 * @param {number} indent The column of the block collection it is in.
 * @param {number} at
 * @returns {Node}
 */
function syntax(node, text, indent, at) {
  if (node === null || node === undefined) {
    const empty = { offset: at, end: at, anchor: null, tag: null };
    return { ...empty, kind: 'scalar', plain: true, text: '' };
  }
  const [offset, end] = node.range;
  const base = {
    offset,
    end,
    anchor: node.anchor ?? null,
    tag: node.tag ?? null,
  };
  if (isAlias(node)) return { ...base, kind: 'alias', name: node.source };
  if (isScalar(node)) {
    // The text before a tag the package knows, `!!binary`, resolves it.
    const plain = node.type === 'PLAIN';
    // Before `afterKey`: a mark hides a `?`, and its colon looks misplaced.
    if (plain && text[offset] === BOM) throw unexpectedMark(offset);
    const quoted = node.type?.startsWith('QUOTE_');
    if (node.type === 'QUOTE_DOUBLE') pairedSurrogates(text, offset, end);
    return { ...base, kind: 'scalar', plain, quoted, text: node.source };
  }
  const token = node.srcToken;
  if (token?.type === 'flow-collection') closing(token, text, indent);
  const block = token?.type === 'block-map' || token?.type === 'block-seq';
  const inner = block ? token.indent : indent;
  const child = (x, from) => syntax(x, text, inner, from);
  if (isSeq(node)) {
    return {
      ...base,
      kind: 'seq',
      items: node.items.map((x) => child(x, end)),
    };
  }
  if (!isMap(node)) throw new Error('the yaml package gave an unknown node');
  const pairs = node.items.map(
    /** @returns {[Node, Node]} */ (pair, index) => {
      const { key, value } = pair;
      const srcToken = /** @type {CollectionItem} */ (pair.srcToken);
      const from = block ? keyMapping(srcToken, text, inner) : null;
      if (from !== null) {
        /** @type {[Node, Node]} */
        const inKey = [child(key, from), child(value, from)];
        const at = inKey[1].end;
        const mapping = { offset: from, end: at, anchor: null, tag: null };
        return [{ ...mapping, kind: 'map', pairs: [inKey] }, child(null, at)];
      }
      const k = child(key, offset);
      if (block) afterKey(srcToken, index === 0, k.end, text, inner);
      return [k, child(value, k.end)];
    },
  );
  return { ...base, kind: 'map', pairs };
}

// An escape in double quotes, a pair of surrogates taken as one; the group is a
// surrogate outside a pair.
const ESCAPE =
  /\\(?:u[dD][89abAB]..\\u[dD][c-fC-F]..|((?:u|U0000)[dD][89a-fA-F]..)|.)/gs;

/**
 * Fail at the first surrogate escaped outside a pair in the double-quoted
 * scalar from `from` to `end`: the `yaml` package reads half a character.
 *
 * @see Yamlet.Internal.Parser.escape
 * @param {string} text
 * @param {number} from
 * @param {number} end
 */
function pairedSurrogates(text, from, end) {
  for (const m of text.slice(from, end).matchAll(ESCAPE)) {
    if (m[1] === undefined) continue;
    const at = from + m.index;
    throw new YamlError('invalid escape sequence', [at, at]);
  }
}

// The tokens between a key and what follows it.
const BLANK = new Set(['space', 'newline', 'comment']);

/**
 * The first of `tokens` that is not blank.
 *
 * @see Yamlet.Internal.Parser.sSeparate
 * @param {Token[]} tokens
 * @returns {Token | undefined}
 */
const firstContent = (tokens) => tokens.find((token) => !BLANK.has(token.type));

/**
 * What follows a pair's key: its colon, where the text is right.
 *
 * @see Yamlet.Internal.Parser.nsLBlockMapEntry
 * @param {CollectionItem} item
 * @returns {Token | undefined}
 */
const nextAfterKey = ({ sep = [], value }) =>
  firstContent(value ? [...sep, value] : sep);

/**
 * Whether a pair's key is explicit: `? a`.
 *
 * @see Yamlet.Internal.Parser.cLBlockMapExplicitEntry
 * @param {CollectionItem} item
 * @returns {boolean}
 */
const isExplicit = ({ start }) =>
  start.some((token) => token.type === 'explicit-key-ind');

/**
 * Where a pair's explicit key starts when it is a mapping, `? : a`, its colon
 * off the pair's column; else null. The `yaml` package takes that colon for
 * the pair's own.
 *
 * @see Yamlet.Internal.Parser.cLBlockMapExplicitEntry
 * @param {CollectionItem} item
 * @param {string} text
 * @param {number} indent The pair's column.
 * @returns {number | null}
 */
function keyMapping(item, text, indent) {
  const colon = nextAfterKey(item);
  if (item.key || !isExplicit(item) || colon?.type !== 'map-value-ind') {
    return null;
  }
  if (columnOf(text, colon.offset) === indent) return null;
  const mark = item.start.findIndex((t) => t.type === 'explicit-key-ind');
  return (firstContent(item.start.slice(mark + 1)) ?? colon).offset;
}

/**
 * Fail a block mapping's pair whose key is not followed by its colon: on the
 * key's line, or for an explicit key at the mapping's column. A pair with no
 * key starts at that column, which the first pair sets. The `yaml` package
 * takes the colon anywhere, and anything else for the value.
 *
 * @see Yamlet.Internal.Parser.cLBlockMapExplicitEntry
 * @see Yamlet.Internal.Parser.nsLBlockMapImplicitEntry
 * @param {CollectionItem} item The pair's tokens.
 * @param {boolean} isFirst Whether the pair is its mapping's first.
 * @param {number} end Where the key ends.
 * @param {string} text
 * @param {number} indent The mapping's column.
 */
function afterKey(item, isFirst, end, text, indent) {
  const next = nextAfterKey(item);
  if (next === undefined) return;
  if (next.type !== 'map-value-ind') {
    throw strayContent(item.key, next, end, text);
  }
  const fail = (message, at) => syntaxError(message, text, [at, at]);
  if (isExplicit(item)) {
    if (columnOf(text, next.offset) !== indent) {
      throw fail("unexpected ':'", next.offset);
    }
  } else if (!item.key) {
    const from = firstContent(item.start) ?? next;
    if (!isFirst && columnOf(text, from.offset) !== indent) {
      const isColon = from === next;
      throw fail(
        isColon ? "unexpected ':'" : 'unexpected indentation',
        from.offset,
      );
    }
  } else if (lineOf(text, next.offset) > end) {
    // Past the spaces after the key, but not before a comment.
    const [spaces] = text.slice(end, next.offset).match(/^[ \t]*/) ?? [''];
    const at = end + spaces.length;
    throw fail("expected ':' after the key", text[at] === '#' ? end : at);
  }
}

/**
 * The error for content where a key's colon belongs.
 *
 * @see Yamlet.Internal.Parser.Hints.unexpected
 * @param {Token | null | undefined} key
 * @param {Token} content
 * @param {number} end Where the key ends.
 * @param {string} text
 * @returns {YamlError}
 */
function strayContent(key, content, end, text) {
  const fail = (message, at) => syntaxError(message, text, [at, at]);
  if (key?.type === 'alias' && key.source.endsWith(':')) {
    const message =
      "the name of the alias includes the ':', write a space before ':' if the alias is a key";
    return fail(message, end - 1);
  }
  // The `yaml` package reads a colon with no space after it as text.
  const isBeside = lineOf(text, content.offset) <= end;
  if (isBeside && text[content.offset] === ':') {
    return fail("expected a space after ':'", content.offset + 1);
  }
  // A mapping's token starts at its first key, past the key's anchor or tag.
  const first = content.type === 'block-map' ? content.items[0].start : [];
  const { offset } = firstContent(first) ?? content;
  return fail('unexpected content after a key', offset);
}

/**
 * The offset the line of `offset` starts at.
 *
 * @see Yamlet.Internal.Parser.Scan.lineStartAt
 * @param {string} text
 * @param {number} offset
 * @returns {number}
 */
const lineOf = (text, offset) => text.lastIndexOf('\n', offset - 1) + 1;

/**
 * The column of `offset`, from 0.
 *
 * @see Yamlet.Error.locate
 * @param {string} text
 * @param {number} offset
 * @returns {number}
 */
const columnOf = (text, offset) => offset - lineOf(text, offset);

/**
 * Fail a flow collection whose closing bracket is at or left of `indent`: on
 * a line of its own, too far left.
 *
 * @see Yamlet.Internal.Parser.closing
 * @param {FlowCollection} token
 * @param {string} text
 * @param {number} indent The column of the block collection it is in.
 */
function closing(token, text, indent) {
  const [close] = token.end;
  if (close === undefined) return;
  if (columnOf(text, close.offset) > indent) return;
  const kind = close.source === '}' ? 'mapping' : 'sequence';
  const message = `'${close.source}' is indented too little to end the flow ${kind}`;
  throw new YamlError(message, [close.offset, close.offset]);
}

/**
 * A step from a mapping to a value: its key's text, its alias's name, or
 * a collection key; from a sequence, an index.
 *
 * @see Yamlet.Error.PathElement
 * @typedef {{key: string} | {alias: string} | {collection: true} | number} PathElement
 */

/**
 * The path to the outermost node at `offset`: a key's node, and any node
 * within it, has its mapping's.
 *
 * @see Yamlet.Error.nodePath
 * @see Yamlet.Error.nodePaths
 * @param {number} offset
 * @param {Node} root
 * @returns {PathElement[]}
 */
function nodePath(offset, root) {
  const walk = (n, path) => {
    if (n.offset === offset) return path;
    if (offset < n.offset || offset > n.end) return null;
    const items = n.kind === 'seq' ? n.items : [];
    for (const [i, x] of items.entries()) {
      const found = walk(x, [...path, i]);
      if (found) return found;
    }
    const pairs = n.kind === 'map' ? n.pairs : [];
    for (const [k, v] of pairs) {
      if (offset === k.offset || (offset > k.offset && offset < k.end)) {
        return path;
      }
      const found = walk(v, [...path, keyElement(k)]);
      if (found) return found;
    }
    return null;
  };
  return walk(root, []) ?? [];
}

/**
 * The step from a mapping to the value of its key `k`.
 *
 * @see Yamlet.Error.nodePaths
 * @param {Node} k
 * @returns {PathElement}
 */
const keyElement = (k) => {
  if (k.kind === 'scalar') return { key: k.text };
  return k.kind === 'alias' ? { alias: k.name } : { collection: true };
};

/**
 * A path as `jobs[1].name`: a key quoted where it is empty, starts with
 * `?` or `*`, or has a space, a character that does not print, or one of
 * `.[]"\`.
 *
 * @see Yamlet.Error.renderPath
 * @param {PathElement[]} path
 * @returns {string}
 */
function renderPath(path) {
  return path
    .map((e, i) => {
      if (typeof e === 'number') return `[${e}]`;
      const dot = i === 0 ? '' : '.';
      if ('alias' in e) return `${dot}*${e.alias}`;
      if ('collection' in e) return `${dot}?`;
      return `${dot}${plainKey(e.key) ? e.key : showText(e.key)}`;
    })
    .join('');
}

/**
 * Whether a path shows the key `k` without quotes.
 *
 * @see Yamlet.Error.renderPath
 * @param {string} k
 * @returns {boolean}
 */
const plainKey = (k) =>
  k !== '' &&
  !/^[?*]/.test(k) &&
  [...k].every((c) => !'.[]"\\'.includes(c) && isPrint(c) && !isSpace(c));
