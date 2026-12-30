// Inline commands of the LaTeX reader, by kind: verbatim and inline code,
// symbols and characters, accents, biblatex's, terms, references and
// acronyms.
//
// Ported from Pandoc's `Text.Pandoc.Readers.LaTeX.Inline`. Each
// command reads what follows its name, which starts at `start`.

// @ts-nocheck

import * as B from '../ast/builder.js';
import { Node, nullAttr } from '../ast/nodes.js';
import {
  FAIL,
  many1,
  manyTill,
  notFollowedBy,
  option,
  optional,
} from '../core.js';
import { fromListingsLanguage } from '../highlighting.js';
import { NBSP, toRomanNumeral } from '../shared.js';
import { translateTerm } from '../translations.js';
import {
  anySymbol,
  braced,
  getRawCommand,
  isWordTok,
  keyvals,
  newlineTok,
  rawopt,
  satisfyTok,
  skipopts,
  sp,
  spaces,
  symbol,
  untokenize,
  updateLaTeXState,
  verbTok,
  withVerbatimMode,
} from './parsing.js';

/** @typedef {import('./parsing.js').LPContext} Context */
/** @template T @typedef {import('./parsing.js').Parser<T>} Parser */
/** @typedef {import('../tex.js').Tok} Tok */
/** @typedef {import('../ast/builder.js').Inlines} Inlines */
/** @typedef {import('../ast/nodes.js').Attr} Attr */

/**
 * What reads a command after its name, which is at `start`.
 *
 * @typedef {(ctx: Context, start: number) => Inlines | typeof FAIL} Command
 */

/**
 * Whether `raw_tex` is on.
 *
 * @see Text.Pandoc.Readers.LaTeX.Inline.rawInlineOr
 * @param {Context} ctx
 * @returns {boolean}
 */
const rawTex = (ctx) => ctx.state.s.options.extensions.has('raw_tex');

/**
 * The command raw where `raw_tex` is on, else `fallback`.
 *
 * @see Text.Pandoc.Readers.LaTeX.Inline.rawInlineOr
 * @param {string} name
 * @param {Command} fallback
 * @returns {Command}
 */
export const rawInlineOr = (name, fallback) => {
  const raw = getRawCommand(name, `\\${name}`);
  return (ctx, start) => {
    if (!rawTex(ctx)) return fallback(ctx, start);
    const t = raw(ctx);
    return t === FAIL ? FAIL : B.rawInline('latex', t, start, ctx.state.at);
  };
};

/**
 * `\label{…}`: an empty span with its identifier, the last label.
 *
 * @see Text.Pandoc.Readers.LaTeX.Inline.dolabel
 * @type {Command}
 */
function dolabel(ctx, start) {
  if (skipopts(ctx) === FAIL) return FAIL; // cleveref's `\label[type]{key}`
  const v = braced(ctx);
  if (v === FAIL) return FAIL;
  const refstr = untokenize(v);
  updateLaTeXState(ctx, { lastLabel: refstr });
  return B.spanWith([refstr, [], [['label', refstr]]], [], start, ctx.state.at);
}

/**
 * A reference: a link to the label, its text resolved after reading.
 *
 * @see Text.Pandoc.Readers.LaTeX.Inline.doref
 * @param {string} cls
 * @returns {Command}
 */
const doref = (cls) => (ctx, start) => {
  const v = braced(ctx);
  if (v === FAIL) return FAIL;
  const refstr = untokenize(v);
  const end = ctx.state.at;
  /** @type {Attr} */
  const attr = [
    '',
    [],
    [
      ['reference-type', cls],
      ['reference', refstr],
    ],
  ];
  const text = inBrackets(B.str(refstr, start, end), start, end);
  return B.linkWith(attr, `#${refstr}`, '', text, start, end);
};

/**
 * Inlines in brackets, which span nothing.
 *
 * @see Text.Pandoc.Readers.LaTeX.Inline.inBrackets
 * @param {Inlines} x
 * @param {number} start
 * @param {number} end
 * @returns {Inlines}
 */
const inBrackets = (x, start, end) =>
  B.concat([B.str('[', start, start), x, B.str(']', end, end)]);

