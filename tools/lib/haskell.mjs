// Haskell source, as far as the tools read it: a package's modules, what a
// module defines, and each top-level definition's own lines.

import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';

/**
 * The files under `dir` whose names end in one of `endings`.
 *
 * @param {string} dir
 * @param {string[]} endings
 * @returns {string[]}
 */
export const files = (dir, endings) =>
  readdirSync(dir, { recursive: true, encoding: 'utf8' })
    .filter((name) => endings.some((ending) => name.endsWith(ending)))
    .map((name) => join(dir, name));

/**
 * A package's modules by name, as their paths give it, each with its source and
 * what that includes: `System.FilePath.Posix` is all in an included file. One
 * included from elsewhere than beside it stays out.
 *
 * @param {string} dir
 * @returns {Map<string, string>}
 */
export const modulesIn = (dir) =>
  new Map(
    files(dir, ['.hs', '.hsc']).map((path) => {
      const [name] = path.match(/([A-Z]\w*\/)*\w+(?=\.hsc?$)/) ?? [path];
      const source = readFileSync(path, 'utf8').replace(
        /^#include "(\w+\.hs)"/gm,
        (line, file) => {
          const included = join(dirname(path), file);
          return existsSync(included) ? readFileSync(included, 'utf8') : line;
        },
      );
      return [name.replaceAll('/', '.'), source];
    }),
  );

/**
 * Whether a module's source defines `name`: a signature, an equation, a local
 * binding, a field, a type, class or instance, or a constructor.
 *
 * @param {string} text
 * @param {string} name
 * @returns {boolean}
 */
export function defines(text, name) {
  // A literal's `=` or `|` makes no equation: `char '='`.
  const source = text.replace(/"(\\.|[^"\\\n])*"|'(\\.|[^'\\\n])'/g, "''");
  const n = RegExp.escape(name);
  const word = `(?<![\\w'])${n}(?![\\w'])`;
  const start = `(^|\\n)[ \\t]*(\\$\\()?((where|let|in)[ \\t]+)*`;
  if (
    [
      `${start}\\(?${n}\\)?(\\s*,\\s*[\\w']+)*\\s*::`,
      // `=` or `|` alone, no part of an operator such as `<|>` or `==`.
      `${start}${n}(\\s[^\\n=|]*)?\\s*(?<![<>/=|])[=|](?![<>=|])`,
      // An operator between its arguments.
      ...(/\w/.test(name)
        ? []
        : [`(^|\\n)[ \\t]*[^\\s=][^\\n=]*\\s${n}\\s[^\\n=]*=(?!=)`]),
      `(^|\\n)(data|newtype|type|class|instance|pattern)\\s([^\\n=]|=>)*${word}`,
    ].some((pattern) => new RegExp(pattern).test(source))
  ) {
    return true;
  }
  const isMade = new RegExp(
    `[=|]\\s*!?${word}|[,{]\\s*([\\w']+\\s*,\\s*)*${word}(\\s*,\\s*[\\w']+)*\\s*::`,
  );
  const types = source.match(/^(data|newtype)\s.*(\n([ \t].*)?)*/gm) ?? [];
  return types.some((type) => isMade.test(type));
}

// A name, a literal, a comment, an operator or any other character. A name comes
// first: its `'` opens no character. A pragma, `{-#`, is no comment, nor is an
// operator with dashes in it, `-->`.
const TOKEN =
  /[A-Za-z_][\w']*|"(?:\\.|[^"\\])*"|'(?:\\(?:'|[^\n']+)'|[^'\\\n]')|\{-(?!#)|--+(?![!#$%&*+./<=>?@\\^|~:-])[^\n]*|[!#$%&*+./<=>?@\\^|~:-]+|./gsy;
// A line comment among the tokens: an operator is never dashes alone.
const COMMENT = /^--+(?![!#$%&*+./<=>?@\\^|~:-])/;
// All that counts inside a block comment: another opened, or one closed.
const NESTED = /\{-|-\}/g;

/**
 * The index after the block comment that opens at `start`.
 *
 * @param {string} source
 * @param {number} start
 * @returns {number}
 */
function commentEnd(source, start) {
  let depth = 0;
  NESTED.lastIndex = start;
  do {
    const mark = NESTED.exec(source);
    if (mark === null) throw new Error(`Comment left open at ${start}`);
    depth += mark[0] === '{-' ? 1 : -1;
  } while (depth > 0);
  return NESTED.lastIndex;
}

/**
 * `source` without its comments, each line where it was.
 *
 * @param {string} source
 * @returns {string}
 */
function withoutComments(source) {
  let out = '';
  TOKEN.lastIndex = 0;
  for (let at = 0; at < source.length; at = TOKEN.lastIndex) {
    const [t] = TOKEN.exec(source) ?? [''];
    if (t === '{-') {
      TOKEN.lastIndex = commentEnd(source, at);
      out += source.slice(at, TOKEN.lastIndex).replace(/[^\n]/g, '');
    } else if (!COMMENT.test(t)) {
      out += t;
    }
  }
  return out;
}

// What a definition's head, on one line, names: a type or class, an instance, a
// function or an operator, in a signature, an equation or a pragma.
const HEAD =
  /^(?:(?:data|newtype|type|class|pattern)\s+(?:family\s+|instance\s+)?(?:[^=]*=>\s*)?(?<type>[A-Z][\w']*)|(?<instance>(?:instance|deriving)\b.*)|(?<name>[a-z_][\w']*)|\((?<operator>[^\w\s()]+)\)|\{-#\s*\w+\s+(?<pragma>[a-z_][\w']*))/;

// An equation with its operator between two arguments, `a <|> b = ...`: each a
// name, or in brackets.
const INFIX =
  /^(?:[a-z_][\w']*|\([^()]*\)|\[[^[\]]*\])\s+(?<infix>(?![=|@]\s|::)[!#$%&*+./<=>?@\\^|~:-]+|`[a-z_][\w']*`)\s+[^=]*=/;

/**
 * What a piece of a module, from one line at the margin to the next, defines;
 * null for none.
 *
 * @param {string} piece
 * @returns {string | null}
 */
function defined(piece) {
  const line = piece.replace(/\n#.*/g, '').replace(/\s+/g, ' ');
  const infix = INFIX.exec(line)?.groups?.infix;
  if (infix) return infix.replaceAll('`', '');
  // A class's methods, or a type's constructors, are no part of its head.
  const head = HEAD.exec(line.replace(/ where\b.*/, ''))?.groups;
  if (head === undefined) return null;
  const { type, instance, name, operator, pragma } = head;
  return type ?? instance ?? name ?? operator ?? pragma;
}

/**
 * Each top-level definition by name, its signature, equations and pragmas
 * together, comments and blank lines left out; the imports as `import`. The
 * module's header is none.
 *
 * @param {string} source
 * @returns {Map<string, string>}
 */
export function definitions(source) {
  const lines = withoutComments(source)
    .split('\n')
    .map((line) => line.trimEnd())
    .filter((line) => line !== '');
  // A bracket or `where` at the margin goes on with what is open; `#` is the
  // preprocessor's.
  const pieces = lines.join('\n').split(/\n(?=[^\s#)}\]])(?!where\b)/);
  /** @type {Map<string, string[]>} */
  const found = new Map();
  let name = '';
  for (const piece of pieces) {
    name = defined(piece) ?? name;
    if (name === 'module') name = '';
    if (name === '') continue;
    const parts = found.get(name) ?? [];
    found.set(name, parts);
    parts.push(piece);
  }
  return new Map([...found].map(([n, parts]) => [n, parts.join('\n')]));
}
