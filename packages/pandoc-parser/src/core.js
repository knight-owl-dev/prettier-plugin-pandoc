// Parsec's combinators, with Parsec's semantics, as the port of Pandoc's
// reader composes them.
//
// Ported from parsec's `Text.Parsec.Prim` and `Text.Parsec.Combinator`.
//
// A parser is a function of one context per parse, `{text, pos, state}`: it
// returns its value and moves `pos` past what it read, or returns `FAIL`. A
// failure that moved `pos` consumed input, and `alt` tries nothing after it;
// `attempt` — Parsec's `try` — puts `pos` and `state` back. Haskell's `do`
// is plain JS: `const x = p(ctx); if (x === FAIL) return FAIL;`.
//
// V8 makes no tail calls, so repetition loops. `state` is never mutated in
// place, only replaced, so a choice point restores it by reference. Parsec's
// error messages are left out: Pandoc's reader never fails a document.

/** The one value a failed parser returns. */
export const FAIL = Symbol('FAIL');

/**
 * One parse: what it reads, where it is and its state.
 *
 * @see Text.Parsec.Prim.State
 * @typedef {object} Context
 * @property {string} text
 * @property {number} pos An offset into `text`, in UTF-16 code units.
 * @property {import('./parsing/state.js').ParserState} state Parsec's user
 *   state.
 * @property {number} [depth] How deep in text parsed again `text` is: what
 *   Parsec's source name tells apart, a chunk's being its parent's and
 *   `_chunk`.
 * @property {[string, unknown[]][]} [notesDefined] The notes a read of
 *   extracted text defined, for `parseFromString` to map out.
 * @property {import('./logging.js').LogMessage[]} [log] What a Markdown read
 *   reports.
 * @property {import('./markdown/references.js').References} [references] What a
 *   Markdown read's references resolve against.
 */

/**
 * What a combinator needs of a parse: LaTeX's reads tokens, not text.
 *
 * @see Text.Parsec.Prim.State
 * @typedef {{pos: number, state: unknown}} Cursor
 */

/**
 * A parser: its value, or `FAIL`; `ctx` is moved past what it read.
 *
 * @see Text.Parsec.Prim.ParsecT
 * @template T
 * @template {Cursor} [C=Context]
 * @typedef {(ctx: C) => T | typeof FAIL} Parser
 */

/**
 * Run `p` on `text` from its start.
 *
 * @see Text.Parsec.Prim.runParser
 * @template T
 * @param {Parser<T>} p
 * @param {string} text
 * @param {unknown} [state] The state `p` reads, if it reads any.
 * @returns {{value: T | typeof FAIL, pos: number, state: unknown}} On a
 *   failure, `pos` where it stopped: past 0 if it consumed.
 */
export function parse(p, text, state) {
  const ctx = /** @type {Context} */ ({ text, pos: 0, state });
  const value = p(ctx);
  return { value, pos: ctx.pos, state: ctx.state };
}

// What `orEmpty` returns where `p` failed without consuming.
const EMPTY = Symbol('EMPTY');

/**
 * `p` as a choice's first alternative: where it fails without consuming, the
 * state is put back and `EMPTY` returned, since Parsec runs what comes next
 * from the state it had.
 *
 * @see Text.Parsec.Prim.parserPlus
 * @template T
 * @template {Cursor} [C=Context]
 * @param {C} ctx
 * @param {Parser<T, C>} p
 * @returns {T | typeof FAIL | typeof EMPTY}
 */
function orEmpty(ctx, p) {
  const { pos, state } = ctx;
  const x = p(ctx);
  if (x !== FAIL || ctx.pos !== pos) return x;
  ctx.state = state;
  return EMPTY;
}

/**
 * Apply `p` until it fails without consuming, its values pushed to `xs` if
 * given; false where it fails consuming. A `p` that succeeds without consuming
 * throws: Parsec's `manyErr`.
 *
 * @see Text.Parsec.Prim.manyAccum
 * @template T
 * @template {Cursor} [C=Context]
 * @param {C} ctx
 * @param {Parser<T, C>} p
 * @param {T[]} [xs]
 * @returns {boolean}
 */
