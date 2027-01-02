// The projects an editor has files of: which there are, and which of them a change to
// a file bears on. A file may be in several.

import { basename, join, sep } from 'node:path';
import { CONFIG } from './config.js';
import { readProject, rootOf } from './project.js';
import { noting, textsOver } from './texts.js';

/** @typedef {import('../open-files.js').OpenFiles} OpenFiles */
/** @typedef {import('./project.js').Project} Project */

/** The projects read so far, by their roots, and those with a file open. */
export class Projects {
  /** @type {OpenFiles} */
  #open;
  /**
   * The files each project read last, those missing too, by its root.
   *
   * @type {Map<string, Set<string>>}
   */
  #reads = new Map();

  /**
   * One with nothing read yet.
   *
   * @param {OpenFiles} open
   */
  constructor(open) {
    this.#open = open;
  }

  /**
   * The project at `root`, read now; null where there is none.
   *
   * @param {string} root
   * @returns {Project | null}
   */
  read(root) {
    const { readText, reads } = noting(
      textsOver((path) => this.#open.textAt(path)),
    );
    const markdown = this.#open
      .markdown()
      .filter((path) => rootOf(path) === root);
    const project = readProject(root, readText, markdown);
    // One that goes may come back with its config.
    this.#reads.set(root, project ? reads : new Set([join(root, CONFIG)]));
    return project;
  }

  /**
   * The roots of the projects an edit to the file at `path` may bear on: those that
   * read it, and the one it is in.
   *
   * @param {string} path
   * @returns {Set<string>}
   */
  rootsOf(path) {
    return new Set([...this.#rootsReading(path), ...rootsAbove([path])]);
  }

  /**
   * The roots of the projects that a change on disk may bear on, to a file or to a
   * folder: editors may tell of a folder alone.
   *
   * @param {string} path
   * @returns {Set<string>}
   */
  rootsChangedBy(path) {
    const open = this.#open.all().map((file) => file.path);
    // A config that comes or goes moves files between projects.
    if (basename(path) === CONFIG) {
      return new Set([...this.#reads.keys(), ...rootsAbove(open)]);
    }
    // One may come with its folder, and what it reads isn't known yet.
    const inside = open.filter((file) => isIn(file, path));
    return new Set([...this.#rootsReading(path), ...rootsAbove(inside)]);
  }

  /**
   * The roots of the projects that read the file at `path`, or one in that folder.
   *
   * @param {string} path
   * @returns {string[]}
   */
  #rootsReading(path) {
    return [...this.#reads].flatMap(([root, reads]) =>
      reads.has(path) || [...reads].some((read) => isIn(read, path))
        ? [root]
        : [],
    );
  }
}

/**
 * The root of the project each file is in, where it is in one.
 *
 * @param {string[]} paths
 * @returns {string[]}
 */
const rootsAbove = (paths) => paths.flatMap((path) => rootOf(path) ?? []);

/**
 * Whether a path is in a folder.
 *
 * @param {string} path
 * @param {string} folder
 * @returns {boolean}
 */
const isIn = (path, folder) => path.startsWith(folder + sep);
