// A project's `.pandoc-ls.yaml`: what it says, and the mistakes in it. Each is
// reported at its place, and the rest still read.

import { isMap, isScalar, isSeq, parseDocument } from 'yaml';
import { CHECKS, SEVERITIES, TO_COME } from '../checks.js';

/** @typedef {import('yaml').ParsedNode} YamlNode */
/** @typedef {import('../checks.js').Severity} Severity */

/** The config's name, at the root of the project it is for. */
export const CONFIG = '.pandoc-ls.yaml';

/**
 * A mistake in one of the project's own files, and its span there.
 *
 * @typedef {{start: number, end: number, message: string, severity: 'error' | 'warning'}} Mistake
 */

/**
 * A path as a file of the project writes it, and its span there.
 *
 * @typedef {{path: string, start: number, end: number}} Named
 */

/**
 * What a config says.
 *
 * @typedef {object} Config
 * @property {Named[] | Named | null} files The chapters, or the file that lists
 *   them; null where each Markdown file stands alone.
 * @property {string[]} exclude
 * @property {Map<string, Severity>} diagnostics
 * @property {Mistake[]} mistakes
 */

/**
 * A key's value, null where it has none yet; where its name is; and where its
 * mistakes go.
 *
 * @typedef {{key: YamlNode, value: YamlNode | null, mistakes: Mistake[]}} Entry
 */

// `library` and `annotations` are for features to come: nothing reads them yet.
const KEYS = ['files', 'exclude', 'diagnostics', 'library', 'annotations'];

const MARKDOWN = /\.(?:md|markdown)$/i;

/**
 * The config `text` holds. One that is no YAML, or no map, checks nothing.
 *
 * @param {string} text
 * @returns {Config}
 */
export function readConfig(text) {
  const { contents, errors } = parseDocument(text, { prettyErrors: false });
  if (errors.length > 0) return unread(errors.map(syntaxMistake));
  if (isNothing(contents)) return configOf(new Map(), []);
  if (!isMap(contents)) {
    return unread([mistakeAt(contents, 'the config is not a map of keys')]);
  }
  /** @type {Mistake[]} */
  const mistakes = [];
  const entries = new Map(
    contents.items.map(({ key, value }) => [
      textOf(key),
      { key, value: isNothing(value) ? null : value, mistakes },
    ]),
  );
  for (const [name, { key }] of entries) {
    if (KEYS.includes(name ?? '')) continue;
    mistakes.push(
      mistakeAt(key, `unknown key '${name}': not one of ${KEYS.join(', ')}`),
    );
  }
  return configOf(entries, mistakes);
}

/**
 * The config with these entries, and the mistakes found reading them.
 *
 * @param {Map<string | null, Entry>} entries
 * @param {Mistake[]} mistakes
 * @returns {Config}
 */
const configOf = (entries, mistakes) => ({
  files: filesOf(entries.get('files')),
  exclude: pathsOf(entries.get('exclude')).map(({ path }) => path),
  diagnostics: severitiesOf(entries.get('diagnostics')),
  mistakes,
});

/**
 * A config that says nothing for its mistakes: no chapters, so that nothing is
 * checked.
 *
 * @param {Mistake[]} mistakes
 * @returns {Config}
 */
const unread = (mistakes) => ({ ...configOf(new Map(), mistakes), files: [] });

/**
 * What `files` names: a list of chapters, or the file that has one.
 *
 * @param {Entry | undefined} entry
 * @returns {Named[] | Named | null}
 */
function filesOf(entry) {
  if (!entry?.value) return null;
  const path = textOf(entry.value);
  if (path === null) return pathsOf(entry);
  if (MARKDOWN.test(path)) {
    entry.mistakes.push(
      mistakeAt(
        entry.value,
        `'files' names one file, the list of the chapters, and ${path} is Markdown\nTo check it alone, write a list: [${path}]`,
      ),
    );
    return [];
  }
  return named(entry.value, path);
}

/**
 * The paths in a list; a mistake for an item that is none, or where there is no
 * list.
 *
 * @param {Entry | undefined} entry
 * @returns {Named[]}
 */
function pathsOf(entry) {
  if (!entry?.value) return [];
  const { key, value, mistakes } = entry;
  if (!isSeq(value)) {
    mistakes.push(mistakeAt(key, `'${textOf(key)}' is not a list of paths`));
    return [];
  }
  return value.items.flatMap((item) => {
    if (isNothing(item)) return [];
    const path = textOf(item);
    if (path) return [named(item, path)];
    mistakes.push(mistakeAt(item, 'not a path'));
    return [];
  });
}

/**
 * The severity `diagnostics` gives each check it names; a mistake for a name or
 * a severity there isn't.
 *
 * @param {Entry | undefined} entry
 * @returns {Map<string, Severity>}
 */
function severitiesOf(entry) {
  /** @type {Map<string, Severity>} */
  const out = new Map();
  if (!entry?.value) return out;
  const { key, value, mistakes } = entry;
  if (!isMap(value)) {
    mistakes.push(mistakeAt(key, "'diagnostics' is not a map of checks"));
    return out;
  }
  for (const { key: check, value: given } of value.items) {
    const name = textOf(check) ?? '';
    if (!CHECKS.has(name) && !TO_COME.includes(name)) {
      mistakes.push(mistakeAt(check, `unknown check '${name}'`));
      continue;
    }
    if (isNothing(given)) continue;
    const severity = SEVERITIES.find((s) => s === textOf(given));
    if (severity) out.set(name, severity);
    else {
      mistakes.push(
        mistakeAt(given, `not a severity: one of ${SEVERITIES.join(', ')}`),
      );
    }
  }
  return out;
}

/**
 * A scalar's text as written, its quotes aside; null for any other node.
 *
 * @param {YamlNode | null} node
 * @returns {string | null}
 */
const textOf = (node) =>
  isScalar(node) ? String(node.source ?? node.value) : null;

/**
 * Whether a key has no value yet, or a document nothing in it.
 *
 * @param {YamlNode | null} node
 * @returns {node is null}
 */
const isNothing = (node) =>
  node === null || (isScalar(node) && node.value === null);

/**
 * The path `node` writes, and where.
 *
 * @param {YamlNode} node
 * @param {string} path
 * @returns {Named}
 */
const named = ({ range: [start, end] }, path) => ({ path, start, end });

/**
 * A warning at `node`.
 *
 * @param {YamlNode} node
 * @param {string} message
 * @returns {Mistake}
 */
const mistakeAt = ({ range: [start, end] }, message) => ({
  start,
  end,
  message,
  severity: 'warning',
});

/**
 * What makes the config no YAML.
 *
 * @param {import('yaml').YAMLError} error
 * @returns {Mistake}
 */
const syntaxMistake = ({ message, pos: [start, end] }) => ({
  start,
  end,
  message,
  severity: 'error',
});