function repeat(ctx, p, xs) {
  for (;;) {
    const { pos } = ctx;
    const x = orEmpty(ctx, p);
    if (x === EMPTY) return true;
    if (x === FAIL) return false;
    if (ctx.pos === pos) {
      throw new Error(
        "combinator 'many' is applied to a parser that accepts an empty string",
      );
    }
    xs?.push(x);
  }
}

/**
 * Throw where a round of `name` changed neither position nor state: every
 * round after it would do the same.
 *
 * @see none: Parsec loops forever there
 * @template {Cursor} [C=Context]
 * @param {C} ctx
 * @param {number} pos The position before the round.
 * @param {unknown} state The state before the round.
 * @param {string} name
 */
function endless(ctx, pos, state, name) {
  if (ctx.pos === pos && ctx.state === state) {
    throw new Error(`${name}: a round read nothing and changed nothing`);
  }
}

/**
 * `p`, or a new empty list where it fails without consuming.
 *
 * @see Text.Parsec.Combinator.sepBy
 * @see Text.Parsec.Combinator.sepEndBy
 * @template T
 * @template {Cursor} [C=Context]
 * @param {Parser<T[], C>} p
 * @returns {Parser<T[], C>}
 */
const orNone = (p) => (ctx) => {
  const xs = orEmpty(ctx, p);
  return xs === EMPTY ? [] : xs;
};

/**
 * `p`, whose failure consumes nothing: input and state as they were.
 *
 * @see [Text.Parsec.Prim.try]
 * @template T
 * @template {Cursor} [C=Context]
 * @param {Parser<T, C>} p
 * @returns {Parser<T, C>}
 */
export function attempt(p) {
  return (ctx) => {
    const { pos, state } = ctx;
    const x = p(ctx);
    if (x === FAIL) {
      ctx.pos = pos;
      ctx.state = state;
    }
    return x;
  };
}

/**
 * Each parser in turn, while those before it fail without consuming.
 *
 * @see [Text.Parsec.Prim.<|>]
 * @template {unknown[]} Ts
 * @template {Cursor} [C=Context]
 * @param {{[K in keyof Ts]: Parser<Ts[K], C>} & Parser<unknown, C>[]} ps The
 *   second type is where TypeScript finds `C`: a mapped one gives none.
 * @returns {Parser<Ts[number], C>}
 */
export function alt(...ps) {
  return (ctx) => {
    for (let n = 0; n < ps.length; n++) {
      const x = orEmpty(ctx, ps[n]);
      if (x !== EMPTY) return x;
    }
    return FAIL;
  };
}

/**
 * `alt` over a list.
 *
 * @see Text.Parsec.Combinator.choice
 * @template T
 * @template {Cursor} [C=Context]
 * @param {Parser<T, C>[]} ps
 * @returns {Parser<T, C>}
 */
export const choice = (ps) => alt(...ps);

/**
 * `p`, reading nothing: input and state as they were. A failure that
 * consumes still does.
 *
 * @see Text.Parsec.Prim.lookAhead
 * @template T
 * @template {Cursor} [C=Context]
 * @param {Parser<T, C>} p
 * @returns {Parser<T, C>}
 */
export function lookAhead(p) {
  return (ctx) => {
    const { pos, state } = ctx;
    const x = p(ctx);
    if (x !== FAIL) {
      ctx.pos = pos;
      ctx.state = state;
    }
    return x;
  };
}

/**
 * Succeed where `p` fails, reading nothing either way. As in Parsec, a `p`
 * that succeeds without consuming succeeds here too: its `unexpected` fails
 * empty, so the `return ()` after it runs.
 *
 * @see Text.Parsec.Combinator.notFollowedBy
 * @template {Cursor} [C=Context]
 * @param {Parser<unknown, C>} p
 * @returns {Parser<undefined, C>}
 */
export function notFollowedBy(p) {
  return (ctx) => {
    const { pos, state } = ctx;
    const x = p(ctx);
    const consumed = ctx.pos !== pos;
    ctx.pos = pos;
    ctx.state = state;
    return x === FAIL || !consumed ? undefined : FAIL;
  };
}

/**
 * `p`, or `x` where it fails without consuming.
 *
 * @see Text.Parsec.Combinator.option
 * @template T, D
 * @template {Cursor} [C=Context]
 * @param {D} x
 * @param {Parser<T, C>} p
 * @returns {Parser<T | D, C>}
 */
