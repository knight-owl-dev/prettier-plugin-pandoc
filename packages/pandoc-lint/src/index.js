// Lint Pandoc markdown: what Pandoc's reader logs reading a manuscript, each
// message a diagnostic at its file, line and column, in keystone's callouts.
//
// Files are read as Pandoc's CLI reads several, joined into one document in
// the order given; each diagnostic is mapped back to the file it is in.

import {
  PandocError,
  readMarkdown,
  toSources,
  withPositions,
} from '@knight-owl-llc/pandoc-parser';
import { codeFrame, frame } from './frame.js';
import { misreads } from './misreads.js';
import { RULES } from './rules.js';

export { decode } from './encoding.js';
export { frame } from './frame.js';
export { RULES } from './rules.js';
export { lintShortcuts } from './shortcuts.js';

/** @typedef {import('@knight-owl-llc/pandoc-parser').Node} Node */
/** @typedef {import('./rules.js').Message} Message */
/** @typedef {import('./rules.js').Read} Read */
/** @typedef {import('./rules.js').Rule} Rule */
/** @typedef {ReturnType<typeof readMarkdown>} Document */
/** @typedef {ReturnType<typeof withPositions>} Tree */

/**
 * Where an offset in the text read is: its file, the offset there, and the line
 * and column from 1, a column a code point.
 *
 * @typedef {{path: string, offset: number, line: number, column: number}} Place
 */

/**
 * A diagnostic: its rule and severity, where it is (offsets into its file,
 * and lines and columns from 1, a column a code point, the end exclusive),
 * and keystone's callouts saying it.
 *
 * @typedef {object} Diagnostic
 * @property {string} rule
 * @property {'error' | 'warn' | 'info'} severity
 * @property {string} source
 * @property {number} start
 * @property {number} end
 * @property {number} line
 * @property {number} column
 * @property {number} endLine
 * @property {number} endColumn
 * @property {Callouts} callouts
 */

/**
 * What a diagnostic says, by keystone's names for its parts.
 *
 * @typedef {object} Callouts
 * @property {string} problem
 * @property {string[]} [offenders]
 * @property {string[]} [verbatim] The line it starts on, carets under it.
 * @property {string} [because]
 * @property {string} [effect]
 * @property {string} [remedy]
 * @property {string} [see]
 */

/**
 * A file of a manuscript: its path and text, and where its bytes stop being
 * UTF-8, for text that is their Latin-1.
 *
 * @typedef {object} File
 * @property {string} path
 * @property {string} text
 * @property {number} [notUtf8]
 */

/**
 * How Markdown is linted.
 *
 * @typedef {object} Options
 * @property {number} [tabStop]
 * @property {boolean} [info] Report Pandoc's INFO messages too.
 * @property {boolean} [noMetadata] Report metadata in the Markdown, for a
 *   project that keeps it elsewhere.
 */

/**
 * How a shortcut's template is read: the reader's extensions changed, as
 * Pandoc's `+name` and `-name`; which template it is, read on its own;
 * whether its lines are not the file's, so that all of it is at its start;
 * and the quote around its scalar, which escapes that quote in it.
 *
 * @typedef {object} TemplateOptions
 * @property {string[]} [extensions]
 * @property {'body' | 'span'} [template]
 * @property {boolean} [pinned]
 * @property {'"' | "'"} [quote]
 */

/**
 * The diagnostics of `files`, read as one manuscript: by file in the order
 * given, then by where each starts.
 *
 * @param {File[]} files
 * @param {Options} [options]
 * @returns {Diagnostic[]}
 */
export function lint(files, options = {}) {
  return read(files, options).diagnostics;
}

/**
 * `lint`'s diagnostics, and the tree it read: Pandoc's JSON, each element's
 * source range in its attribute `attribute`. Null where Pandoc reads nothing.
 *
 * @param {File[]} files
 * @param {Options & {attribute?: string}} [options]
 * @returns {{diagnostics: Diagnostic[], tree: Tree | null}}
 */
export function lintWithTree(files, options = {}) {
  const { diagnostics, doc } = read(files, options);
  const { tabStop, attribute } = options;
  const tree = doc && withPositions(doc, files, { tabStop, attribute });
  return { diagnostics, tree };
}

/**
 * `files` read as one manuscript: its diagnostics in order, and its document,
 * null where Pandoc reads nothing.
 *
 * @param {File[]} files
 * @param {Options} options
 * @returns {{diagnostics: Diagnostic[], doc: Document | null}}
 */
