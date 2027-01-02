// The languages VS Code has grammars for, by the names Pandoc's markup gives them.
// Each is the names, the grammar, and the name VS Code has for the language.

/** @typedef {[names: string, grammar: string, language: string]} Language */

/** @type {Language} */
export const LATEX = ['(?:la)?tex', 'text.tex.latex', 'latex'];

const HTML = 'text.html.basic';

/**
 * By a code block's class, `{.python .numberLines}`, the first to match. VS Code
 * colors some of these itself, by how a class starts, `.python3` too, and so takes
 * JSON for JavaScript and Ruby for R. The others it leaves plain.
 *
 * @type {Language[]}
 */
export const CLASSES = [
  [String.raw`bash[\w\-]*`, 'source.shell', 'shellscript'],
  ['html', HTML, 'html'],
  ['jsonc', 'source.json.comments', 'jsonc'],
  [String.raw`json[\w\-]*`, 'source.json', 'json'],
  [String.raw`js[\w\-]*`, 'source.js', 'javascript'],
  [String.raw`julia[\w\-]*`, 'source.julia', 'julia'],
  LATEX,
  ['markdown|md', 'text.html.markdown', 'markdown'],
  [String.raw`python[\w\-]*`, 'source.python', 'python'],
  ['r', 'source.r', 'r'],
  ['ruby', 'source.ruby', 'ruby'],
  [String.raw`rust[\w\-]*`, 'source.rust', 'rust'],
  ['ya?ml', 'source.yaml', 'yaml'],
];

/**
 * By a raw attribute's format, `{=latex}`.
 *
 * @type {Language[]}
 */
export const FORMATS = [LATEX, ['html[45]?', HTML, 'html']];