export function option(x, p) {
  return (ctx) => {
    const y = orEmpty(ctx, p);
    return y === EMPTY ? x : y;
  };
}

/**
 * `p`, or `null` (Haskell's `Nothing`) where it fails without consuming.
 *
 * @see Text.Parsec.Combinator.optionMaybe
 * @template T
 * @template {Cursor} [C=Context]
 * @param {Parser<T, C>} p
 * @returns {Parser<T | null, C>}
 */
export const optionMaybe = (p) => option(null, p);

/**
 * `p` or nothing, its value dropped.
 *
 * @see Text.Parsec.Combinator.optional
 * @template {Cursor} [C=Context]
 * @param {Parser<unknown, C>} p
 * @returns {Parser<undefined, C>}
 */
export function optional(p) {
  return (ctx) => (orEmpty(ctx, p) === FAIL ? FAIL : undefined);
}

/**
 * Zero or more of `p`. A `p` that succeeds without consuming throws, as
 * Parsec errors.
 *
 * @see Text.Parsec.Prim.many
 * @template T
 * @template {Cursor} [C=Context]
 * @param {Parser<T, C>} p
 * @returns {Parser<T[], C>}
 */
export function many(p) {
  return (ctx) => {
    const xs = [];
    return repeat(ctx, p, xs) ? xs : FAIL;
  };
}

/**
 * One or more of `p`.
 *
 * @see Text.Parsec.Prim.many1
 * @template T
 * @template {Cursor} [C=Context]
 * @param {Parser<T, C>} p
 * @returns {Parser<T[], C>}
 */
export function many1(p) {
  return (ctx) => {
    const x = p(ctx);
    if (x === FAIL) return FAIL;
    const xs = [x];
    return repeat(ctx, p, xs) ? xs : FAIL;
  };
}

/**
 * `many`, the values dropped.
 *
 * @see Text.Parsec.Prim.skipMany
 * @template {Cursor} [C=Context]
 * @param {Parser<unknown, C>} p
 * @returns {Parser<undefined, C>}
 */
export function skipMany(p) {
  return (ctx) => (repeat(ctx, p) ? undefined : FAIL);
}

/**
 * `many1`, the values dropped.
 *
 * @see Text.Parsec.Combinator.skipMany1
 * @template {Cursor} [C=Context]
 * @param {Parser<unknown, C>} p
 * @returns {Parser<undefined, C>}
 */
export function skipMany1(p) {
  return (ctx) => (p(ctx) === FAIL || !repeat(ctx, p) ? FAIL : undefined);
}

/**
 * `p` until `end` succeeds, `end` tried first each round. A round that
 * changes nothing throws, where Parsec would loop forever.
 *
 * @see Text.Parsec.Combinator.manyTill
 * @template T
 * @template {Cursor} [C=Context]
 * @param {Parser<T, C>} p
 * @param {Parser<unknown, C>} end
 * @returns {Parser<T[], C>}
 */
export function manyTill(p, end) {
  return (ctx) => {
    const xs = [];
    for (;;) {
      const { pos, state } = ctx;
      const done = orEmpty(ctx, end);
      if (done !== EMPTY) return done === FAIL ? FAIL : xs;
      const x = p(ctx);
      if (x === FAIL) return FAIL;
      endless(ctx, pos, state, 'manyTill');
      xs.push(x);
    }
  };
}

/**
 * `n` of `p`; none where `n` is 0 or less.
 *
 * @see Text.Parsec.Combinator.count
 * @template T
 * @template {Cursor} [C=Context]
 * @param {number} n
 * @param {Parser<T, C>} p
 * @returns {Parser<T[], C>}
 */
export function count(n, p) {
  return (ctx) => {
    const xs = [];
    for (let k = 0; k < n; k++) {
      const x = p(ctx);
      if (x === FAIL) return FAIL;
      xs.push(x);
    }
    return xs;
  };
}

/**
 * `open`, `p` and `close`: `p`'s value.
 *
 * @see Text.Parsec.Combinator.between
 * @template T
 * @template {Cursor} [C=Context]
 * @param {Parser<unknown, C>} open
 * @param {Parser<unknown, C>} close
 * @param {Parser<T, C>} p
 * @returns {Parser<T, C>}
 */