/**
 * A term in the document's language.
 *
 * @see Text.Pandoc.Readers.LaTeX.Inline.doTerm
 * @param {import('../translations.js').Term} term
 * @returns {Command}
 */
const doTerm = (term) => (ctx, start) =>
  B.str(translateTerm(ctx.common, term), start, ctx.state.at);

/**
 * A command that stands for the text `t`.
 *
 * @see Text.Pandoc.Readers.LaTeX.Inline.lit
 * @param {string} t
 * @returns {Command}
 */
const lit = (t) => (ctx, start) => B.str(t, start, ctx.state.at);

/**
 * The delimiter of verbatim text, one symbol.
 *
 * @see Text.Pandoc.Readers.LaTeX.Inline.doverb
 * @see Text.Pandoc.Readers.LaTeX.Inline.doinlinecode
 * @type {Parser<string>}
 */
const marker = (ctx) => {
  const t = anySymbol(ctx);
  return t === FAIL || [...t.text].length !== 1 ? FAIL : t.text;
};

/**
 * No newline next: `\verb` ends on its line.
 *
 * @see Text.Pandoc.Readers.LaTeX.Inline.doverb
 * @type {Parser<undefined>}
 */
const notNewline = notFollowedBy(newlineTok);

/**
 * `\verb|…|`: code to the next `|`, or whatever the delimiter is, on one
 * line.
 *
 * @see Text.Pandoc.Readers.LaTeX.Inline.doverb
 * @type {Command}
 */
function doverb(ctx, start) {
  const m = marker(ctx);
  if (m === FAIL) return FAIL;
  const body = manyTill(
    (c) => (notNewline(c) === FAIL ? FAIL : verbTok(m)(c)),
    symbol(m),
  );
  const toks = withVerbatimMode(body)(ctx);
  if (toks === FAIL) return FAIL;
  return B.code(untokenize(toks), start, ctx.state.at);
}

/**
 * The language among listings' options, as skylighting names it where it knows
 * it; null where they give none.
 *
 * @see Text.Pandoc.Readers.LaTeX.Inline.listingsLanguage
 * @param {[string, string][]} opts
 * @returns {string | null}
 */
export function listingsLanguage(opts) {
  const l = opts.find(([k]) => k === 'language')?.[1];
  return l === undefined ? null : (fromListingsLanguage(l) ?? l);
}

/**
 * `\lstinline`'s options, in brackets; none where it has none.
 *
 * @see Text.Pandoc.Readers.LaTeX.Inline.dolstinline
 * @type {Parser<[string, string][]>}
 */
const lstOptions = option([], keyvals);

/**
 * `\lstinline[options]|…|`: code in the options' language.
 *
 * @see Text.Pandoc.Readers.LaTeX.Inline.dolstinline
 * @type {Command}
 */
function dolstinline(ctx, start) {
  const options = lstOptions(ctx);
  if (options === FAIL) return FAIL;
  const language = listingsLanguage(options);
  return doinlinecode(language === null ? [] : [language])(ctx, start);
}

/**
 * `\mintinline{language}|…|`: code in the language.
 *
 * @see Text.Pandoc.Readers.LaTeX.Inline.domintinline
 * @type {Command}
 */
function domintinline(ctx, start) {
  if (skipopts(ctx) === FAIL) return FAIL;
  const cls = braced(ctx);
  if (cls === FAIL) return FAIL;
  return doinlinecode([untokenize(cls)])(ctx, start);
}

/**
 * Inline code to the delimiter, `}` for `{`, its newlines spaces.
 *
 * @see Text.Pandoc.Readers.LaTeX.Inline.doinlinecode
 * @see Text.Pandoc.Readers.LaTeX.Inline.nlToSpace
 * @param {string[]} classes
 * @returns {Command}
 */
const doinlinecode = (classes) => (ctx, start) => {
  if (sp(ctx) === FAIL) return FAIL;
  const m = marker(ctx);
  if (m === FAIL) return FAIL;
  const stopchar = m === '{' ? '}' : m;
  const toks = withVerbatimMode(manyTill(verbTok(stopchar), symbol(stopchar)))(
    ctx,
  );
  if (toks === FAIL) return FAIL;
  const code = untokenize(toks).replaceAll('\n', ' ');
  return B.codeWith(['', classes, []], code, start, ctx.state.at);
};

