// Macro definitions: `\newcommand` and its kin, `\def` and its kin, `\let`,
// `\newif`, `\newenvironment`, and LaTeX3's document commands and
// environments and their copies; recorded where `latex_macros` is on, kept
// raw where it is off.
//
// Ported from Pandoc's `Text.Pandoc.Readers.LaTeX.Macro`.

// @ts-nocheck

import {
  alt,
  attempt,
  FAIL,
  lookAhead,
  many,
  many1,
  option,
  optional,
} from '../core.js';
import { isAlpha as isLetter } from '../data-char.js';
import { message, report } from '../logging.js';
import { safeReadInt, strip } from '../shared.js';
import {
  anyControlSeq,
  anyTok,
  braced,
  bracedOrToken,
  bracketedToks,
  controlSeq,
  isArgTok,
  parseFromToks,
  peekTok,
  satisfyTok,
  singleChar,
  sp,
  spaces,
  symbol,
  tokenize,
  untokenize,
  updateLaTeXState,
  withRaw,
  withVerbatimMode,
} from './parsing.js';

/** @typedef {import('./parsing.js').LPContext} Context */
/** @template T @typedef {import('./parsing.js').Parser<T>} Parser */
/** @typedef {import('../tex.js').Tok} Tok */
/** @typedef {import('../tex.js').CtrlSeqTok} CtrlSeqTok */
/** @typedef {import('../tex.js').ArgTok} ArgTok */
/** @typedef {import('./parsing.js').Macro} Macro */
/** @typedef {import('./parsing.js').ArgSpec} ArgSpec */

/**
 * A macro by its name; an environment's end is `end` and its name.
 *
 * @typedef {[string, Macro]} NamedMacro
 */

/**
 * Where a token made here is: a token's own position, or the input's.
 *
 * @see Text.Parsec.Pos.SourcePos
 * @typedef {Pick<Tok, 'line' | 'column' | 'start' | 'end' | 'source'>} Position
 */

/**
 * Whether macros are recorded and expanded.
 *
 * @see Text.Pandoc.Readers.LaTeX.Macro.macroDef
 * @param {Context} ctx
 * @returns {boolean}
 */
const macrosOn = (ctx) => ctx.state.s.options.extensions.has('latex_macros');

/**
 * A macro definition: recorded where `latex_macros` is on, giving nothing;
 * else `construct` of its text and span.
 *
 * @see Text.Pandoc.Readers.LaTeX.Macro.macroDef
 * @template T
 * @param {(text: string, start: number, end: number) => T[]} construct
 * @returns {Parser<T[]>}
 */
export const macroDef = (construct) => (ctx) => {
  // Fail before trying each definition, unless the next token can begin
  // one.
  const t = peekTok(ctx);
  if (t === FAIL || t.type !== 'CtrlSeq' || !MACRO_DEF_COMMANDS.has(t.name)) {
    return FAIL;
  }
  const start = ctx.state.at;
  const read = withRaw(alt(commandDef, environmentDef))(ctx);
  if (read === FAIL) return FAIL;
  if (macrosOn(ctx)) return [];
  return construct(untokenize(read[1]), start, ctx.state.at);
};

/**
 * The control sequences a macro definition can begin with: each its
 * parsers can start with.
 *
 * @see Text.Pandoc.Readers.LaTeX.Macro.macroDefCommands
 * @type {Set<string>}
 */
const MACRO_DEF_COMMANDS = new Set([
  'global', // see checkGlobal
  'let',
  'edef',
  'xdef',
  'def',
  'gdef',
  'newif',
  'newcommand',
  'renewcommand',
  'providecommand',
  'algnewcommand',
  'algrenewcommand',
  'DeclareMathOperator',
  'DeclareRobustCommand',
  'NewDocumentCommand',
  'RenewDocumentCommand',
  'ProvideDocumentCommand',
  'DeclareDocumentCommand',
  'NewExpandableDocumentCommand',
  'RenewExpandableDocumentCommand',
  'ProvideExpandableDocumentCommand',
  'DeclareExpandableDocumentCommand',
  'NewDocumentEnvironment',
  'RenewDocumentEnvironment',
  'ProvideDocumentEnvironment',
  'DeclareDocumentEnvironment',
  'NewCommandCopy',
  'RenewCommandCopy',
  'DeclareCommandCopy',
  'NewEnvironmentCopy',
  'RenewEnvironmentCopy',
  'DeclareEnvironmentCopy',
  'newenvironment',
  'renewenvironment',
  'provideenvironment',
]);

/**
 * A definition of commands, or of an environment in xparse's way: each macro
 * inserted where `latex_macros` is on, but for Pandoc's own.
 *
 * @see Text.Pandoc.Readers.LaTeX.Macro.macroDef
 * @type {Parser<undefined>}
 */
function commandDef(ctx) {
  const pairs = commandDefs(ctx);
  if (pairs === FAIL) return FAIL;
  if (macrosOn(ctx)) {
    for (const pair of pairs) {
      if (!PANDOC_INTERNAL_MACROS.has(pair[0])) insertMacro(ctx, pair);
    }
  }
  return undefined;
}

/**
 * Macros Pandoc's LaTeX template defines and the reader reads itself:
 * their definitions are past its expansion, so ignored.
 *
 * @see Text.Pandoc.Readers.LaTeX.Macro.pandocInternalMacros
 * @type {Set<string>}
 */
const PANDOC_INTERNAL_MACROS = new Set([
  'pandocbounded',
  'pandocfootnotemark',
  'pandocfootnotetext',
]);

/**
 * `\newenvironment{envname}[n-args][default]{begin}{end}` as
 * `\newcommand{\envname}[n-args][default]{begin}` and
 * `\newcommand{\endenvname}{end}`.
 *
 * @see Text.Pandoc.Readers.LaTeX.Macro.macroDef
 * @type {Parser<undefined>}
 */
function environmentDef(ctx) {
  const env = newenvironment(ctx);
  if (env === FAIL) return FAIL;
  if (env !== null && macrosOn(ctx)) {
    const [name, begin, end] = env;
    insertMacro(ctx, [name, begin]);
    insertMacro(ctx, [`end${name}`, end]);
  }
  return undefined;
}

/**
 * A macro into the table: a global one into every group's, any other into
 * the innermost's.
 *
 * @see Text.Pandoc.Readers.LaTeX.Macro.insertMacro
 * @param {Context} ctx
 * @param {NamedMacro} pair
 */
function insertMacro(ctx, [name, macro]) {
  const { macros } = ctx.state.s;
  const set = (m) => new Map(m).set(name, macro);
  updateLaTeXState(ctx, {
    macros:
      macro.scope === 'GlobalScope'
        ? macros.map(set)
        : [set(macros[0]), ...macros.slice(1)],
  });
}

