// Annotations in comments, `@class note (div) - A note.`: the tags, and the names,
// flags, types and defaults they give. Their text keeps the comment's color. What
// they may hold: packages/pandoc-annotations/SPEC.md.
//
// Each line is matched by itself, as a line of YAML is a comment by itself.

import { pattern } from './pattern.js';
import { inMarkdownBut } from './selector.js';

/** @typedef {import('./types.js').Grammar} Grammar */
/** @typedef {import('./types.js').Rule} Rule */

// Some themes mute most of what is in a comment, but not these. Of two scopes, the
// last a theme knows gives the color: the second is for those themes, and the
// first for the rest.
const TAG = 'storage.modifier.annotation.pandoc';
const FLAG = 'constant.language.annotation.pandoc';
const CLASS = 'entity.name.type.class.pandoc entity.name.class.pandoc';
const TYPE_NAME = 'entity.name.type.pandoc entity.name.class.pandoc';
const VALUE = 'string.quoted.double.pandoc constant.other.pandoc';
const BARE_VALUE = 'string.unquoted.pandoc constant.other.pandoc';

// The scope of a line.
const ANNOTATION = 'meta.annotation.pandoc';

const TAG_END = String.raw`(?![\p{L}\p{M}\p{N}_\-])`;

// A comment's end is left for the comment to match.
const NAME = String.raw`(?:(?!-->)[^\s()])+`;
const WORD = String.raw`(?:(?!-->)[^\s|()"])+`;
const QUOTED = String.raw`"(?:(?!-->)[^"\\]|\\(?!-->).)*"`;
const RANGE = String.raw`(?:(?!-->)[^()])*`;
const ALTERNATIVE = pattern`${QUOTED}|${WORD}(?:\(${RANGE}\))?`;

// Where the parts end and the text starts.
const TEXT = String.raw`(?=\s-(?:\s|$)|-->)|$`;

/**
 * Flags out of a list of them, each whole.
 *
 * @param {string[]} words
 * @returns {Rule}
 */
const oneOf = (words) => ({
  match: String.raw`(?<![^\s,(])(?:${words.join('|')})(?![^\s,)])`,
  name: FLAG,
});

/** The elements a class goes on. */
export const ELEMENTS = [
  'div',
  'span',
  'heading',
  'code',
  'link',
  'image',
  'table',
];

/** What else can be said of a class or an attribute, in parentheses. */
export const FLAGS = ['empty', 'restricted', 'required', 'fixed', 'deprecated'];

/** The types there are without a `@type`. */
export const TYPES = ['integer', 'number', 'boolean', 'text'];

/** @type {Rule} */
const FLAGS_RULE = {
  begin: String.raw`\(`,
  end: String.raw`\)|(?=-->)|$`,
  patterns: [oneOf([...ELEMENTS, ...FLAGS])],
};

/** @type {Rule[]} */
const ALTERNATIVES = [
  { match: QUOTED, name: VALUE },
  { match: String.raw`\|`, name: 'keyword.operator.pandoc' },
  {
    match: pattern`(${TYPES.join('|')})(?:\((${RANGE})\))?(?![^\s|])`,
    captures: {
      1: { name: 'support.type.pandoc' },
      2: {
        patterns: [
          {
            match: String.raw`-?\d+(?:\.\d+)?`,
            name: 'constant.numeric.pandoc',
          },
        ],
      },
    },
  },
  // `class.attribute`, whose class may have a dot of its own.
  {
    match: pattern`(${WORD})[.](${WORD})`,
    captures: {
      1: { name: CLASS },
      2: { name: 'entity.other.attribute-name.pandoc' },
    },
  },
  { match: WORD, name: TYPE_NAME },
];

/** @type {Rule} */
const TYPE = {
  begin: String.raw`(?<=\s):(?=\s)`,
  beginCaptures: { 0: { name: 'keyword.operator.pandoc' } },
  end: String.raw`(?=\s=\s)|${TEXT}`,
  patterns: ALTERNATIVES,
};

/** @type {Rule} */
const DEFAULT = {
  match: pattern`(?<=\s)(=)\s+(?:(${QUOTED})|((?:(?!-->)\S)+))`,
  captures: {
    1: { name: 'keyword.operator.pandoc' },
    2: { name: VALUE },
    3: { name: BARE_VALUE },
  },
};

/** @type {Rule} */
const PARENT = {
  match: pattern`(?<=\s)(:)\s+(${NAME})`,
  captures: {
    1: { name: 'keyword.operator.pandoc' },
    2: { name: 'entity.other.inherited-class.pandoc' },
  },
};

/**
 * The name a tag declares, the first thing after it.
 *
 * @param {string} name Its scope.
 * @returns {Rule}
 */
const named = (name) => ({
  match: pattern`\G\s+(${NAME})`,
  captures: { 1: { name } },
});

/**
 * Each tag, and its parts.
 *
 * @type {Record<string, Rule[]>}
 */
export const TAGS = {
  class: [named(CLASS), PARENT, FLAGS_RULE],
  element: [oneOf(ELEMENTS)],
  attr: [
    named('entity.other.attribute-name.pandoc'),
    FLAGS_RULE,
    TYPE,
    DEFAULT,
  ],
  type: [named(TYPE_NAME), TYPE],
  deprecated: [],
  see: [
    {
      match: String.raw`\G\s+(https?://(?:(?!-->)\S)+)`,
      captures: { 1: { name: 'markup.underline.link.pandoc' } },
    },
  ],
};

/**
 * The lines an annotation has, where `start` is where a comment's line starts.
 *
 * @param {string} start
 * @returns {Rule[]}
 */
const lines = (start) => [
  ...Object.entries(TAGS).map(([tag, patterns]) => ({
    name: ANNOTATION,
    begin: pattern`${start}[ \t]*(@${tag})${TAG_END}`,
    beginCaptures: { 1: { name: TAG } },
    end: TEXT,
    patterns,
  })),
  // One of a type's values, on a line of its own. A table's row has more bars.
  {
    name: ANNOTATION,
    begin: pattern`
      ${start}[ \t]*
      (?=\|\s*${ALTERNATIVE}\s*(?:$|-->|(?<=\s)-(?:\s|$)))
    `,
    end: TEXT,
    patterns: ALTERNATIVES,
  },
];

/**
 * Annotations in Markdown, in HTML comments.
 *
 * @type {Grammar}
 */
export const IN_MARKDOWN = {
  scopeName: 'annotation.markdown.pandoc.injection',
  injectionSelector: inMarkdownBut({
    scopes: ['comment.block.html'],
    except: ['meta.embedded', ANNOTATION],
  }),
  patterns: lines(String.raw`(?:^|\G)`),
};

/**
 * Annotations in YAML, in comments with a line to themselves: in a file, or in a
 * code block in Markdown. A document's own metadata declares nothing.
 *
 * @type {Grammar}
 */
export const IN_YAML = {
  scopeName: 'annotation.yaml.pandoc.injection',
  injectionSelector: `L:comment.line.number-sign.yaml - (meta.embedded.block.frontmatter | ${ANNOTATION})`,
  patterns: lines(String.raw`(?<=^[ \t>]{0,200}[#])`),
};