function read(files, options) {
  const { text, sources, locate } = toSources(files);
  /** @type {Map<string, string>} */
  const texts = new Map();
  /** @type {Map<string, number>} */
  const order = new Map();
  for (const [k, f] of files.entries()) {
    texts.set(f.path, f.text);
    order.set(f.path, k);
  }
  const orderOf = (d) => order.get(d.source) ?? 0;
  const place = (offset) => {
    const { path, offset: at } = locate(offset);
    return { path, offset: at, ...lineAndColumn(texts.get(path) ?? '', at) };
  };
  const { diagnostics, doc } = diagnose(text, place, {
    ...options,
    sources,
    encodings: files.flatMap(notUtf8Encoded(sources)),
  });
  diagnostics.sort((a, b) => orderOf(a) - orderOf(b) || a.start - b.start);
  return { diagnostics, doc };
}

/**
 * The diagnostics of a snippet: markdown taken from a file, a shortcut's
 * template in YAML, placed where it is there. Its first line starts at `line`
 * and `column`; each after it is indented `indent` columns. Given `file`,
 * the text it was taken from, offsets are that text's, else the snippet's.
 *
 * @param {string} text
 * @param {Options & TemplateOptions & {source?: string, line?: number, column?: number, indent?: number, file?: string}} [options]
 * @returns {Diagnostic[]}
 */
export function lintSnippet(text, options = {}) {
  const {
    source = '<snippet>',
    line = 1,
    column = 1,
    indent = 0,
    file,
    pinned = false,
  } = options;
  const place = (offset) => {
    const at = pinned ? 0 : Math.min(offset, text.length);
    const local = lineAndColumn(text, at);
    // An empty line's start is the file's line start: no indent to add.
    const empty =
      local.column === 1 && (at === text.length || text[at] === '\n');
    const there = {
      line: line + local.line - 1,
      column:
        local.column + (local.line === 1 ? column - 1 : empty ? 0 : indent),
    };
    const outer = file === undefined ? at : offsetAt(file, there);
    return { path: source, offset: outer, ...there };
  };
  const { diagnostics } = diagnose(text, place, options);
  return diagnostics.sort((a, b) => a.start - b.start);
}

/**
 * The diagnostics as JSON, versioned: what a tool reads.
 *
 * @param {Diagnostic[]} diagnostics
 * @returns {string}
 */
export function formatJson(diagnostics) {
  return `${JSON.stringify({ version: 1, diagnostics }, null, 2)}\n`;
}

// GitHub's command for each severity.
const COMMAND = { error: 'error', warn: 'warning', info: 'notice' };

/**
 * A workflow command's message escaped: `%` and line breaks.
 *
 * @param {string} s
 * @returns {string}
 */
const escapeData = (s) =>
  s.replaceAll('%', '%25').replaceAll('\r', '%0D').replaceAll('\n', '%0A');

/**
 * A workflow command's property escaped: as its message, and `:` and `,` too.
 *
 * @param {string} s
 * @returns {string}
 */
const escapeProperty = (s) =>
  escapeData(s).replaceAll(':', '%3A').replaceAll(',', '%2C');

/**
 * What a diagnostic says, where its line is on the screen already: a callout
 * to a line, and no code frame.
 *
 * @param {Diagnostic} diagnostic
 * @returns {string}
 */
export function messageOf({ callouts }) {
  const { problem, offenders = [], because, effect, remedy, see } = callouts;
  return [problem, ...offenders, because, effect, remedy, see]
    .filter(Boolean)
    .join('\n');
}

/**
 * Each diagnostic as a GitHub Actions workflow command, which annotates
 * its lines in a run and a pull request's diff: the rule its title, the
 * problem and the prose callouts its message, the code frame left out.
 *
 * @see https://docs.github.com/actions/reference/workflow-commands-for-github-actions
 * @param {Diagnostic[]} diagnostics
 * @returns {string}
 */
export function formatGithub(diagnostics) {
  return diagnostics
    .map((d) => {
      const message = messageOf(d);
      // GitHub's end column is the last one the span covers.
      const endColumn =
        d.endLine === d.line ? Math.max(d.column, d.endColumn - 1) : undefined;
      const properties = [
        ['file', d.source],
        ['line', d.line],
        ['endLine', d.endLine],
        ['col', d.column],
        ['endColumn', endColumn],
        ['title', d.rule],
      ]
        .filter(([, v]) => v !== undefined)
        .map(([k, v]) => `${k}=${escapeProperty(String(v))}`)
        .join(',');
      return `::${COMMAND[d.severity]} ${properties}::${escapeData(message)}\n`;
    })
    .join('');
}

/**
 * Each diagnostic as keystone frames one, its location before it as
 * compilers write one: `path:line:column: `.
 *
 * @param {Diagnostic[]} diagnostics
 * @returns {string}
 */