/**
 * The macro `name` in the innermost table.
 *
 * @see Text.Pandoc.Readers.LaTeX.Macro.lookupMacro
 * @param {Context} ctx
 * @param {string} name
 * @returns {Macro | undefined}
 */
const lookupMacro = (ctx, name) => ctx.state.s.macros[0].get(name);

/**
 * A macro of its fields, in the order of Pandoc's constructor.
 *
 * @see Text.Pandoc.TeX.Macro
 * @param {Macro['scope']} scope
 * @param {Macro['expansionPoint']} expansionPoint
 * @param {ArgSpec[]} argspecs
 * @param {Tok[] | null} optarg
 * @param {Tok[]} body
 * @returns {Macro}
 */
const makeMacro = (scope, expansionPoint, argspecs, optarg, body) => ({
  scope,
  expansionPoint,
  argspecs,
  optarg,
  body,
});

/**
 * A token made at `at`'s position.
 *
 * @see Text.Pandoc.TeX.Tok
 * @param {Position} at
 * @param {Tok['type']} type
 * @param {string} text
 * @param {string} [name] A control sequence's.
 * @returns {Tok}
 */
const tokAt = (at, type, text, name) =>
  // `name` comes with a control sequence alone.
  /** @type {Tok} */ ({
    type,
    text,
    ...(name !== undefined && { name }),
    ...(at.source !== undefined && { source: at.source }),
    line: at.line,
    column: at.column,
    start: at.start,
    end: at.end,
  });

/**
 * A control sequence made at `at`'s position.
 *
 * @see Text.Pandoc.TeX.Tok
 * @param {Position} at
 * @param {string} name
 * @param {string} [text] Its source, where a space ends it.
 * @returns {Tok}
 */
const ctrlSeqAt = (at, name, text = `\\${name}`) =>
  tokAt(at, 'CtrlSeq', text, name);

/**
 * A character the author may have made active.
 *
 * @see Text.Pandoc.Readers.LaTeX.Macro.characterDef
 * @type {Parser<Tok>}
 */
const activeChar = satisfyTok(
  (t) => t.type === 'Symbol' && !['{', '}', '\\'].includes(t.text),
);

/**
 * An active character, in braces or not.
 *
 * @see Text.Pandoc.Readers.LaTeX.Macro.characterDef
 * @type {Parser<Tok>}
 */
const activeName = alt(activeChar, (ctx) => {
  if (symbol('{')(ctx) === FAIL || spaces(ctx) === FAIL) return FAIL;
  if (activeChar(ctx) === FAIL || spaces(ctx) === FAIL) return FAIL;
  return symbol('}')(ctx);
});

/**
 * What follows each control sequence that can define an active character.
 *
 * @see Text.Pandoc.Readers.LaTeX.Macro.characterDef
 * @type {Map<string, Parser<Tok | Tok[]>>}
 */
const characterDefs = new Map([
  ...['def', 'gdef', 'edef', 'xdef'].map(
    /** @returns {[string, Parser<Tok | Tok[]>]} */ (name) => [
      name,
      (ctx) => {
        if (activeChar(ctx) === FAIL || paramText(ctx) === FAIL) return FAIL;
        return braced(ctx);
      },
    ],
  ),
  [
    'let',
    (ctx) => {
      if (activeChar(ctx) === FAIL || equalsSign(ctx) === FAIL) return FAIL;
      return sp(ctx) === FAIL ? FAIL : anyControlSeq(ctx);
    },
  ],
  ...['newcommand', 'renewcommand', 'providecommand'].map(
    /** @returns {[string, Parser<Tok | Tok[]>]} */ (name) => [
      name,
      (ctx) => {
        if (star(ctx) === FAIL || sp(ctx) === FAIL) return FAIL;
        if (activeName(ctx) === FAIL || numArgs(ctx) === FAIL) return FAIL;
        return optArg(ctx) === FAIL ? FAIL : braced(ctx);
      },
    ],
  ),
]);

/**
 * A definition of a character made active, `\def~{…}`: read and ignored, as
 * Pandoc tracks no category codes. Its body is braced, or `\let`'s a control
 * sequence, so that text such as `\newcommand.` is none.
 *
 * @see Text.Pandoc.Readers.LaTeX.Macro.characterDef
 * @type {Parser<NamedMacro[]>}
 */
const characterDef = attempt((ctx) => {
  if (optional(controlSeq('global'))(ctx) === FAIL) return FAIL;
  const cmd = anyControlSeq(ctx);
  const def = cmd === FAIL ? undefined : characterDefs.get(cmd.name);
  if (def === undefined) return FAIL;
  return withVerbatimMode(def)(ctx) === FAIL ? FAIL : [];
});

/**
 * The `=` that `\let` may have before its target.
 *
 * @see Text.Pandoc.Readers.LaTeX.Macro.letmacro
 * @type {Parser<undefined>}
 */
const equalsSign = optional(symbol('='));

/**
 * What `\let` copies: a control sequence or a character.
 *
 * @see Text.Pandoc.Readers.LaTeX.Macro.letmacro
 * @type {Parser<Tok>}
 */
const letTarget = alt(anyControlSeq, singleChar);

/**
 * `\let\name\target`: the target's macro, else the target itself. Read
 * verbatim, so a defined `\target` is not expanded first.
 *
 * @see Text.Pandoc.Readers.LaTeX.Macro.letmacro
 * @type {Parser<NamedMacro[]>}
 */
function letmacro(ctx) {
  if (controlSeq('let')(ctx) === FAIL) return FAIL;
  return withVerbatimMode(
    /** @returns {NamedMacro[] | typeof FAIL} */ (c) => {
      const cs = anyControlSeq(c);
      if (cs === FAIL || equalsSign(c) === FAIL || sp(c) === FAIL) return FAIL;
      const target = letTarget(c);
      if (target === FAIL) return FAIL;
      const m =
        target.type === 'CtrlSeq' ? lookupMacro(c, target.name) : undefined;
      return [
        [
          cs.name,
          m ?? makeMacro('GroupScope', 'ExpandWhenDefined', [], null, [target]),
        ],
      ];
    },
  )(ctx);
}

/**
 * `p`, its macros made global after `\global`.
 *
 * @see Text.Pandoc.Readers.LaTeX.Macro.checkGlobal
 * @param {Parser<NamedMacro[]>} p
 * @returns {Parser<NamedMacro[]>}
 */
