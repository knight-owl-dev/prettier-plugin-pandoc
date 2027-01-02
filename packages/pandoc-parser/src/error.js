// The errors a reader fails with on input Pandoc cannot read: what each says,
// the span of what fails, and any detail of why.
//
// Ported from Pandoc's `Text.Pandoc.Error`.

/**
 * Input Pandoc cannot read: its message, and the span of what fails. Each
 * kind of failure is a class of its own, as Pandoc's are constructors.
 *
 * @see Text.Pandoc.Error.PandocError
 */
export class PandocError extends Error {
  name = 'PandocError';

  /**
   * The error of `message`, for the text from `start` to `end`.
   *
   * @param {string} message
   * @param {number} start
   * @param {number} end
   * @param {Record<string, unknown>} [detail] Why, where Pandoc's message
   *   does not say.
   */
  constructor(message, start, end, detail) {
    super(message);
    this.start = start;
    this.end = end;
    this.detail = detail;
  }

  /**
   * The error, for the text from `start` to `end` instead.
   *
   * @see none: spans are the port's own
   * @param {number} start
   * @param {number} end
   * @returns {PandocError}
   */
  spanning(start, end) {
    return new PandocError(this.message, start, end, this.detail);
  }

  /**
   * The error with its span mapped: out of extracted text.
   *
   * @see none: spans are the port's own
   * @param {(offset: number) => number} toStart
   * @param {(offset: number) => number} toEnd
   * @returns {PandocError}
   */
  map(toStart, toEnd) {
    return this.spanning(toStart(this.start), toEnd(this.end));
  }
}

/**
 * Input a parser of Pandoc's fails on, its YAML parser's included.
 *
 * @see Text.Pandoc.Error.PandocParseError
 */
export class PandocParseError extends PandocError {
  name = 'PandocParseError';

  /**
   * The same failure, for the text from `start` to `end` instead.
   *
   * @see none: spans are the port's own
   * @override
   * @param {number} start
   * @param {number} end
   * @returns {PandocParseError}
   */
  spanning(start, end) {
    return new PandocParseError(this.message, start, end, this.detail);
  }
}

/**
 * A TeX macro that expands without end, for the use that does. The detail is
 * the name of the macro Pandoc stops at.
 *
 * @see Text.Pandoc.Error.PandocMacroLoop
 */
export class PandocMacroLoop extends PandocError {
  name = 'PandocMacroLoop';

  /**
   * The error of `macro`, used from `start` to `end`.
   *
   * @param {string} macro
   * @param {number} start
   * @param {number} end
   */
  constructor(macro, start, end) {
    super(`Loop encountered in expanding macro ${macro}`, start, end);
    this.detail = { name: macro };
  }

  /**
   * The same failure, for the text from `start` to `end` instead.
   *
   * @see none: spans are the port's own
   * @override
   * @param {number} start
   * @param {number} end
   * @returns {PandocMacroLoop}
   */
  spanning(start, end) {
    return new PandocMacroLoop(this.detail.name, start, end);
  }
}

/**
 * `f`'s value, of text that is not the source; a failure to read it spans the
 * source.
 *
 * @see none: source offsets are the port's own
 * @template T
 * @param {(offset: number) => number} toSource
 * @param {() => T} f
 * @returns {T}
 */
export function inSource(toSource, f) {
  try {
    return f();
  } catch (e) {
    throw e instanceof PandocError ? e.map(toSource, toSource) : e;
  }
}