/**
 * `\RN{…}`: a number as an uppercase roman numeral.
 *
 * @see Text.Pandoc.Readers.LaTeX.Inline.romanNumeralUpper
 * @type {Command}
 */
function romanNumeralUpper(ctx, start) {
  const n = romanNumeralArg(ctx);
  return n === FAIL ? FAIL : B.str(toRomanNumeral(n), start, ctx.state.at);
}

/**
 * `\Rn{…}`: a number as a lowercase roman numeral.
 *
 * @see Text.Pandoc.Readers.LaTeX.Inline.romanNumeralLower
 * @type {Command}
 */
function romanNumeralLower(ctx, start) {
  const n = romanNumeralArg(ctx);
  if (n === FAIL) return FAIL;
  return B.str(toRomanNumeral(n).toLowerCase(), start, ctx.state.at);
}

/**
 * The words that hold a number's digits.
 *
 * @see Text.Pandoc.Readers.LaTeX.Inline.romanNumeralArg
 * @type {Parser<Tok[]>}
 */
const words = many1(satisfyTok(isWordTok));

/**
 * Digits as Haskell reads an `Int`: wrapped to 64 bits.
 *
 * @see Text.Pandoc.Shared.safeRead
 * @param {string} digits
 * @returns {number}
 */
const readInt = (digits) => Number(BigInt.asIntN(64, BigInt(digits)));

/**
 * A number in digits alone.
 *
 * @see Text.Pandoc.Readers.LaTeX.Inline.romanNumeralArg
 * @type {Parser<number>}
 */
const romanNumber = (ctx) => {
  const ws = words(ctx);
  if (ws === FAIL) return FAIL;
  const s = untokenize(ws);
  // Non-digits in argument to \Rn or \RN.
  return /^[0-9]+$/.test(s) ? readInt(s) : FAIL;
};

/**
 * The number `\RN` and `\Rn` take, braced or not.
 *
 * @see Text.Pandoc.Readers.LaTeX.Inline.romanNumeralArg
 * @type {Parser<number>}
 */
function romanNumeralArg(ctx) {
  if (spaces(ctx) === FAIL) return FAIL;
  const at = ctx.pos;
  const n = romanNumber(ctx);
  if (n !== FAIL || ctx.pos !== at) return n;
  if (symbol('{')(ctx) === FAIL || spaces(ctx) === FAIL) return FAIL;
  const m = romanNumber(ctx);
  if (m === FAIL || spaces(ctx) === FAIL || symbol('}')(ctx) === FAIL) {
    return FAIL;
  }
  return m;
}

/**
 * An accent on the first character of `tok`'s text, composed where Unicode has
 * the character. On nothing or a space, the accent alone: `fallBack`, or the
 * combining mark.
 *
 * @see Text.Pandoc.Readers.LaTeX.Inline.accentWith
 * @param {Parser<Inlines>} tok
 * @param {string} combiningAccent
 * @param {string | null} fallBack
 * @returns {Command}
 */
const accentWith = (tok, combiningAccent, fallBack) => {
  const arg = option([], tok);
  return (ctx, start) => {
    const ils = arg(ctx);
    if (ils === FAIL) return FAIL;
    const [first, ...rest] = ils;
    if (first?.t === 'Str' && first.c !== '') {
      const [x, ...xs] = [...first.c];
      const c = `${x}${combiningAccent}`.normalize('NFC') + xs.join('');
      return [new Node('Str', c, first.start, first.end), ...rest];
    }
    if (ils.length === 0 || (ils.length === 1 && first.t === 'Space')) {
      return B.str(fallBack ?? combiningAccent, start, ctx.state.at);
    }
    return ils;
  };
};

/**
 * Verbatim text and inline code.
 *
 * @see Text.Pandoc.Readers.LaTeX.Inline.verbCommands
 * @type {Map<string, Command>}
 */