function checkGlobal(p) {
  return alt(
    attempt((ctx) => {
      if (controlSeq('global')(ctx) === FAIL) return FAIL;
      const pairs = p(ctx);
      if (pairs === FAIL) return FAIL;
      return pairs.map(
        /** @returns {NamedMacro} */ ([n, m]) => [
          n,
          { ...m, scope: 'GlobalScope' },
        ],
      );
    }),
    p,
  );
}

/**
 * The name in `\def\name` and its kin, which may follow on the next line, as
 * in TeX; a line end after a control word is no parameter text.
 *
 * @see Text.Pandoc.Readers.LaTeX.Macro.macroName
 * @type {Parser<CtrlSeqTok>}
 */
function macroName(ctx) {
  if (sp(ctx) === FAIL) return FAIL;
  const t = anyControlSeq(ctx);
  if (t === FAIL) return FAIL;
  return isControlWord(t.name) && sp(ctx) === FAIL ? FAIL : t;
}

/**
 * Whether a control sequence's name is a word, `@` a letter in it: TeX skips
 * the spaces after.
 *
 * @see Text.Pandoc.Readers.LaTeX.Macro.isControlWord
 * @param {string} name
 * @returns {boolean}
 */
const isControlWord = (name) =>
  name !== '' && [...name].every((c) => isLetter(c) || c === '@');

/**
 * `\edef` or `\xdef`, as the scope it defines in.
 *
 * @see Text.Pandoc.Readers.LaTeX.Macro.edefmacro
 * @type {Parser<Macro['scope']>}
 */
const edefScope = alt(
  (ctx) => (controlSeq('edef')(ctx) === FAIL ? FAIL : 'GroupScope'),
  (ctx) => (controlSeq('xdef')(ctx) === FAIL ? FAIL : 'GlobalScope'),
);

/**
 * Every token left, macros expanded.
 *
 * @see Text.Pandoc.Readers.LaTeX.Macro.edefmacro
 * @type {Parser<Tok[]>}
 */
const allToks = many(anyTok);

/**
 * `\edef` or `\xdef`: the body's macros expanded where it is defined. Read
 * verbatim first, then expanded.
 *
 * @see Text.Pandoc.Readers.LaTeX.Macro.edefmacro
 * @type {Parser<NamedMacro[]>}
 */
function edefmacro(ctx) {
  const scope = edefScope(ctx);
  if (scope === FAIL) return FAIL;
  const def = withVerbatimMode(
    /** @returns {[string, Tok[]] | typeof FAIL} */ (c) => {
      const cs = macroName(c);
      if (cs === FAIL) return FAIL;
      const contents = bracedOrToken(c);
      return contents === FAIL ? FAIL : [cs.name, contents];
    },
  )(ctx);
  if (def === FAIL) return FAIL;
  const [name, contents] = def;
  const body = parseFromToks(allToks, contents)(ctx);
  if (body === FAIL) return FAIL;
  return [[name, makeMacro(scope, 'ExpandWhenDefined', [], null, body)]];
}

/**
 * `\def` or `\gdef`, as the scope it defines in.
 *
 * @see Text.Pandoc.Readers.LaTeX.Macro.defmacro
 * @type {Parser<Macro['scope']>}
 */
const defScope = alt(
  (ctx) => (controlSeq('def')(ctx) === FAIL ? FAIL : 'GroupScope'),
  (ctx) => (controlSeq('gdef')(ctx) === FAIL ? FAIL : 'GlobalScope'),
);

/**
 * A `\def`'s parameter text, any token but a brace a delimiter.
 *
 * @see Text.Pandoc.Readers.LaTeX.Macro.defmacro
 * @type {Parser<ArgSpec[]>}
 */
const paramText = many(alt(argspecArg, argspecPattern(true)));

/**
 * The brace that opens the body, next and not read.
 *
 * @see Text.Pandoc.Readers.LaTeX.Macro.defmacro
 * @type {Parser<Tok>}
 */
const bodyAhead = lookAhead(symbol('{'));

/**
 * A `\def`'s parameter text: any delimiters before a braced body, else symbols
 * and words only.
 *
 * @see Text.Pandoc.Readers.LaTeX.Macro.defmacro
 * @type {Parser<ArgSpec[]>}
 */
const argspecs = alt(
  attempt((/** @type {Context} */ ctx) => {
    const specs = paramText(ctx);
    return specs === FAIL || bodyAhead(ctx) === FAIL ? FAIL : specs;
  }),
  many(alt(argspecArg, argspecPattern(false))),
);

/**
 * Whether a spec is a pattern of nothing: once normalized, a comment alone is.
 *
 * @see Text.Pandoc.Readers.LaTeX.Macro.isEmptyPattern
 * @param {ArgSpec} spec
 * @returns {boolean}
 */
const isEmptyPattern = (spec) =>
  spec.kind === 'Pattern' && spec.toks.length === 0;

/**
 * `\def` or `\gdef`: read verbatim, its macros expanded where it is used.
 *
 * @see Text.Pandoc.Readers.LaTeX.Macro.defmacro
 * @type {Parser<NamedMacro[]>}
 */
function defmacro(ctx) {
  const scope = defScope(ctx);
  if (scope === FAIL) return FAIL;
  return withVerbatimMode(
    /** @returns {NamedMacro[] | typeof FAIL} */ (c) => {
      const cs = macroName(c);
      if (cs === FAIL) return FAIL;
      const read = argspecs(c);
      if (read === FAIL) return FAIL;
      const specs = read.filter((spec) => !isEmptyPattern(spec));
      const contents = bracedOrToken(c);
      if (contents === FAIL) return FAIL;
      return [
        [cs.name, makeMacro(scope, 'ExpandWhenUsed', specs, null, contents)],
      ];
    },
  )(ctx);
}

/**
 * `\newif\iffoo`: `\iffoo` as `\iffalse`, `\footrue` defining it
 * `\iftrue`, `\foofalse` defining it `\iffalse`.
 *
 * @see Text.Pandoc.Readers.LaTeX.Macro.newif
 * @type {Parser<NamedMacro[]>}
 */
const newif = attempt((ctx) => {
  if (controlSeq('newif')(ctx) === FAIL) return FAIL;
  return withVerbatimMode(
    /** @returns {NamedMacro[] | typeof FAIL} */ (c) => {
      const pos = anyControlSeq(c);
      if (pos === FAIL || !pos.name.startsWith('if')) return FAIL;
      const { name } = pos;
      const base = [...name].slice(2).join('');
      const define = (value) =>
        makeMacro('GroupScope', 'ExpandWhenUsed', [], null, [
          ctrlSeqAt(pos, 'def'),
          ctrlSeqAt(pos, name),
          tokAt(pos, 'Symbol', '{'),
          ctrlSeqAt(pos, value),
          tokAt(pos, 'Symbol', '}'),
        ]);
      return [
        [
          name,
          makeMacro('GroupScope', 'ExpandWhenUsed', [], null, [
            ctrlSeqAt(pos, 'iffalse'),
          ]),
        ],
        [`${base}true`, define('iftrue')],
        [`${base}false`, define('iffalse')],
      ];
    },
  )(ctx);
});

