// Text as VS Code colors it: its grammar engine, its Markdown, HTML, TeX
// and YAML grammars (`vscode/`, by `make vscode-grammars`), and the extension's own.

import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import oniguruma from 'vscode-oniguruma';
import textmate from 'vscode-textmate';
import { GRAMMARS } from '../../src/grammar/grammars.js';

/** A piece of text and the scopes it has, outermost first. */
/** @typedef {{text: string, line: number, start: number, scopes: string[]}} Token */

const HERE = new URL('./vscode/', import.meta.url);

/** VS Code's grammars, by scope. */
const THEIRS = {
  'text.html.markdown': 'markdown',
  'text.html.derivative': 'html-derivative',
  'text.html.basic': 'html',
  'text.tex': 'TeX',
  'text.tex.latex': 'LaTeX',
  'source.yaml': 'yaml',
  'source.yaml.1.2': 'yaml-1.2',
  'source.yaml.embedded': 'yaml-embedded',
};

const OURS = Object.fromEntries(
  Object.values(GRAMMARS).map(({ grammar }) => [grammar.scopeName, grammar]),
);

const wasm = createRequire(import.meta.url).resolve(
  'vscode-oniguruma/release/onig.wasm',
);
await oniguruma.loadWASM(readFileSync(wasm));

/**
 * VS Code's grammars, with the extension's added where its manifest says.
 *
 * @type {import('vscode-textmate').Registry}
 */
const registry = new textmate.Registry({
  onigLib: Promise.resolve({
    createOnigScanner: (patterns) => new oniguruma.OnigScanner(patterns),
    createOnigString: (text) => new oniguruma.OnigString(text),
  }),
  async loadGrammar(scope) {
    if (scope in OURS) {
      return textmate.parseRawGrammar(JSON.stringify(OURS[scope]), 'ours.json');
    }
    if (!(scope in THEIRS)) return null;
    const file = new URL(`${THEIRS[scope]}.tmLanguage.json`, HERE);
    return textmate.parseRawGrammar(readFileSync(file, 'utf8'), file.pathname);
  },
  getInjections: (scope) =>
    Object.values(GRAMMARS)
      .filter(({ into }) => into.includes(scope))
      .map(({ grammar }) => grammar.scopeName),
});

const LANGUAGES = {
  markdown: await registry.loadGrammar('text.html.markdown'),
  yaml: await registry.loadGrammar('source.yaml'),
};

/**
 * The tokens of `text`, in order.
 *
 * @param {string} text
 * @param {'markdown' | 'yaml'} [language]
 * @returns {Token[]}
 */
export function tokensOf(text, language = 'markdown') {
  const grammar = /** @type {import('vscode-textmate').IGrammar} */ (
    LANGUAGES[language]
  );
  let state = textmate.INITIAL;
  return text.split('\n').flatMap((written, line) => {
    const { tokens, ruleStack } = grammar.tokenizeLine(written, state);
    state = ruleStack;
    return tokens.map(({ startIndex: start, endIndex, scopes }) => ({
      text: written.slice(start, endIndex),
      line,
      start,
      scopes,
    }));
  });
}

// What kind of thing a scope names, by how it starts.
const KINDS = [
  ['keyword.control', 'fence'],
  ['entity.name.type.class', 'class'],
  ['entity.name.type.format', 'format'],
  ['entity.other.attribute-name.id', 'id'],
  ['entity.other.attribute-name', 'attribute'],
  ['entity.other.inherited-class', 'parent'],
  ['entity.name.type', 'type'],
  ['support.type', 'type'],
  ['constant.numeric', 'number'],
  ['storage.modifier', 'tag'],
  ['constant.language', 'flag'],
  ['markup.underline.link', 'link'],
  ['string', 'value'],
];

/**
 * What the extension marks in `text`: each piece, after its kind.
 *
 * @param {string} text
 * @param {'markdown' | 'yaml'} [language]
 * @returns {string[]} `class .note` and the like.
 */
export const kindsOf = (text, language) =>
  tokensOf(text, language).flatMap(({ text: piece, scopes }) => {
    const own = scopes.filter((scope) => scope.includes('.pandoc'));
    const kind = KINDS.find(([start]) =>
      own.some((scope) => scope.startsWith(start)),
    );
    return kind ? `${kind[1]} ${piece}` : [];
  });