export const verbCommands = new Map([
  ['verb', doverb],
  ['lstinline', dolstinline],
  ['mintinline', domintinline],
  ['Verb', doverb],
]);

/**
 * Symbols by their commands in text, `\textdegree` and its kin.
 *
 * @see Text.Pandoc.Readers.LaTeX.Inline.miscCommands
 * @type {Map<string, Command>}
 */
export const miscCommands = new Map(
  [
    ['pounds', '£'],
    ['euro', '€'],
    ['copyright', '©'],
    ['textasciicircum', '^'],
    ['textasciitilde', '~'],
    ['textbaht', '฿'],
    ['textblank', '␢'],
    ['textbigcircle', '○'],
    ['textbrokenbar', '¦'],
    ['textbullet', '•'],
    ['textcentoldstyle', '¢'],
    ['textcopyright', '©'],
    ['textdagger', '†'],
    ['textdegree', '°'],
    ['textdollar', '$'],
    ['textdong', '₫'],
    ['textlira', '₤'],
    ['textmu', 'μ'],
    ['textmusicalnote', '♪'],
    ['textonehalf', '½'],
    ['textonequarter', '¼'],
    ['textparagraph', '¶'],
    ['textpertenthousand', '‱'],
    ['textpeso', '₱'],
    ['textquotesingle', "'"],
    ['textregistered', '®'],
    ['textsection', '§'],
    ['textsterling', '£'],
    ['textthreequarters', '¾'],
    ['textthreesuperior', '³'],
    ['texttwosuperior', '²'],
    ['textyen', '¥'],
  ].map(([name, t]) => [name, lit(t)]),
);

/**
 * Accents, and letters with them.
 *
 * @see Text.Pandoc.Readers.LaTeX.Inline.accentCommands
 * @param {Parser<Inlines>} tok
 * @returns {Map<string, Command>}
 */
export const accentCommands = (tok) => {
  /**
   * @param {string} c
   * @param {string | null} [fallBack]
   * @returns {Command}
   */
  const accent = (c, fallBack = null) => accentWith(tok, c, fallBack);
  return new Map([
    ['aa', lit('å')],
    ['AA', lit('Å')],
    ['ss', lit('ß')],
    ['o', lit('ø')],
    ['O', lit('Ø')],
    ['L', lit('Ł')],
    ['l', lit('ł')],
    ['ae', lit('æ')],
    ['AE', lit('Æ')],
    ['oe', lit('œ')],
    ['OE', lit('Œ')],
    ['H', accent('\u030b')], // hungarumlaut
    ['`', accent('\u0300', '`')], // grave
    ["'", accent('\u0301', "'")], // acute
    ['^', accent('\u0302', '^')], // circ
    ['~', accent('\u0303', '~')], // tilde
    ['"', accent('\u0308')], // umlaut
    ['.', accent('\u0307')], // dot
    ['=', accent('\u0304')], // macron
    ['|', accent('\u030d')], // vertical line above
    ['b', accent('\u0331')], // macron below
    ['c', accent('\u0327')], // cedilla
    ['G', accent('\u030f')], // doublegrave
    ['h', accent('\u0309')], // hookabove
    ['d', accent('\u0323')], // dotbelow
    ['f', accent('\u0311')], // inverted breve
    ['r', accent('\u030a')], // ringabove
    ['t', accent('\u0361')], // double inverted breve
    ['U', accent('\u030e')], // double vertical line above
    ['v', accent('\u030c')], // hacek
    ['u', accent('\u0306')], // breve
    ['k', accent('\u0328')], // ogonek
    ['textogonekcentered', accent('\u0328')], // ogonek
    ['i', lit('ı')], // dotless i
    ['j', lit('ȷ')], // dotless j
    ['newtie', accent('\u0311')], // inverted breve
    ['textcircled', accent('\u20dd')], // combining circle
  ]);
};

/**
 * A line break's `[length]`, skipped.
 *
 * @see Text.Pandoc.Readers.LaTeX.Inline.charCommands
 * @type {Parser<undefined>}
 */
const optRawopt = optional(rawopt);

/**
 * Fails in a table cell, where `\\` ends the row.
 *
 * @see Text.Pandoc.Readers.LaTeX.Inline.charCommands
 * @type {Parser<undefined>}
 */