/**
 * A parameter's token, `#1`.
 *
 * @see Text.Pandoc.Readers.LaTeX.Macro.argspecArg
 * @type {Parser<ArgTok>}
 */
const argTok = satisfyTok(isArgTok);

/**
 * A parameter, `#1`, in a `\def`'s parameter text.
 *
 * @see Text.Pandoc.Readers.LaTeX.Macro.argspecArg
 * @type {Parser<ArgSpec>}
 */
function argspecArg(ctx) {
  const t = argTok(ctx);
  return t === FAIL ? FAIL : { kind: 'ArgNum', num: t.arg };
}

/**
 * Delimiters in a `\def`'s parameter text: symbols and words, or with `full`,
 * any token but a brace, as in TeX, spaces and control sequences too. It
 * goes on to the next line after a comment only, so a definition with no
 * braced body, `\def\foo\bar`, takes no lines after it.
 *
 * @see Text.Pandoc.Readers.LaTeX.Macro.argspecPattern
 * @param {boolean} full
 * @returns {Parser<ArgSpec>}
 */
function argspecPattern(full) {
  const delimTok = satisfyTok(({ type, text }) => {
    if (type === 'Symbol') return !['{', '\\', '}'].includes(text);
    if (type === 'Word') return true;
    return full && ['Spaces', 'Comment', 'CtrlSeq'].includes(type);
  });
  const lineEnd = option(
    null,
    satisfyTok((t) => t.type === 'Newline'),
  );
  const delimToks = many1((/** @type {Context} */ ctx) => {
    const t = delimTok(ctx);
    if (t === FAIL || t.type !== 'Comment') return t === FAIL ? FAIL : [t];
    const eol = lineEnd(ctx);
    if (eol === FAIL) return FAIL;
    return eol === null ? [t] : [t, eol];
  });
  return (ctx) => {
    const toks = delimToks(ctx);
    if (toks === FAIL) return FAIL;
    return { kind: 'Pattern', toks: normalizeDelims(toks.flat()) };
  };
}

/**
 * Delimiters, their white space as TeX takes it: a run of it one space, that
 * after a control word none, nor a comment with its line end.
 *
 * @see Text.Pandoc.Readers.LaTeX.Macro.argspecPattern
 * @param {Tok[]} ts
 * @returns {Tok[]}
 */
function normalizeDelims(ts) {
  const isWhite = (t) => t?.type === 'Spaces' || t?.type === 'Newline';
  /** @type {Tok[]} */
  const out = [];
  for (let k = 0; k < ts.length; ) {
    const t = ts[k++];
    if (t.type === 'Comment') {
      if (ts[k]?.type !== 'Newline') continue;
      k++;
      while (ts[k]?.type === 'Spaces') k++;
      continue;
    }
    const white = isWhite(t);
    out.push(white ? { ...t, type: 'Spaces', text: ' ' } : t);
    if (white || (t.type === 'CtrlSeq' && isControlWord(t.name))) {
      while (isWhite(ts[k])) k++;
    }
  }
  return out;
}

/**
 * `\newcommand` or one of its kin.
 *
 * @see Text.Pandoc.Readers.LaTeX.Macro.newcommand
 * @type {Parser<CtrlSeqTok>}
 */
const newcommandSeq = alt(
  controlSeq('newcommand'),
  controlSeq('renewcommand'),
  controlSeq('providecommand'),
  controlSeq('algnewcommand'),
  controlSeq('algrenewcommand'),
  controlSeq('DeclareMathOperator'),
  controlSeq('DeclareRobustCommand'),
);

/**
 * The `*` a definition may have, of no effect here.
 *
 * @see Text.Pandoc.Readers.LaTeX.Macro.newcommand
 * @see Text.Pandoc.Readers.LaTeX.Macro.newenvironment
 * @see Text.Pandoc.Readers.LaTeX.Macro.characterDef
 * @type {Parser<undefined>}
 */
const star = optional(symbol('*'));

/**
 * `p` in braces, spaces allowed inside them.
 *
 * @see Text.Pandoc.Readers.LaTeX.Macro.bracedName
 * @see Text.Pandoc.Readers.LaTeX.Macro.newDocumentCommand
 * @template T
 * @param {Parser<T>} p
 * @returns {Parser<T>}
 */
const inNameBraces = (p) => (ctx) => {
  if (symbol('{')(ctx) === FAIL || spaces(ctx) === FAIL) return FAIL;
  const x = p(ctx);
  if (x === FAIL || spaces(ctx) === FAIL || symbol('}')(ctx) === FAIL) {
    return FAIL;
  }
  return x;
};

/**
 * The control sequence an xparse definition or a copy names, in braces or not.
 *
 * @see Text.Pandoc.Readers.LaTeX.Macro.newDocumentCommand
 * @see Text.Pandoc.Readers.LaTeX.Macro.commandCopy
 * @type {Parser<CtrlSeqTok>}
 */
const commandName = alt(anyControlSeq, inNameBraces(anyControlSeq));

/**
 * A token that can follow the name in its braces.
 *
 * @see Text.Pandoc.Readers.LaTeX.Macro.bracedName
 * @type {Parser<Tok>}
 */
const nameTok = satisfyTok(
  (t) =>
    t.type !== 'Spaces' &&
    t.type !== 'Newline' &&
    t.text !== '{' &&
    t.text !== '}',
);

/**
 * The tokens after the name in its braces, spaces dropped.
 *
 * @see Text.Pandoc.Readers.LaTeX.Macro.bracedName
 * @type {Parser<Tok[]>}
 */
const moreNameToks = many(
  attempt((ctx) => (spaces(ctx) === FAIL ? FAIL : nameTok(ctx))),
);

/**
 * The name in `\newcommand{\foo}`, in braces more than once or not, and the
 * tokens after it in them.
 *
 * @see Text.Pandoc.Readers.LaTeX.Macro.bracedName
 * @type {Parser<[CtrlSeqTok, Tok[]]>}
 */