export function formatText(diagnostics) {
  return diagnostics
    .map((d) => {
      const lead = `${d.source}:${d.line}:${d.column}: `;
      return frame(SEVERITY[d.severity], d.callouts, lead).join('\n');
    })
    .map((d) => `${d}\n`)
    .join('');
}

const SEVERITY = { warn: 'WARN', info: 'INFO', error: 'ERROR' };

/**
 * What Pandoc's CLI logs of a file that is not UTF-8, before its reader runs,
 * at the first byte that isn't.
 *
 * @param {{path: string, at: number}[]} sources Where each file starts in the
 *   text they join.
 * @returns {(file: File, k: number) => Message[]} The one for the `k`th file,
 *   or none.
 */
const notUtf8Encoded = (sources) => (file, k) => {
  if (file.notUtf8 === undefined) return [];
  const start = sources[k].at + file.notUtf8;
  return [{ type: 'NotUTF8Encoded', start, end: start + 1 }];
};

/**
 * The document `text` reads as, null where Pandoc's read fails, and the
 * diagnostics of the read: one per message, a message Pandoc logs twice once.
 *
 * @param {string} text
 * @param {(offset: number) => Place} place Where an offset in `text` is.
 * @param {Options & TemplateOptions & {sources?: {path: string, at: number}[], encodings?: Message[]}} options
 *   `sources` are the files `text` joins; `encodings`, what Pandoc's CLI logs
 *   of them before it reads.
 * @returns {{doc: Document | null, diagnostics: Diagnostic[]}}
 */
function diagnose(
  text,
  place,
  {
    tabStop,
    extensions,
    sources,
    template,
    pinned = false,
    quote,
    info = false,
    noMetadata = false,
    encodings = [],
  },
) {
  const how = { template, pinned, quote };
  // The misread check re-reads pieces of the text: `sources`' offsets are
  // the whole text's.
  const reader = { tabStop, extensions };
  let doc;
  try {
    doc = readMarkdown(text, { ...reader, sources });
  } catch (e) {
    if (!(e instanceof PandocError)) throw e;
    // Pandoc reads nothing: its failure is all there is to report, beside
    // what its CLI logs first.
    const { name: type, message, start, end, detail } = e;
    const msg = /** @type {Message} */ ({
      type,
      message,
      start,
      end,
      ...detail,
    });
    const unread = readFor(null, text, place, how);
    const diagnostics = [...encodings, msg].map((m) =>
      diagnostic(
        /** @type {Rule} */ (ruleOf(m.type)),
        m,
        unread,
        place,
        text,
        how,
      ),
    );
    return { doc: null, diagnostics };
  }
  const read = readFor(doc, text, place, how);
  const seen = new Set();
  const out = [];
  const messages = [
    ...encodings,
    ...doc.log,
    ...misreads(doc, text, reader),
    ...undefinedReferences(doc),
    ...(noMetadata ? doc.metadataBlocks.map(metadataInMarkdown) : []),
  ];
  for (const msg of messages) {
    const rule = ruleOf(msg.type);
    if (rule === undefined || (rule.severity === 'info' && !info)) continue;
    const key = JSON.stringify(msg);
    if (seen.has(key)) continue;
    seen.add(key);
    // The parser types a logged message's `type` as text; it has a rule here.
    const known = /** @type {Message} */ (msg);
    out.push(diagnostic(rule, known, read, place, text, how));
  }
  return { doc, diagnostics: out };
}

/**
 * What the rules read a message against, `doc` the document `text` reads as, or
 * null where Pandoc's read fails.
 *
 * @param {Document | null} doc
 * @param {string} text
 * @param {(offset: number) => Place} place
 * @param {TemplateOptions} options
 * @returns {Read}
 */
const readFor = (doc, text, place, { template, pinned = false, quote }) => ({
  where: (offset) => {
    const { path, line, column } = place(offset);
    return `${path}:${line}:${column}`;
  },
  slice: (start, end) => text.slice(start, end),
  definitions: doc?.definitions ?? [],
  firstWithId: (id, before) => firstWithId(doc?.blocks ?? [], id, before),
  written: (markdown) => inScalar(markdown, quote),
  template,
  pinned,
});

/**
 * `markdown` as its YAML scalar writes it: a backslash escapes in double
 * quotes, and a quote is doubled in single ones.
 *
 * @param {string} markdown
 * @param {'"' | "'" | undefined} quote The quote around the scalar, if any.
 * @returns {string}
 */