const notInTableCell = (ctx) => (ctx.state.s.inTableCell ? FAIL : undefined);

/**
 * `\\`: a line break, but in a table cell.
 *
 * @see Text.Pandoc.Readers.LaTeX.Inline.charCommands
 * @type {Command}
 */
function newline(ctx, start) {
  if (notInTableCell(ctx) === FAIL || optRawopt(ctx) === FAIL) return FAIL;
  if (spaces(ctx) === FAIL) return FAIL;
  return B.linebreak(start, ctx.state.at);
}

/**
 * A command that gives nothing.
 *
 * @see Text.Pandoc.Readers.LaTeX.Inline.charCommands
 * @type {Command}
 */
const nothing = () => [];

/**
 * Characters, spaces, and packages' names for them.
 *
 * @see Text.Pandoc.Readers.LaTeX.Inline.charCommands
 * @type {Map<string, Command>}
 */
export const charCommands = new Map([
  ['ldots', lit('…')],
  ['vdots', lit('\u22ee')],
  ['dots', lit('…')],
  ['mdots', lit('…')],
  ['sim', lit('~')],
  ['sep', lit(',')],
  ['P', lit('¶')],
  ['S', lit('§')],
  ['$', lit('$')],
  ['%', lit('%')],
  ['&', lit('&')],
  ['#', lit('#')],
  ['_', lit('_')],
  ['{', lit('{')],
  ['}', lit('}')],
  ['-', lit('\u00ad')], // soft hyphen
  ['qed', lit('\u00a0\u25fb')],
  ['lq', lit('‘')],
  ['rq', lit('’')],
  ['textquoteleft', lit('‘')],
  ['textquoteright', lit('’')],
  ['textquotedblleft', lit('“')],
  ['textquotedblright', lit('”')],
  ['/', nothing], // italic correction
  ['\\', newline],
  [',', lit('\u2006')],
  ['@', nothing],
  [' ', lit(NBSP)],
  [
    'ps',
    (ctx, start) =>
      B.concat([
        B.str('PS.', start, ctx.state.at),
        B.space(ctx.state.at, ctx.state.at),
      ]),
  ],
  ['TeX', lit('TeX')],
  ['LaTeX', lit('LaTeX')],
  ['bar', lit('|')],
  ['textless', lit('<')],
  ['textgreater', lit('>')],
  ['textbackslash', lit('\\')],
  ['backslash', lit('\\')],
  ['slash', lit('/')],
  // fontawesome
  ['faCheck', lit('\u2713')],
  ['faClose', lit('\u2717')],
  // hyphenat
  ['bshyp', lit('\\\u00ad')],
  ['fshyp', lit('/\u00ad')],
  ['dothyp', lit('.\u00ad')],
  ['colonhyp', lit(':\u00ad')],
  ['hyp', lit('-')],
  // ngerman (babel)
  ['glq', lit('‚')],
  ['grq', lit('‘')],
  ['glqq', lit('„')],
  ['grqq', lit('“')],
  ['flq', lit('‹')],
  ['frq', lit('›')],
  ['flqq', lit('«')],
  ['frqq', lit('»')],
  ['dq', lit('"')],
  // fontspec
  ['guillemetleft', lit('«')],
  ['guillemotleft', lit('«')],
  ['guillemetright', lit('»')],
  ['guillemotright', lit('»')],
  ['guilsinglleft', lit('‹')],
  ['guilsinglright', lit('›')],
  ['quotedblbase', lit('„')],
  ['quotesinglbase', lit(',')],
  ['textquotedbl', lit('"')],
]);

/**
 * A command that makes its argument, read by `tok`, into others by `f`, given
 * the command's span.
 *
 * @see Text.Pandoc.Readers.LaTeX.Inline.biblatexInlineCommands
 * @param {Parser<Inlines>} tok
 * @param {(ils: Inlines, start: number, end: number) => Inlines} f
 * @returns {Command}
 */
const wrap = (tok, f) => (ctx, start) => {
  const ils = tok(ctx);
  return ils === FAIL ? FAIL : f(ils, start, ctx.state.at);
};