const bracedName = inNameBraces(
  alt(
    (ctx) => bracedName(ctx),
    /** @type {Parser<[CtrlSeqTok, Tok[]]>} */ (ctx) => {
      const cs = anyControlSeq(ctx);
      if (cs === FAIL) return FAIL;
      const extra = moreNameToks(ctx);
      return extra === FAIL ? FAIL : [cs, extra];
    },
  ),
);

/**
 * The number in tokens `[n]`; `FAIL` for any others.
 *
 * @see Text.Pandoc.Readers.LaTeX.Macro.bracketedNumIn
 * @param {Tok[]} ts
 * @returns {number | typeof FAIL}
 */
function bracketedNumIn(ts) {
  const [open, n, close] = ts;
  if (ts.length !== 3 || open.text !== '[' || close.text !== ']') return FAIL;
  if (n.type !== 'Word' || safeReadInt(n.text) === null) return FAIL;
  return argCount(n.text);
}

/**
 * A definition's `[n]`: its number of arguments, 0 where there is none.
 *
 * @see Text.Pandoc.Readers.LaTeX.Macro.newcommand
 * @see Text.Pandoc.Readers.LaTeX.Macro.newenvironment
 * @type {Parser<number>}
 */
const numArgs = option(0, attempt(bracketedNum));

/**
 * A definition's `[default]`, which makes its first argument optional.
 *
 * @see Text.Pandoc.Readers.LaTeX.Macro.newcommand
 * @see Text.Pandoc.Readers.LaTeX.Macro.newenvironment
 * @type {Parser<Tok[] | null>}
 */
const optArg = option(null, attempt(bracketedToks));

/**
 * Arguments 1 to `n`.
 *
 * @see Text.Pandoc.Readers.LaTeX.Macro.newcommand
 * @see Text.Pandoc.Readers.LaTeX.Macro.newenvironment
 * @param {number} n
 * @returns {ArgSpec[]}
 */
const numbered = (n) =>
  Array.from({ length: n }, (_, k) => ({ kind: 'ArgNum', num: k + 1 }));

/**
 * `\newcommand` and its kin: read verbatim, its macros expanded where it
 * is used; an existing macro kept unless renewed, and logged unless
 * provided.
 *
 * @see Text.Pandoc.Readers.LaTeX.Macro.newcommand
 * @type {Parser<NamedMacro[]>}
 */
function newcommand(ctx) {
  const pos = newcommandSeq(ctx);
  if (pos === FAIL) return FAIL;
  // algpseudocode's `\algnewcommand` is `\newcommand`.
  const mtype = pos.name.replace(/^alg/, '');
  return withVerbatimMode(
    /** @returns {NamedMacro[] | typeof FAIL} */ (c) => {
      if (star(c) === FAIL || sp(c) === FAIL) return FAIL;
      const named = alt(
        /** @type {Parser<[CtrlSeqTok, Tok[]]>} */ (d) => {
          const t = anyControlSeq(d);
          return t === FAIL ? FAIL : [t, []];
        },
        bracedName,
      )(c);
      if (named === FAIL) return FAIL;
      const [cs, extra] = named;
      // Tokens after the name, `\DeclareMathOperator{\Pol2}`, delimit what
      // `\DeclareRobustCommand` defines; `\newcommand` reads `[n]` there.
      const delimited =
        extra.length > 0 &&
        (mtype === 'DeclareMathOperator' || mtype === 'DeclareRobustCommand');
      const numargs =
        extra.length === 0 || delimited ? numArgs(c) : bracketedNumIn(extra);
      if (numargs === FAIL) return FAIL;
      const optarg = optArg(c);
      if (optarg === FAIL || sp(c) === FAIL) return FAIL;
      const contents = bracedOrToken(c);
      if (contents === FAIL) return FAIL;
      const body =
        mtype === 'DeclareMathOperator'
          ? [
              ctrlSeqAt(pos, 'mathop'),
              tokAt(pos, 'Symbol', '{'),
              ctrlSeqAt(pos, 'mathrm'),
              tokAt(pos, 'Symbol', '{'),
              ...contents,
              tokAt(pos, 'Symbol', '}'),
              tokAt(pos, 'Symbol', '}'),
            ]
          : contents;
      const m = makeMacro(
        'GroupScope',
        'ExpandWhenUsed',
        [
          ...(delimited
            ? [/** @type {ArgSpec} */ ({ kind: 'Pattern', toks: extra })]
            : []),
          ...numbered(numargs),
        ],
        optarg,
        body,
      );
      if (lookupMacro(c, cs.name) === undefined) return [[cs.name, m]];
      if (mtype === 'renewcommand') return [[cs.name, m]];
      if (mtype !== 'providecommand') {
        const fields = { name: cs.text };
        report(
          c,
          message('MacroAlreadyDefined', pos.start, c.state.at, fields),
        );
      }
      return [];
    },
  )(ctx);
}

/**
 * What a definition of `name` gives where a macro of that name exists: nothing
 * for `\Provide…`, nothing and a log for `\New…`, else `result` for `\Renew…`
 * and `\Declare…`. Where none does, `result`.
 *
 * @see Text.Pandoc.Readers.LaTeX.Macro.newDocumentCommand
 * @see Text.Pandoc.Readers.LaTeX.Macro.newDocumentEnvironment
 * @see Text.Pandoc.Readers.LaTeX.Macro.commandCopy
 * @see Text.Pandoc.Readers.LaTeX.Macro.environmentCopy
 * @param {Context} ctx
 * @param {Tok} pos The defining control sequence, where the log points.
 * @param {string} mtype Its name.
 * @param {string} name
 * @param {NamedMacro[]} result
 * @param {{name: string}} fields The log's: the name as Pandoc reports it.
 * @returns {NamedMacro[]}
 */
function redefine(ctx, pos, mtype, name, result, fields) {
  if (lookupMacro(ctx, name) === undefined) return result;
  if (mtype.startsWith('Provide')) return [];
  if (mtype.startsWith('New')) {
    report(
      ctx,
      message('MacroAlreadyDefined', pos.start, ctx.state.at, fields),
    );
    return [];
  }
  return result;
}

/**
 * A control sequence of any of `names`.
 *
 * @see Text.Pandoc.Readers.LaTeX.Macro.newDocumentCommand
 * @see Text.Pandoc.Readers.LaTeX.Macro.newDocumentEnvironment
 * @see Text.Pandoc.Readers.LaTeX.Macro.commandCopy
 * @see Text.Pandoc.Readers.LaTeX.Macro.environmentCopy
 * @param {string[]} names
 * @returns {Parser<CtrlSeqTok>}
 */
const seqOf = (names) => alt(...names.map(controlSeq));

