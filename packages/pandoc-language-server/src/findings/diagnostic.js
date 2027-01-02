// A finding as the protocol has it.

import { messageOf } from '@knight-owl-llc/pandoc-lint';
import { DiagnosticSeverity, uinteger } from 'vscode-languageserver/node';
import { TextDocument } from 'vscode-languageserver-textdocument';

/** @typedef {import('vscode-languageserver/node').Diagnostic} Diagnostic */
/** @typedef {import('vscode-languageserver/node').Range} Range */
/** @typedef {import('../checks.js').Severity} Severity */

const RULES =
  'https://github.com/knight-owl-dev/prettier-plugin-pandoc/blob/main/packages/pandoc-lint/README.md#rules';

/** @type {Record<Exclude<Severity, 'off'>, DiagnosticSeverity>} */
const SEVERITY = {
  error: DiagnosticSeverity.Error,
  warning: DiagnosticSeverity.Warning,
  information: DiagnosticSeverity.Information,
  hint: DiagnosticSeverity.Hint,
};

/**
 * Two offsets into `text` as lines and characters.
 *
 * @param {string} text
 * @returns {(span: {start: number, end: number}) => Range}
 */
export function rangesIn(text) {
  const document = TextDocument.create('', '', 0, text);
  return ({ start, end }) => ({
    start: document.positionAt(start),
    end: document.positionAt(end),
  });
}

/**
 * `range` to the end of its first line, where it goes on: what is wrong with a div
 * never closed is its first line, not all that follows.
 *
 * @param {Range} range
 * @returns {Range}
 */
const firstLineOf = ({ start, end }) => ({
  start,
  // The protocol takes a character past the end of a line for its end.
  end:
    end.line === start.line
      ? end
      : { line: start.line, character: uinteger.MAX_VALUE },
});

/**
 * One of the lint's findings, in its own words.
 *
 * @param {import('@knight-owl-llc/pandoc-lint').Diagnostic} finding
 * @param {Exclude<Severity, 'off'>} severity
 * @param {ReturnType<typeof rangesIn>} rangeOf In the file it is in.
 * @returns {Diagnostic}
 */
export const ofLint = (finding, severity, rangeOf) => ({
  range: firstLineOf(rangeOf(finding)),
  severity: SEVERITY[severity],
  code: finding.rule,
  codeDescription: { href: RULES },
  source: 'pandoc-lint',
  message: messageOf(finding),
});

/**
 * A mistake in one of the project's own files.
 *
 * @param {import('../project/config.js').Mistake} mistake
 * @param {ReturnType<typeof rangesIn>} rangeOf In the file it is in.
 * @returns {Diagnostic}
 */
export const ofMistake = (mistake, rangeOf) => ({
  range: rangeOf(mistake),
  severity: SEVERITY[mistake.severity],
  source: 'pandoc-language-server',
  message: mistake.message,
});