/**
 * Inlines in a span with no attributes.
 *
 * @see Text.Pandoc.Readers.LaTeX.Inline.biblatexInlineCommands
 * @param {Inlines} ils
 * @param {number} start
 * @param {number} end
 * @returns {Inlines}
 */
const plainSpan = (ils, start, end) => B.spanWith(nullAttr, ils, start, end);

/**
 * What puts inlines between two delimiters, in a span.
 *
 * @see Text.Pandoc.Readers.LaTeX.Inline.biblatexInlineCommands
 * @param {string} open
 * @param {string} close
 * @returns {(ils: Inlines, start: number, end: number) => Inlines}
 */
const between = (open, close) => (ils, start, end) =>
  plainSpan(
    B.concat([B.str(open, start, start), ils, B.str(close, end, end)]),
    start,
    end,
  );

/**
 * biblatex's inline commands.
 *
 * @see Text.Pandoc.Readers.LaTeX.Inline.biblatexInlineCommands
 * @param {Parser<Inlines>} tok
 * @returns {Map<string, Command>}
 */
export const biblatexInlineCommands = (tok) =>
  new Map([
    // biblatex misc
    ['RN', romanNumeralUpper],
    ['Rn', romanNumeralLower],
    [
      'mkbibquote',
      wrap(tok, (ils, start, end) =>
        plainSpan(B.doubleQuoted(ils, start, end), start, end),
      ),
    ],
    ['mkbibemph', wrap(tok, (ils, s, e) => plainSpan(B.emph(ils, s, e), s, e))],
    [
      'mkbibitalic',
      wrap(tok, (ils, s, e) => plainSpan(B.emph(ils, s, e), s, e)),
    ],
    [
      'mkbibbold',
      wrap(tok, (ils, s, e) => plainSpan(B.strong(ils, s, e), s, e)),
    ],
    ['mkbibparens', wrap(tok, between('(', ')'))],
    ['mkbibbrackets', wrap(tok, between('[', ']'))],
    ['autocap', wrap(tok, plainSpan)],
    [
      'textnormal',
      wrap(tok, (ils, s, e) => B.spanWith(['', ['nodecor'], []], ils, s, e)),
    ],
    [
      'bibstring',
      (ctx, start) => {
        const v = braced(ctx);
        if (v === FAIL) return FAIL;
        const x = untokenize(v);
        const end = ctx.state.at;
        return B.spanWith(
          ['', [], [['bibstring', x]]],
          B.str(x, start, end),
          start,
          end,
        );
      },
    ],
    ['adddot', lit('.')],
    [
      'adddotspace',
      (ctx, start) => {
        const end = ctx.state.at;
        const ils = B.concat([B.str('.', start, end), B.space(end, end)]);
        return plainSpan(ils, start, end);
      },
    ],
    ['addabbrvspace', (ctx, start) => B.space(start, ctx.state.at)],
    ['hyphen', lit('-')],
  ]);

/**
 * The names documents give their parts, `\proofname` and its kin.
 *
 * @see Text.Pandoc.Readers.LaTeX.Inline.nameCommands
 * @type {Map<string, Command>}
 */
export const nameCommands = new Map([
  ['figurename', doTerm('Figure')],
  ['prefacename', doTerm('Preface')],
  ['refname', doTerm('References')],
  ['bibname', doTerm('Bibliography')],
  ['chaptername', doTerm('Chapter')],
  ['partname', doTerm('Part')],
  ['contentsname', doTerm('Contents')],
  ['listfigurename', doTerm('ListOfFigures')],
  ['listtablename', doTerm('ListOfTables')],
  ['indexname', doTerm('Index')],
  ['abstractname', doTerm('Abstract')],
  ['tablename', doTerm('Table')],
  ['enclname', doTerm('Encl')],
  ['ccname', doTerm('Cc')],
  ['headtoname', doTerm('To')],
  ['pagename', doTerm('Page')],
  ['seename', doTerm('See')],
  ['seealsoname', doTerm('SeeAlso')],
  ['proofname', doTerm('Proof')],
  ['glossaryname', doTerm('Glossary')],
  ['lstlistingname', doTerm('Listing')],
]);