/**
 * `\NewDocumentCommand` or one of its kin.
 *
 * @see Text.Pandoc.Readers.LaTeX.Macro.newDocumentCommand
 * @type {Parser<CtrlSeqTok>}
 */
const documentCommandSeq = seqOf(
  ['', 'Expandable'].flatMap((x) =>
    ['New', 'Renew', 'Provide', 'Declare'].map(
      (y) => `${y}${x}DocumentCommand`,
    ),
  ),
);

/**
 * `commandName` after any space.
 *
 * @see Text.Pandoc.Readers.LaTeX.Macro.newDocumentCommand
 * @see Text.Pandoc.Readers.LaTeX.Macro.commandCopy
 * @type {Parser<CtrlSeqTok>}
 */
const spacedCommandName = (ctx) => (sp(ctx) === FAIL ? FAIL : commandName(ctx));

/**
 * `\NewDocumentCommand\cmd{argspec}{body}` and its kin, with xparse's
 * argument specifiers.
 *
 * @see Text.Pandoc.Readers.LaTeX.Macro.newDocumentCommand
 * @type {Parser<NamedMacro[]>}
 */
const newDocumentCommand = attempt((ctx) => {
  const pos = documentCommandSeq(ctx);
  if (pos === FAIL) return FAIL;
  return withVerbatimMode((c) => {
    const cs = spacedCommandName(c);
    if (cs === FAIL || sp(c) === FAIL) return FAIL;
    const specs = xparseArgSpecs(false)(c);
    if (specs === FAIL || sp(c) === FAIL) return FAIL;
    const contents = bracedOrToken(c);
    if (contents === FAIL) return FAIL;
    const m = makeMacro(
      'GroupScope',
      'ExpandWhenUsed',
      specs[0],
      null,
      contents,
    );
    return redefine(c, pos, pos.name, cs.name, [[cs.name, m]], {
      name: cs.text,
    });
  })(ctx);
});

/**
 * `\NewDocumentEnvironment` or one of its kin.
 *
 * @see Text.Pandoc.Readers.LaTeX.Macro.newDocumentEnvironment
 * @type {Parser<CtrlSeqTok>}
 */
const documentEnvironmentSeq = seqOf(
  ['New', 'Renew', 'Provide', 'Declare'].map((y) => `${y}DocumentEnvironment`),
);

/**
 * An environment's begin or end code, after any space.
 *
 * @see Text.Pandoc.Readers.LaTeX.Macro.newDocumentEnvironment
 * @see Text.Pandoc.Readers.LaTeX.Macro.newenvironment
 * @type {Parser<Tok[]>}
 */
const spacedBracedOrToken = (ctx) =>
  sp(ctx) === FAIL ? FAIL : bracedOrToken(ctx);

/**
 * `\NewDocumentEnvironment{name}{argspec}{begin}{end}` and its kin, with
 * xparse's argument specifiers, the arguments in the end code too: the
 * begin defines a macro of the end, its arguments in place, which the end
 * expands; in a group, so environments nest. A `b` argument, the body,
 * reads to `\end{name}`, begin and end one macro.
 *
 * @see Text.Pandoc.Readers.LaTeX.Macro.newDocumentEnvironment
 * @type {Parser<NamedMacro[]>}
 */
const newDocumentEnvironment = attempt((ctx) => {
  const pos = documentEnvironmentSeq(ctx);
  if (pos === FAIL) return FAIL;
  return withVerbatimMode((c) => {
    const nameToks = braced(c);
    if (nameToks === FAIL || sp(c) === FAIL) return FAIL;
    const name = strip(untokenize(nameToks));
    const specs = xparseArgSpecs(true)(c);
    if (specs === FAIL) return FAIL;
    const [argspecs, usesBody] = specs;
    const begin = spacedBracedOrToken(c);
    if (begin === FAIL) return FAIL;
    const end = spacedBracedOrToken(c);
    if (end === FAIL) return FAIL;
    const bg = ctrlSeqAt(pos, 'bgroup', '\\bgroup ');
    const eg = ctrlSeqAt(pos, 'egroup', '\\egroup ');
    const helperName = `pandocxparseenvend${letterize(name)}`;
    const helper = ctrlSeqAt(pos, helperName, `\\${helperName} `);
    const defHelper = [
      ctrlSeqAt(pos, 'def'),
      helper,
      tokAt(pos, 'Symbol', '{'),
      ...end,
      tokAt(pos, 'Symbol', '}'),
    ];
    const macro = (specs_, body) =>
      makeMacro('GroupScope', 'ExpandWhenUsed', specs_, null, body);
    /** @type {NamedMacro[]} */
    const result = usesBody
      ? [
          [
            name,
            macro(
              [
                ...argspecs,
                { kind: 'Pattern', toks: toksAt(pos, `\\end{${name}}`) },
              ],
              [bg, ...defHelper, ...begin, helper, eg],
            ),
          ],
        ]
      : [
          [name, macro(argspecs, [bg, ...defHelper, ...begin])],
          [`end${name}`, macro([], [helper, eg])],
        ];
    return redefine(c, pos, pos.name, name, result, { name });
  })(ctx);
});

/**
 * `\NewCommandCopy` or one of its kin.
 *
 * @see Text.Pandoc.Readers.LaTeX.Macro.commandCopy
 * @type {Parser<CtrlSeqTok>}
 */
const commandCopySeq = seqOf(
  ['New', 'Renew', 'Declare'].map((y) => `${y}CommandCopy`),
);

/**
 * `\NewCommandCopy\new\old` and its kin: as `\let`, of control sequences
 * only.
 *
 * @see Text.Pandoc.Readers.LaTeX.Macro.commandCopy
 * @type {Parser<NamedMacro[]>}
 */
const commandCopy = attempt((ctx) => {
  const pos = commandCopySeq(ctx);
  if (pos === FAIL) return FAIL;
  return withVerbatimMode((c) => {
    const cs = spacedCommandName(c);
    if (cs === FAIL || sp(c) === FAIL) return FAIL;
    const target = anyControlSeq(c);
    if (target === FAIL) return FAIL;
    const m =
      lookupMacro(c, target.name) ??
      makeMacro('GroupScope', 'ExpandWhenDefined', [], null, [target]);
    return redefine(c, pos, pos.name, cs.name, [[cs.name, m]], {
      name: cs.text,
    });
  })(ctx);
});

/**
 * `\NewEnvironmentCopy` or one of its kin.
 *
 * @see Text.Pandoc.Readers.LaTeX.Macro.environmentCopy
 * @type {Parser<CtrlSeqTok>}
 */
const environmentCopySeq = seqOf(
  ['New', 'Renew', 'Declare'].map((y) => `${y}EnvironmentCopy`),
);

