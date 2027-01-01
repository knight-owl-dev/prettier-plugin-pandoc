// Checks the documentation CLAUDE.md § Documentation requires of the repo's
// JavaScript: each module's opening comment, each function's JSDoc block, its
// types, and in pandoc-parser the Haskell it ports; and that no file turns
// TypeScript's check off. Prints what is missing and exits 1. It sees what a
// statement declares or assigns: a table that only names functions passes, as
// does a parser inside a larger value. Runs in the ci-tools image, on the
// prettier installed there.
//
//   node tools/lint-docs.mjs [PATH...]

import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative, resolve } from 'node:path';
import { ROOT } from './lib/run.mjs';
import { parse } from './lib/syntax.mjs';

/** @typedef {import('./lib/syntax.mjs').Node} Node */

/**
 * A documented thing: its name, the node its block is above, and what the
 * block has to describe.
 *
 * @typedef {object} Subject
 * @property {string} name
 * @property {Node} at
 * @property {Node | null} fn The function; null for a class or a constant.
 * @property {boolean} [isTyped] Whether it needs a `@type`: a parser built by a
 *   call, a map, or a table of functions, which its block covers.
 * @property {boolean} [isData] Whether it is a map of no functions, which ports
 *   none.
 */

const PORT = 'packages/pandoc-parser/src/';
const FUNCTIONS = new Set([
  'ArrowFunctionExpression',
  'ClassMethod',
  'ClassPrivateMethod',
  'FunctionDeclaration',
  'FunctionExpression',
  'ObjectMethod',
]);
// Calls that make a value, never a parser.
const VALUES = /^(Array|Map|Number|Object|Set|String|Symbol)\b/;
// Calls that make a parser whatever its name: another constant in capitals is
// data.
const COMBINATORS =
  /^(alt|attempt|char|count|lookAhead|many1?|manyTill|noneOf|notFollowedBy|oneOf|option|optional|satisfy|sepBy1?|skipMany1?|string)\(/;
// A vague type wherever it stands in a larger one: no key, member or string.
const VAGUE =
  /(?<![\w$'"/]|[\w$)]\.)(any|object|Object|Function|\*)(?![\w$'"/]|\s*\??:)/;
// A citation, in brackets unless its last name is one JavaScript could use:
// TypeScript 6 and 7 read any other as code, each its own way.
const RESERVED =
  'await|break|case|catch|class|const|continue|debugger|default|delete|do|else|enum|export|extends|false|finally|for|function|if|import|in|instanceof|let|new|null|return|static|super|switch|this|throw|true|try|typeof|var|void|while|with|yield';
const SOURCE = new RegExp(
  `^(none: \\S.*|([A-Z]\\w*\\.)+(?!(${RESERVED})\\b)[A-Za-z_]\\w*( .*)?|\\[([A-Z]\\w*\\.)+[^\\s\\]]+\\]( .*)?)$`,
);

/**
 * The JavaScript files at or under `path`; generated tables and what npm
 * installs are left out. Read from the disk: Git refuses a checkout another
 * user owns, as CI's is in the image, and finds none in a mounted worktree.
 *
 * @param {string} path
 * @returns {string[]}
 */
function sources(path) {
  const paths = statSync(path).isDirectory()
    ? readdirSync(path, { recursive: true, encoding: 'utf8' }).map((name) =>
        join(path, name),
      )
    : [path];
  return paths
    .filter(
      (name) => /\.m?js$/.test(name) && !/(^|\/)node_modules\//.test(name),
    )
    .filter(
      (name) => !/^\/\/[^\n]*(\n\/\/[^\n]*)*Generated from/.test(read(name)),
    )
    .sort();
}

/**
 * A file's text.
 *
 * @param {string} path
 * @returns {string}
 */
const read = (path) => readFileSync(path, 'utf8');

/**
 * Whether a value is or may be a function, a table of them, at any depth, or
 * what a function returns given one, as `memoize((x) => …)`. A method's
 * callback, as `map`'s, makes none of these.
 *
 * @param {Node | null} node
 * @returns {boolean}
 */
function holdsFunction(node) {
  if (!node) return false;
  if (FUNCTIONS.has(node.type)) return true;
  switch (node.type) {
    case 'ObjectExpression':
      return node.properties.some((p) =>
        holdsFunction(p.value ?? p.argument ?? p),
      );
    case 'ArrayExpression':
      return node.elements.some(holdsFunction);
    case 'ParenthesizedExpression':
      return holdsFunction(node.expression);
    case 'SpreadElement':
      return holdsFunction(node.argument);
    case 'AssignmentExpression':
    case 'LogicalExpression':
      return holdsFunction(node.left) || holdsFunction(node.right);
    case 'ConditionalExpression':
      return holdsFunction(node.consequent) || holdsFunction(node.alternate);
    case 'SequenceExpression':
      return holdsFunction(node.expressions.at(-1));
    case 'NewExpression':
      return node.arguments.some(holdsFunction);
    case 'CallExpression':
      return (
        (node.callee.type === 'Identifier' ||
          node.callee.object?.name === 'Object') &&
        node.arguments.some(holdsFunction)
      );
    default:
      return false;
  }
}

/**
 * What a value named `name` has that needs a block: a function itself, a class
 * and its methods, or a table of functions or a parser as a whole.
 *
 * @param {string} name
 * @param {Node} value
 * @param {Node} at The node its block is above.
 * @param {boolean} isParser Whether it is a parser if a call makes it.
 * @returns {Subject[]}
 */
function subjectsOf(name, value, at, isParser) {
  const node =
    value.type === 'ParenthesizedExpression' ? value.expression : value;
  if (FUNCTIONS.has(node.type)) return [{ name, at, fn: node }];
  if (/^Class(Declaration|Expression)$/.test(node.type)) {
    const members = node.body.body.flatMap((member) => {
      const key = member.key?.name ?? member.key?.id?.name;
      const fn = FUNCTIONS.has(member.type) ? member : member.value;
      return fn ? subjectsOf(`${name}.${key}`, fn, member, false) : [];
    });
    return [{ name, at, fn: null }, ...members];
  }
  const isMap =
    node.type === 'NewExpression' && /^(Weak)?Map$/.test(node.callee.name);
  const isCode =
    holdsFunction(node) || (isParser && node.type === 'CallExpression');
  return isCode || isMap
    ? [{ name, at, fn: null, isTyped: true, isData: !isCode }]
    : [];
}

/**
 * What a statement outside any function declares or assigns that needs a block,
 * the statements in it included.
 *
 * @param {Node} statement
 * @param {string} text
 * @param {boolean} isPort Whether a constant made by a call may be a parser.
 * @returns {Subject[]}
 */
function subjects(statement, text, isPort) {
  /** @type {Node} */
  const node = statement.declaration ?? statement;
  const inside = [
    node.type === 'BlockStatement' ? node.body : [],
    /^(If|For|ForOf|ForIn|While|DoWhile|Try|Labeled)Statement$/.test(node.type)
      ? [node.consequent, node.alternate, node.body, node.block]
      : [],
    [node.handler?.body, node.finalizer],
  ].flat();
  const nested = inside
    .filter((part) => part?.type)
    .flatMap((part) => subjects(part, text, isPort));
  if (nested.length > 0) return nested;
  if (node.expression?.type === 'AssignmentExpression') {
    const { left, right } = node.expression;
    const name = text.slice(left.start, left.end);
    return subjectsOf(name, right, statement, false);
  }
  if (node.type === 'VariableDeclaration') {
    return node.declarations.flatMap(({ id, init }) => {
      if (init === null) return [];
      const name = text.slice(id.start, id.end);
      const value = text.slice(init.start, init.end);
      const isParser =
        isPort &&
        (/^[a-z]/.test(name) ? !VALUES.test(value) : COMBINATORS.test(value));
      return subjectsOf(name, init, statement, isParser);
    });
  }
  const isDeclared =
    statement.type === 'ExportDefaultDeclaration' ||
    /^(Function|Class)Declaration$/.test(node.type);
  if (!isDeclared) return [];
  return subjectsOf(node.id?.name ?? 'default', node, statement, false);
}

/**
 * Whether a function gives a value: an expression, a `return` of one, or what
 * a generator yields.
 *
 * @param {Node} fn
 * @returns {boolean}
 */
function givesValue(fn) {
  if (fn.generator || fn.body.type !== 'BlockStatement') return true;
  const visit = (node) => {
    if (node === null || typeof node !== 'object') return false;
    if (Array.isArray(node)) return node.some(visit);
    if (FUNCTIONS.has(node.type)) return false;
    if (node.type === 'ReturnStatement') return node.argument !== null;
    return Object.values(node).some(visit);
  };
  return visit(fn.body.body);
}

/**
 * A block's description, and its tags in order: each one's name, its type
 * without the braces, null where it has none, and the text after.
 *
 * @param {string} comment
 * @returns {{description: string, tags: {tag: string, type: string | null, rest: string}[]}}
 */
function parseBlock(comment) {
  const text = comment.slice(1).replace(/^[ \t]*\* ?/gm, '');
  const [description, ...parts] = text.split(/(?:^|\n)\s*@(?=[a-z])/);
  const tags = parts.map((part) => {
    const [, tag = '', after = ''] = part.match(/^(\w+)\s*([\s\S]*)$/) ?? [];
    if (!after.startsWith('{')) return { tag, type: null, rest: after.trim() };
    let depth = 0;
    const end = [...after].findIndex((c) => {
      depth += c === '{' ? 1 : c === '}' ? -1 : 0;
      return depth === 0;
    });
    return {
      tag,
      type: after.slice(1, end).trim(),
      rest: after.slice(end + 1).trim(),
    };
  });
  return { description: description.trim(), tags };
}

/**
 * What a function's `@param` and `@returns` lack.
 *
 * @param {Node} fn
 * @param {{tag: string, type: string | null, rest: string}[]} tags
 * @returns {string[]}
 */
function signature(fn, tags) {
  const params = tags
    .filter(({ tag }) => tag === 'param')
    .map(({ rest }) => rest.match(/^\[?([\w$.]*)/)?.[1] ?? '')
    .filter((name) => !name.includes('.'));
  const actual = fn.params.map((param) => {
    const target = param.left ?? param.argument ?? param;
    return target.type === 'Identifier' ? target.name : null;
  });
  const wrong = actual
    .map((name, k) => ({
      name: name ?? params[k] ?? 'destructured',
      doc: params[k],
    }))
    .filter(({ name, doc }) => name !== doc)
    .map(({ name }) => `no @param ${name}`);
  if (params.length > actual.length) wrong.push('a @param it does not take');
  const isDocumented = tags.some(({ tag }) => tag === 'returns');
  if (givesValue(fn) && !isDocumented && fn.kind !== 'constructor') {
    wrong.push('no @returns');
  }
  return wrong;
}

/**
 * What a subject's block lacks.
 *
 * @param {Subject} subject
 * @param {string | undefined} comment
 * @param {boolean} isPort
 * @returns {string[]}
 */
function missing({ fn, isTyped, isData }, comment, isPort) {
  if (comment === undefined) return ['no JSDoc block'];
  const { description, tags } = parseBlock(comment);
  const wrong = description === '' ? ['no description'] : [];
  const hasType = tags.some(({ tag }) => tag === 'type');
  if (isTyped && !hasType) wrong.push('no @type');
  if (fn !== null && !hasType) wrong.push(...signature(fn, tags));
  for (const { tag, type } of tags) {
    const isTypeTag = ['param', 'returns', 'type'].includes(tag);
    if (isTypeTag && type === null) wrong.push(`no type on @${tag}`);
  }
  // A constructor's source is its class's.
  if (isPort && fn?.kind !== 'constructor') {
    const cited = tags.filter(({ tag }) => tag === 'see');
    if (cited.length === 0 && !isData) wrong.push('no @see');
    for (const { rest } of cited) {
      const [line] = rest.split('\n');
      if (!SOURCE.test(line)) wrong.push(`@see ${line}: no Haskell name`);
    }
  }
  return wrong;
}

/**
 * The vague types in a block, and its properties without one, a line for each. A
 * `@typedef` alone may be a bare `object`, its `@property` tags the shape, or
 * `any`, its description saying why.
 *
 * @param {string} comment
 * @returns {string[]}
 */
function vague(comment) {
  const { description, tags } = parseBlock(comment);
  const isShaped = tags.some(({ tag }) => tag === 'property');
  return tags
    .filter(({ tag, type }) => {
      if (type === null) return tag === 'property';
      const isExplained =
        tag === 'typedef' &&
        ((type === 'object' && isShaped) ||
          (type === 'any' && description !== ''));
      return !isExplained && VAGUE.test(type);
    })
    .map(({ tag, type }) =>
      type === null ? `no type on @${tag}` : `a vague {${type}} on @${tag}`,
    );
}

/**
 * What a file lacks, a line for each subject.
 *
 * @param {string} path
 * @returns {string[]}
 */
function check(path) {
  const text = read(path);
  const { program, comments } = parse(text, path);
  const isPort = relative(ROOT, resolve(path)).startsWith(PORT);
  const lineOf = (offset) => text.slice(0, offset).split('\n').length;
  const blocks = comments.filter(
    ({ type, value }) => type === 'CommentBlock' && value.startsWith('*'),
  );
  // Only space and line comments, such as a linter's, may be between.
  const blockAbove = ({ start }) =>
    blocks.findLast(
      ({ end }) =>
        end <= start && /^(\s|\/\/.*(\n|$))*$/.test(text.slice(end, start)),
    );
  const found = program.body
    .flatMap((statement) => subjects(statement, text, isPort))
    .map((subject) => {
      const block = blockAbove(subject.at)?.value;
      const wrong = missing(subject, block, isPort);
      const where = `${path}:${lineOf(subject.at.start)}`;
      return wrong.length > 0
        ? `${where} ${subject.name}: ${wrong.join(', ')}`
        : null;
    })
    .filter((line) => line !== null);
  const types = blocks.flatMap(({ value, start }) =>
    vague(value).map((why) => `${path}:${lineOf(start)} ${why}`),
  );
  const unchecked = comments
    .filter(({ value }) => /^[\s/*]*@ts-nocheck\b/.test(value))
    .map(
      ({ start }) => `${path}:${lineOf(start)} @ts-nocheck: types unchecked`,
    );
  // The first declaration's block, or a type's, says nothing of the module.
  const shebang = text.match(/^#!.*\n/)?.[0] ?? '';
  const [first] = program.body;
  /** @type {(block: Node) => boolean} */
  const isOwn = ({ start, value }) =>
    start === shebang.length &&
    (/@typedef\b/.test(value) ||
      (first?.type !== 'ImportDeclaration' &&
        blockAbove(first ?? { start: 0 })?.start === start));
  const opens =
    /^\/[/*]/.test(text.slice(shebang.length)) && !blocks.some(isOwn);
  return [
    ...(opens ? [] : [`${path}:1 the module: no opening comment`]),
    ...found,
    ...types,
    ...unchecked,
  ];
}

const given = process.argv.slice(2);
const wrong = (
  given.length > 0 ? given : ['packages', 'editors', 'test', 'tools']
)
  .flatMap(sources)
  .flatMap(check);
for (const line of wrong) console.log(line);
if (wrong.length > 0) {
  console.error(`${wrong.length} to document: CLAUDE.md § Documentation`);
  process.exit(1);
}