function inScalar(markdown, quote) {
  if (quote === '"') return markdown.replace(/[\\"]/g, '\\$&');
  if (quote === "'") return markdown.replaceAll("'", "''");
  return markdown;
}

/**
 * The rule for a message of type `type`; undefined where Pandoc logs one that no
 * rule reports. No type here ties `type` to the rule's own, so it is typed as
 * taking any message.
 *
 * @param {string} type
 * @returns {Rule | undefined}
 */
const ruleOf = (type) => RULES[type];

/**
 * The references and notes nothing defines, in a form that says one was meant:
 * a shortcut `[text]` is how prose writes `[sic]`, and goes unreported.
 *
 * @param {Document} doc
 * @returns {Message[]}
 */
function undefinedReferences(doc) {
  return doc.unresolved
    .filter((u) => u.form !== 'shortcut')
    .map(({ kind, ...u }) =>
      kind === 'note'
        ? { type: 'UndefinedNote', ...u }
        : { type: 'UndefinedReference', kind, ...u },
    );
}

/**
 * A metadata block, for a project that forbids metadata in its Markdown.
 *
 * @param {{kind: 'yaml' | 'title', start: number, end: number}} block
 * @returns {Message}
 */
const metadataInMarkdown = (block) => ({
  type: 'MetadataInMarkdown',
  ...block,
});

/**
 * A message as a diagnostic: its span kept to the file it starts in, and a
 * frame of the line it starts on, where its lines are the file's. A span
 * template's own severity, where its rule has one.
 *
 * @param {Rule} rule
 * @param {Message} msg
 * @param {Read} read
 * @param {(offset: number) => Place} place
 * @param {string} text
 * @param {TemplateOptions} how
 * @returns {Diagnostic}
 */
function diagnostic(rule, msg, read, place, text, { template, pinned }) {
  const from = place(msg.start);
  const lineEnd = text.indexOf('\n', msg.start);
  const until = Math.min(msg.end, lineEnd === -1 ? text.length : lineEnd);
  let to = place(Math.max(msg.end, msg.start));
  if (to.path !== from.path) to = place(Math.max(until, msg.start));
  const callouts = rule.callouts(msg, read);
  return {
    rule: rule.rule,
    severity: (template === 'span' && rule.spanSeverity) || rule.severity,
    source: from.path,
    start: from.offset,
    end: to.offset,
    line: from.line,
    column: from.column,
    endLine: to.line,
    endColumn: to.column,
    callouts: {
      ...withoutEmpty(callouts),
      ...(pinned
        ? {}
        : { verbatim: codeFrame(text, msg.start, msg.end, from.line) }),
    },
  };
}

/**
 * `callouts` without the empty ones; the problem never is.
 *
 * @param {Callouts} callouts
 * @returns {Callouts}
 */
const withoutEmpty = (callouts) =>
  /** @type {Callouts} */ (
    Object.fromEntries(Object.entries(callouts).filter(([, v]) => v.length > 0))
  );

/**
 * The offset of a line and column in `text`, from 1, a column a code point:
 * past a line's last column, the line's end; past the last line, the text's.
 *
 * @param {string} text
 * @param {{line: number, column: number}} place
 * @returns {number}
 */
function offsetAt(text, { line, column }) {
  let at = 0;
  for (let k = 1; k < line && at !== -1; k++) {
    at = text.indexOf('\n', at);
    if (at !== -1) at++;
  }
  if (at === -1) return text.length;
  let offset = at;
  for (
    let c = 1;
    c < column && offset < text.length && text[offset] !== '\n';
    c++
  ) {
    offset += /** @type {number} */ (text.codePointAt(offset)) > 0xffff ? 2 : 1;
  }
  return offset;
}

/**
 * The line and column of `offset` in `text`, from 1, a column a code point.
 *
 * @param {string} text
 * @param {number} offset
 * @returns {{line: number, column: number}}
 */
function lineAndColumn(text, offset) {
  let line = 1;
  let lineStart = 0;
  for (
    let i = text.indexOf('\n');
    i !== -1 && i < offset;
    i = text.indexOf('\n', i + 1)
  ) {
    line++;
    lineStart = i + 1;
  }
  return { line, column: [...text.slice(lineStart, offset)].length + 1 };
}

/**
 * The first heading with identifier `id` starting before `before`; null for
 * none.
 *
 * @param {Node[]} blocks
 * @param {string} id
 * @param {number} before
 * @returns {Node | null}
 */
function firstWithId(blocks, id, before) {
  const stack = [...blocks];
  /** @type {Node | null} */
  let first = null;
  while (stack.length > 0) {
    const node = stack.pop();
    if (Array.isArray(node)) {
      stack.push(...node);
      continue;
    }
    if (node === null || typeof node !== 'object') continue;
    if (node.t === 'Header' && node.c[1][0] === id && node.start < before) {
      if (first === null || node.start < first.start) first = node;
    }
    if (node.c !== undefined) stack.push(node.c);
  }
  return first;
}