export function between(open, close, p) {
  return (ctx) => {
    if (open(ctx) === FAIL) return FAIL;
    const x = p(ctx);
    if (x === FAIL || close(ctx) === FAIL) return FAIL;
    return x;
  };
}

/**
 * One or more of `p`, separated by `sep`.
 *
 * @see Text.Parsec.Combinator.sepBy1
 * @template T
 * @template {Cursor} [C=Context]
 * @param {Parser<T, C>} p
 * @param {Parser<unknown, C>} sep
 * @returns {Parser<T[], C>}
 */
export function sepBy1(p, sep) {
  const next = (ctx) => (sep(ctx) === FAIL ? FAIL : p(ctx));
  return (ctx) => {
    const x = p(ctx);
    if (x === FAIL) return FAIL;
    const xs = [x];
    return repeat(ctx, next, xs) ? xs : FAIL;
  };
}

/**
 * Zero or more of `p`, separated by `sep`.
 *
 * @see Text.Parsec.Combinator.sepBy
 * @template T
 * @template {Cursor} [C=Context]
 * @param {Parser<T, C>} p
 * @param {Parser<unknown, C>} sep
 * @returns {Parser<T[], C>}
 */
export const sepBy = (p, sep) => orNone(sepBy1(p, sep));

/**
 * `p`, then `sep`: `p`'s value.
 *
 * @see Text.Parsec.Combinator.endBy
 * @see Text.Parsec.Combinator.endBy1
 * @template T
 * @template {Cursor} [C=Context]
 * @param {Parser<T, C>} p
 * @param {Parser<unknown, C>} sep
 * @returns {Parser<T, C>}
 */
const ended = (p, sep) => (ctx) => {
  const x = p(ctx);
  return x === FAIL || sep(ctx) === FAIL ? FAIL : x;
};

/**
 * Zero or more of `p`, each ended by `sep`.
 *
 * @see Text.Parsec.Combinator.endBy
 * @template T
 * @template {Cursor} [C=Context]
 * @param {Parser<T, C>} p
 * @param {Parser<unknown, C>} sep
 * @returns {Parser<T[], C>}
 */
export const endBy = (p, sep) => many(ended(p, sep));

/**
 * One or more of `p`, each ended by `sep`.
 *
 * @see Text.Parsec.Combinator.endBy1
 * @template T
 * @template {Cursor} [C=Context]
 * @param {Parser<T, C>} p
 * @param {Parser<unknown, C>} sep
 * @returns {Parser<T[], C>}
 */
export const endBy1 = (p, sep) => many1(ended(p, sep));

/**
 * One or more of `p`, separated and optionally ended by `sep`. A round that
 * changes nothing throws, where Parsec would loop forever.
 *
 * @see Text.Parsec.Combinator.sepEndBy1
 * @template T
 * @template {Cursor} [C=Context]
 * @param {Parser<T, C>} p
 * @param {Parser<unknown, C>} sep
 * @returns {Parser<T[], C>}
 */
export function sepEndBy1(p, sep) {
  return (ctx) => {
    const x = p(ctx);
    if (x === FAIL) return FAIL;
    const xs = [x];
    for (;;) {
      const { pos, state } = ctx;
      const s = orEmpty(ctx, sep);
      if (s === EMPTY) return xs;
      if (s === FAIL) return FAIL;
      const y = orEmpty(ctx, p);
      if (y === EMPTY) return xs;
      if (y === FAIL) return FAIL;
      endless(ctx, pos, state, 'sepEndBy');
      xs.push(y);
    }
  };
}

/**
 * Zero or more of `p`, separated and optionally ended by `sep`.
 *
 * @see Text.Parsec.Combinator.sepEndBy
 * @template T
 * @template {Cursor} [C=Context]
 * @param {Parser<T, C>} p
 * @param {Parser<unknown, C>} sep
 * @returns {Parser<T[], C>}
 */
export const sepEndBy = (p, sep) => orNone(sepEndBy1(p, sep));

/**
 * Succeed at the end of the input only, reading nothing.
 *
 * @see Text.Parsec.Combinator.eof
 * @type {Parser<undefined>}
 */
export const eof = (ctx) => (ctx.pos >= ctx.text.length ? undefined : FAIL);