/**
 * Labels, and references to them.
 *
 * @see Text.Pandoc.Readers.LaTeX.Inline.refCommands
 * @type {Map<string, Command>}
 */
export const refCommands = new Map([
  ['label', rawInlineOr('label', dolabel)],
  ['ref', rawInlineOr('ref', doref('ref'))],
  ['cref', rawInlineOr('cref', doref('ref+label'))], // from cleveref.sty
  ['Cref', rawInlineOr('Cref', doref('ref+Label'))], // from cleveref.sty
  ['vref', rawInlineOr('vref', doref('ref'))], // from varioref.sty
  ['eqref', rawInlineOr('eqref', doref('eqref'))], // from amsmath.sty
  ['autoref', rawInlineOr('autoref', doref('ref+label'))], // from hyperref.sty
]);

/**
 * An acronym, singular, in `form`.
 *
 * @see Text.Pandoc.Readers.LaTeX.Inline.doAcronym
 * @param {string} form
 * @returns {Command}
 */
const doAcronym = (form) => acronym(`singular+${form}`, '');

/**
 * An acronym, plural, in `form`.
 *
 * @see Text.Pandoc.Readers.LaTeX.Inline.doAcronymPlural
 * @param {string} form
 * @returns {Command}
 */
const doAcronymPlural = (form) => acronym(`plural+${form}`, 's');

/**
 * An acronym as a span with its label and form, its text the label and
 * `suffix`.
 *
 * @see Text.Pandoc.Readers.LaTeX.Inline.doAcronym
 * @see Text.Pandoc.Readers.LaTeX.Inline.doAcronymPlural
 * @param {string} form
 * @param {string} suffix
 * @returns {Command}
 */
const acronym = (form, suffix) => (ctx, start) => {
  const acro = braced(ctx);
  if (acro === FAIL) return FAIL;
  const label = untokenize(acro);
  const end = ctx.state.at;
  /** @type {Attr} */
  const attr = [
    '',
    [],
    [
      ['acronym-label', label],
      ['acronym-form', form],
    ],
  ];
  const text = B.concat([
    B.str(label, start, end),
    suffix === '' ? [] : B.str(suffix, end, end),
  ]);
  return B.spanWith(attr, text, start, end);
};

/**
 * The glossaries and acronym packages' commands.
 *
 * @see Text.Pandoc.Readers.LaTeX.Inline.acronymCommands
 * @type {Map<string, Command>}
 */
export const acronymCommands = new Map([
  // glossaries package
  ['gls', doAcronym('short')],
  ['Gls', doAcronym('short')],
  ['glsdesc', doAcronym('long')],
  ['Glsdesc', doAcronym('long')],
  ['GLSdesc', doAcronym('long')],
  ['acrlong', doAcronym('long')],
  ['Acrlong', doAcronym('long')],
  ['acrfull', doAcronym('full')],
  ['Acrfull', doAcronym('full')],
  ['acrshort', doAcronym('abbrv')],
  ['Acrshort', doAcronym('abbrv')],
  ['glspl', doAcronymPlural('short')],
  ['Glspl', doAcronymPlural('short')],
  ['glsdescplural', doAcronymPlural('long')],
  ['Glsdescplural', doAcronymPlural('long')],
  ['GLSdescplural', doAcronymPlural('long')],
  // acronyms package
  ['ac', doAcronym('short')],
  ['acf', doAcronym('full')],
  ['acs', doAcronym('abbrv')],
  ['acl', doAcronym('long')],
  ['acp', doAcronymPlural('short')],
  ['acfp', doAcronymPlural('full')],
  ['acsp', doAcronymPlural('abbrv')],
  ['aclp', doAcronymPlural('long')],
  ['Ac', doAcronym('short')],
  ['Acf', doAcronym('full')],
  ['Acs', doAcronym('abbrv')],
  ['Acl', doAcronym('long')],
  ['Acp', doAcronymPlural('short')],
  ['Acfp', doAcronymPlural('full')],
  ['Acsp', doAcronymPlural('abbrv')],
  ['Aclp', doAcronymPlural('long')],
]);