/**
 * The text in braces, an environment's name.
 *
 * @see Text.Pandoc.Readers.LaTeX.Macro.environmentCopy
 * @type {Parser<string>}
 */
const bracedText = (ctx) => {
  const ts = braced(ctx);
  return ts === FAIL ? FAIL : untokenize(ts);
};

/**
 * `\NewEnvironmentCopy{new}{old}` and its kin: the begin and end macros
 * copied; where the old is no macro, `\begin{old}` and `\end{old}`.
 *
 * @see Text.Pandoc.Readers.LaTeX.Macro.environmentCopy
 * @type {Parser<NamedMacro[]>}
 */
const environmentCopy = attempt((ctx) => {
  const pos = environmentCopySeq(ctx);
  if (pos === FAIL) return FAIL;
  return withVerbatimMode((c) => {
    const name = bracedText(c);
    if (name === FAIL) return FAIL;
    const target = bracedText(c);
    if (target === FAIL) return FAIL;
    /** @returns {NamedMacro} */
    const copyOne = (to, from, fallback) => [
      to,
      lookupMacro(c, from) ??
        makeMacro(
          'GroupScope',
          'ExpandWhenUsed',
          [],
          null,
          toksAt(pos, fallback),
        ),
    ];
    const result = [
      copyOne(name, target, `\\begin{${target}}`),
      copyOne(`end${name}`, `end${target}`, `\\end{${target}}`),
    ];
    return redefine(c, pos, pos.name, name, result, { name });
  })(ctx);
});

/**
 * `text`'s tokens, Pandoc's positions counted from `at`'s; their spans empty,
 * as the source does not hold them.
 *
 * @see Text.Pandoc.Readers.LaTeX.Parsing.tokenize
 * @param {Position} at
 * @param {string} text
 * @returns {Tok[]}
 */
const toksAt = (at, text) =>
  [...tokenize(text, 0, at)].map((t) => ({
    ...t,
    start: at.start,
    end: at.start,
  }));

/**
 * A text in letters only, to name a control sequence that survives being
 * tokenized again: any other character `x` and its code, digits as `a`
 * to `j`.
 *
 * @see Text.Pandoc.Readers.LaTeX.Macro.letterize
 * @param {string} t
 * @returns {string}
 */
function letterize(t) {
  const letter = (d) => String.fromCharCode(d.charCodeAt(0) + 49);
  let out = '';
  for (const c of t) {
    out += isLetter(c)
      ? c
      : `x${[...String(c.codePointAt(0))].map(letter).join('')}`;
  }
  return out;
}

/**
 * A braced xparse argument specification, `{s O{default} m}`: its specs,
 * and whether it ends in a body, `b` or `c`, which only an environment's
 * may (`allowBody`).
 *
 * @see Text.Pandoc.Readers.LaTeX.Macro.xparseArgSpecs
 * @param {boolean} allowBody
 * @returns {Parser<[ArgSpec[], boolean]>}
 */
const xparseArgSpecs = (allowBody) => (ctx) => {
  if (symbol('{')(ctx) === FAIL) return FAIL;
  const specs = [];
  for (let n = 1; ; ) {
    if (spaces(ctx) === FAIL) return FAIL;
    if (symbol('}')(ctx) !== FAIL) return [specs, false];
    const r = xparseArgSpec(allowBody, n)(ctx);
    if (r === FAIL) return FAIL;
    const [spec, isBody] = r;
    specs.push(spec);
    if (isBody) {
      if (spaces(ctx) === FAIL || symbol('}')(ctx) === FAIL) return FAIL;
      return [specs, true];
    }
    n += numslots(spec);
  }
};

/**
 * How many arguments a spec binds: an embellishment one for each of its tokens.
 *
 * @see Text.Pandoc.Readers.LaTeX.Macro.xparseArgSpecs
 * @param {ArgSpec} spec
 * @returns {number}
 */
const numslots = (spec) =>
  spec.kind === 'EmbellishArg'
    ? spec.embs.length
    : spec.kind === 'ProcessedArg'
      ? numslots(spec.spec)
      : 1;

/**
 * A token given to a specifier, a delimiter or a flag, after any space.
 *
 * @see Text.Pandoc.Readers.LaTeX.Macro.xparseArgSpec
 * @type {Parser<Tok>}
 */
const specTok = (ctx) => (spaces(ctx) === FAIL ? FAIL : singleChar(ctx));

/**
 * The tokens that name embellishments: all but space and comments.
 *
 * @see Text.Pandoc.Readers.LaTeX.Macro.xparseArgSpec
 * @param {Tok[]} ts
 * @returns {Tok[]}
 */
const embTokens = (ts) =>
  ts.filter((t) => !['Spaces', 'Newline', 'Comment'].includes(t.type));

/**
 * Tokens in braces, after any space.
 *
 * @see Text.Pandoc.Readers.LaTeX.Macro.xparseArgSpec
 * @type {Parser<Tok[]>}
 */
const spacedBraced = (ctx) => (spaces(ctx) === FAIL ? FAIL : braced(ctx));

/**
 * An `E` specifier's defaults, each in braces, in one more pair.
 *
 * @see Text.Pandoc.Readers.LaTeX.Macro.xparseArgSpec
 * @type {Parser<Tok[][]>}
 */
const embDefaults = (ctx) => {
  if (symbol('{')(ctx) === FAIL) return FAIL;
  const ds = many(attempt(spacedBraced))(ctx);
  if (ds === FAIL || spaces(ctx) === FAIL || symbol('}')(ctx) === FAIL) {
    return FAIL;
  }
  return ds;
};

/**
 * One xparse argument specifier, the `n`th argument, with its modifiers:
 * the spec, and whether it is a body.
 *
 * @see Text.Pandoc.Readers.LaTeX.Macro.xparseArgSpec
 * @param {boolean} allowBody
 * @param {number} n
 * @returns {Parser<[ArgSpec, boolean]>}
 */
