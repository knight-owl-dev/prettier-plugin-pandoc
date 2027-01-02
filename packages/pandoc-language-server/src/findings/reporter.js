// What an editor is told of each file: what every project it is in finds there. One
// that leaves them all has its findings taken back.

import { findingsIn } from './findings.js';

/** @typedef {import('vscode-languageserver/node').Diagnostic} Diagnostic */
/** @typedef {import('../project/projects.js').Projects} Projects */

/** Reports the findings of projects to an editor. */
export class Reporter {
  /** @type {Projects} */
  #projects;
  /** @type {(path: string, findings: Diagnostic[]) => void} */
  #send;
  /**
   * The findings last reported of each project, by its root and then by file.
   *
   * @type {Map<string, Map<string, Diagnostic[]>>}
   */
  #found = new Map();

  /**
   * One with nothing reported yet.
   *
   * @param {Projects} projects
   * @param {(path: string, findings: Diagnostic[]) => void} send
   */
  constructor(projects, send) {
    this.#projects = projects;
    this.#send = send;
  }

  /**
   * Check the project at `root` and report what there is now.
   *
   * @param {string} root
   * @returns {void}
   */
  check(root) {
    const project = this.#projects.read(root);
    const before = this.#found.get(root) ?? new Map();
    const now = project ? findingsIn(project) : new Map();
    if (project) this.#found.set(root, now);
    else this.#found.delete(root);
    for (const path of new Set([...before.keys(), ...now.keys()])) {
      this.#send(path, this.#findingsAt(path));
    }
  }

  /**
   * What the projects find in the file at `path`, each thing once.
   *
   * @param {string} path
   * @returns {Diagnostic[]}
   */
  #findingsAt(path) {
    const all = [...this.#found.values()].flatMap(
      (found) => found.get(path) ?? [],
    );
    return [...new Map(all.map((d) => [JSON.stringify(d), d])).values()];
  }
}
