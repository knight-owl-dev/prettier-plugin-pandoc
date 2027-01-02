// What there is to report of a project: the lint's findings in its manuscripts,
// by the severities it gives them, and the mistakes in its own files.

import { relative, sep } from 'node:path';
import { lint } from '@knight-owl-llc/pandoc-lint';
import { CHECKS } from '../checks.js';
import { ofLint, ofMistake, rangesIn } from './diagnostic.js';
import { hiddenIn } from './hidden.js';

/** @typedef {import('vscode-languageserver/node').Diagnostic} Diagnostic */
/** @typedef {import('../checks.js').Severity} Severity */
/** @typedef {import('../project/project.js').Chapter} Chapter */
/** @typedef {import('../project/project.js').Project} Project */

/**
 * The findings of each file of `project`, by path; none is an empty list.
 *
 * @param {Project} project
 * @returns {Map<string, Diagnostic[]>}
 */
export function findingsIn(project) {
  const found = project.manuscripts.flatMap((m) => inManuscript(m, project));
  const mistakes = project.own.map(({ path, text, mistakes }) => {
    const rangeOf = rangesIn(text);
    return { path, findings: mistakes.map((m) => ofMistake(m, rangeOf)) };
  });
  return new Map(
    [...found, ...mistakes].map(({ path, findings }) => [path, findings]),
  );
}

/**
 * The findings of each of `chapters`, read as one document.
 *
 * @param {Chapter[]} chapters
 * @param {Project} project
 * @returns {{path: string, findings: Diagnostic[]}[]}
 */
function inManuscript(chapters, { root, exclude, diagnostics }) {
  /** @type {(rule: string) => Severity} */
  const severityOf = (rule) =>
    diagnostics.get(rule) ?? CHECKS.get(rule) ?? 'off';
  // Named from the root, as messages name them.
  const files = chapters.map((chapter) => ({
    ...chapter,
    path: relative(root, chapter.path).split(sep).join('/'),
  }));
  const all = lint(files, {
    info: true,
    noMetadata: severityOf('metadata-in-markdown') !== 'off',
  });
  const hidden = hiddenIn(files, exclude);
  return files.map((file, k) => {
    const rangeOf = rangesIn(file.text);
    const findings = all.flatMap((finding) => {
      if (finding.source !== file.path) return [];
      if (hidden[k](finding.start) && !holdsUpOthers(finding, files)) return [];
      const severity = severityOf(finding.rule);
      return severity === 'off' ? [] : [ofLint(finding, severity, rangeOf)];
    });
    return { path: chapters[k].path, findings };
  });
}

/**
 * Whether a finding leaves the other files of its manuscript unread: where Pandoc
 * stops, it reads none of them.
 *
 * @param {import('@knight-owl-llc/pandoc-lint').Diagnostic} finding
 * @param {unknown[]} files
 * @returns {boolean}
 */
const holdsUpOthers = ({ rule }, files) =>
  rule === 'pandoc-parse-error' && files.length > 1;