const xparseArgSpec = (allowBody, n) => (ctx) => {
  // `!` turns off the spaces skipped before an optional argument, and the
  // trimming of a body.
  let noBang = true;
  const procs = [];
  for (;;) {
    const t = singleChar(ctx);
    if (t === FAIL) return FAIL;
    /** @returns {[ArgSpec, boolean]} */
    const plain = (/** @type {ArgSpec} */ spec) =>
      procs.length === 0
        ? [spec, false]
        : [{ kind: 'ProcessedArg', procs, spec }, false];
    const delim = (open, close, dflt) =>
      plain({ kind: 'DelimArg', skipSp: noBang, open, close, dflt });
    const delimSpec = (withDefault) => {
      const open = specTok(ctx);
      if (open === FAIL) return FAIL;
      const close = specTok(ctx);
      if (close === FAIL) return FAIL;
      const dflt = withDefault ? spacedBraced(ctx) : null;
      return dflt === FAIL ? FAIL : delim(open, close, dflt);
    };
    const bracket = (text) => setposTok(t, text);
    switch (t.text) {
      case '+': // "long": no difference
        break;
      case '!':
        noBang = false;
        break;
      case '=': // a key-value interface for the argument: not modeled
        if (spacedBraced(ctx) === FAIL) return FAIL;
        break;
      case '>': {
        const proc = spacedBraced(ctx);
        if (proc === FAIL) return FAIL;
        procs.push(proc);
        break;
      }
      case 'm':
        return plain({ kind: 'ArgNum', num: n });
      case 'o':
        return delim(bracket('['), bracket(']'), null);
      case 'O': {
        const dflt = spacedBraced(ctx);
        return dflt === FAIL ? FAIL : delim(bracket('['), bracket(']'), dflt);
      }
      case 's':
        return plain({ kind: 'BoolArg', skipSp: noBang, tok: bracket('*') });
      case 't': {
        const tok = specTok(ctx);
        return tok === FAIL
          ? FAIL
          : plain({ kind: 'BoolArg', skipSp: noBang, tok });
      }
      case 'd':
      case 'r':
        return delimSpec(false);
      case 'D':
      case 'R':
        return delimSpec(true);
      case 'v':
        return plain({ kind: 'VerbArg' });
      case 'e':
      case 'E': {
        const embtoks = spacedBraced(ctx);
        if (embtoks === FAIL) return FAIL;
        /** @type {Tok[][] | typeof FAIL} */
        let defaults = [];
        if (t.text === 'E') {
          if (spaces(ctx) === FAIL) return FAIL;
          defaults = embDefaults(ctx);
          if (defaults === FAIL) return FAIL;
        }
        const embs = embTokens(embtoks).map(
          /** @returns {[Tok, Tok[] | null]} */ (e, k) => [
            e,
            defaults[k] ?? null,
          ],
        );
        return plain({ kind: 'EmbellishArg', embs });
      }
      case 'b':
      case 'c':
        if (!allowBody) return FAIL;
        // Processors do not apply to a body.
        return [
          {
            kind: t.text === 'b' ? 'BodyArg' : 'VerbBodyArg',
            trim: noBang,
            num: n,
          },
          true,
        ];
      default:
        return FAIL; // an xparse specifier not supported
    }
    if (spaces(ctx) === FAIL) return FAIL;
  }
};

/**
 * A symbol at a token's position.
 *
 * @see Text.Pandoc.Readers.LaTeX.Macro.xparseArgSpec
 * @param {Tok} at
 * @param {string} text
 * @returns {Tok}
 */
const setposTok = (at, text) => tokAt(at, 'Symbol', text);

/**
 * Any definition but `\newenvironment` and its kin: the macros it makes, none
 * where it is ignored.
 *
 * @see Text.Pandoc.Readers.LaTeX.Macro.macroDef
 * @type {Parser<NamedMacro[]>}
 */
const commandDefs = alt(
  characterDef,
  newcommand,
  newDocumentCommand,
  newDocumentEnvironment,
  commandCopy,
  environmentCopy,
  checkGlobal(alt(letmacro, edefmacro, defmacro, newif)),
);

/**
 * `\newenvironment` or one of its kin.
 *
 * @see Text.Pandoc.Readers.LaTeX.Macro.newenvironment
 * @type {Parser<CtrlSeqTok>}
 */
const newenvironmentSeq = alt(
  controlSeq('newenvironment'),
  controlSeq('renewenvironment'),
  controlSeq('provideenvironment'),
);

/**
 * `\newenvironment` and its kin: the environment's name, and its begin
 * and end as macros, in a group so macros defined inside it end with it;
 * null where it exists and is not renewed.
 *
 * @see Text.Pandoc.Readers.LaTeX.Macro.newenvironment
 * @type {Parser<[string, Macro, Macro] | null>}
 */
function newenvironment(ctx) {
  // Pandoc's `getPosition`: where the next token starts.
  const { line, column, at } = ctx.state;
  const seq = newenvironmentSeq(ctx);
  if (seq === FAIL) return FAIL;
  const pos = { line, column, start: at, end: at };
  const mtype = seq.name;
  return withVerbatimMode((c) => {
    if (star(c) === FAIL) return FAIL;
    const nameToks = braced(c);
    if (nameToks === FAIL) return FAIL;
    const name = untokenize(nameToks);
    const numargs = numArgs(c);
    if (numargs === FAIL) return FAIL;
    const optarg = optArg(c);
    if (optarg === FAIL) return FAIL;
    const startcontents = spacedBracedOrToken(c);
    if (startcontents === FAIL) return FAIL;
    const endcontents = spacedBracedOrToken(c);
    if (endcontents === FAIL) return FAIL;
    const bg = ctrlSeqAt(pos, 'bgroup', '\\bgroup ');
    const eg = ctrlSeqAt(pos, 'egroup', '\\egroup ');
    /** @type {[string, Macro, Macro]} */
    const result = [
      name,
      makeMacro('GroupScope', 'ExpandWhenUsed', numbered(numargs), optarg, [
        bg,
        ...startcontents,
      ]),
      makeMacro('GroupScope', 'ExpandWhenUsed', [], null, [...endcontents, eg]),
    ];
    if (lookupMacro(c, name) === undefined) return result;
    if (mtype === 'renewenvironment') return result;
    if (mtype !== 'provideenvironment') {
      report(c, message('MacroAlreadyDefined', at, c.state.at, { name }));
    }
    return null;
  })(ctx);
}

/**
 * A bracketed number of arguments; 0 where it is no number.
 *
 * @see Text.Pandoc.Readers.LaTeX.Macro.bracketedNum
 * @type {Parser<number>}
 */
function bracketedNum(ctx) {
  const toks = bracketedToks(ctx);
  return toks === FAIL ? FAIL : argCount(untokenize(toks));
}

// Arguments past this many are never read: no input holds them all.
const MAX_ARGS = 1 << 16;

/**
 * The number of arguments `s` gives: 0 where it is no number, or a negative
 * one, which reads none either.
 *
 * @see Text.Pandoc.Readers.LaTeX.Macro.bracketedNum
 * @param {string} s
 * @returns {number}
 */
const argCount = (s) => Math.min(Math.max(safeReadInt(s) ?? 0, 0), MAX_ARGS);
