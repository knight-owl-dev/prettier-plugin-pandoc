// Pandoc's AST as `pandoc -t json` encodes it, each block and inline with the
// source span it was read from.
//
// Ported from pandoc-types' `Text.Pandoc.Definition` and its Aeson
// encoding: a constructor is `{t, c}`, a nullary one `{t}`, a tuple an array,
// `Nothing` null, and a single-constructor type (`Caption`, `Citation`) its
// fields bare. Values are never mutated once built: builders share them.

/** @typedef {import('./tables.js').Cell} Cell */

/**
 * An element's identifier, classes and key-value pairs.
 *
 * @see Text.Pandoc.Definition.Attr
 * @typedef {readonly [string, readonly string[], readonly (readonly [string, string])[]]} Attr
 */

/**
 * A constructor of an enumeration.
 *
 * @typedef {Readonly<{t: string}>} Nullary
 */

/**
 * A column's width: `ColWidthDefault`, or a fraction of the text's.
 *
 * @see Text.Pandoc.Definition.ColWidth
 * @typedef {Nullary | Readonly<{t: 'ColWidth', c: number}>} ColWidth
 */

/**
 * A column's alignment and width.
 *
 * @see Text.Pandoc.Definition.ColSpec
 * @typedef {[Nullary, ColWidth]} ColSpec
 */

/**
 * An ordered list's first number, style and delimiter.
 *
 * @see Text.Pandoc.Definition.ListAttributes
 * @typedef {[number, Nullary, Nullary]} ListAttributes
 */

/**
 * A table's or figure's caption: its short form, null for none, and its
 * blocks.
 *
 * @see Text.Pandoc.Definition.Caption
 * @typedef {readonly [Node[] | null, Node[]]} Caption
 */

/**
 * A citation as Pandoc's JSON has it.
 *
 * @see Text.Pandoc.Definition.Citation
 * @typedef {object} Citation
 * @property {string} citationId
 * @property {Node[]} citationPrefix
 * @property {Node[]} citationSuffix
 * @property {Nullary} citationMode
 * @property {number} citationNoteNum
 * @property {number} citationHash
 */

/**
 * What a constructor holds: `Text.Pandoc.Definition` gives the shape for each
 * `t`. Not checked, as no type here ties the two.
 *
 * @typedef {any} Content
 */

/** The pandoc-types version Pandoc writes into its JSON. */
export const API_VERSION = Object.freeze([1, 24]);

/**
 * A `Block` or `Inline`: its constructor `t`, its content `c` (undefined for
 * a nullary one), and the source span `[start, end)` it was read from, in
 * UTF-16 code units. Serializing leaves the span out: `withoutSpans`. The span
 * is typed as a number each: a reader gives every node one, and only a node
 * made without a source has none.
 *
 * @see Text.Pandoc.Definition.Block
 * @see Text.Pandoc.Definition.Inline
 */
export class Node {
  /**
   * A node of `t`; one the source does not hold may go without a span.
   *
   * @param {string} t
   * @param {Content} c
   * @param {number} [start]
   * @param {number} [end]
   */
  constructor(t, c, start, end) {
    this.t = t;
    this.c = c;
    this.start = /** @type {number} */ (start);
    this.end = /** @type {number} */ (end);
  }
}

/**
 * A table's row, its cells as pandoc-types' `Cell`s, and the source span of
 * its lines. A row's lines are text of their own, its cells' not: a cell of
 * a multiline table is a column of the row's lines. Serializes as Pandoc's
 * `[attr, cells]`.
 *
 * @see Text.Pandoc.Definition.Row
 */
export class Row {
  /**
   * A row of `cells`; one the source does not hold may go without a span.
   *
   * @param {Attr} attr
   * @param {Cell[]} cells
   * @param {number} [start]
   * @param {number} [end]
   */
  constructor(attr, cells, start, end) {
    this.attr = attr;
    this.cells = cells;
    this.start = /** @type {number} */ (start);
    this.end = /** @type {number} */ (end);
  }

  /**
   * The row as Pandoc's JSON has it, its span left out.
   *
   * @see Text.Pandoc.Definition.Row
   * @returns {[Attr, Cell[]]}
   */
  toJSON() {
    return [this.attr, this.cells];
  }
}

/**
 * A nullary constructor of an enumeration, as Aeson tags it.
 *
 * @see Text.Pandoc.Definition.jsonOpts
 * @param {string} t
 * @returns {Nullary}
 */
const tag = (t) => Object.freeze({ t });

/**
 * No attributes.
 *
 * @see Text.Pandoc.Definition.nullAttr
 * @type {Attr}
 */
export const nullAttr = Object.freeze([
  '',
  Object.freeze([]),
  Object.freeze([]),
]);

/** @see Text.Pandoc.Definition.QuoteType */
export const SingleQuote = tag('SingleQuote');
export const DoubleQuote = tag('DoubleQuote');

/** @see Text.Pandoc.Definition.MathType */
export const InlineMath = tag('InlineMath');
export const DisplayMath = tag('DisplayMath');

/** @see Text.Pandoc.Definition.CitationMode */
export const AuthorInText = tag('AuthorInText');
export const SuppressAuthor = tag('SuppressAuthor');
export const NormalCitation = tag('NormalCitation');

/** @see Text.Pandoc.Definition.ListNumberStyle */
export const DefaultStyle = tag('DefaultStyle');
export const Example = tag('Example');
export const Decimal = tag('Decimal');
export const LowerRoman = tag('LowerRoman');
export const UpperRoman = tag('UpperRoman');
export const LowerAlpha = tag('LowerAlpha');
export const UpperAlpha = tag('UpperAlpha');

/** @see Text.Pandoc.Definition.Alignment */
export const AlignLeft = tag('AlignLeft');
export const AlignRight = tag('AlignRight');
export const AlignCenter = tag('AlignCenter');
export const AlignDefault = tag('AlignDefault');

/** @see Text.Pandoc.Definition.ColWidth */
export const ColWidthDefault = tag('ColWidthDefault');

/**
 * A column's width, a fraction of the text's.
 *
 * @see Text.Pandoc.Definition.ColWidth
 * @param {number} fraction
 * @returns {ColWidth}
 */
export const colWidth = (fraction) =>
  Object.freeze({ t: 'ColWidth', c: fraction });

/** @see Text.Pandoc.Definition.ListNumberDelim */
export const DefaultDelim = tag('DefaultDelim');
export const Period = tag('Period');
export const OneParen = tag('OneParen');
export const TwoParens = tag('TwoParens');

/**
 * What `citation` makes a citation of: all but its `id` has a default.
 *
 * @typedef {object} CitationFields
 * @property {string} id
 * @property {Node[]} [prefix]
 * @property {Node[]} [suffix]
 * @property {Nullary} [mode]
 * @property {number} [noteNum]
 * @property {number} [hash]
 */

/**
 * A citation: Aeson encodes the record's fields by name.
 *
 * @see Text.Pandoc.Definition.Citation
 * @param {CitationFields} fields
 * @returns {Citation}
 */
export const citation = ({
  id,
  prefix = [],
  suffix = [],
  mode = NormalCitation,
  noteNum = 0,
  hash = 0,
}) => ({
  citationId: id,
  citationPrefix: prefix,
  citationSuffix: suffix,
  citationMode: mode,
  citationNoteNum: noteNum,
  citationHash: hash,
});
