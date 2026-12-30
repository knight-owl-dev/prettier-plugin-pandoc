// The syntax of a JavaScript file, as prettier parses it: for the checks that
// run in the ci-tools image, on the prettier installed there.

// @ts-nocheck

import { execFileSync } from 'node:child_process';
import { realpathSync } from 'node:fs';
import { createRequire } from 'node:module';

/**
 * What a node has by its type, as Babel gives it: no type here ties the two.
 *
 * @typedef {any} Field
 */

/**
 * A node of a syntax tree, or a comment; its other fields are Babel's, by type.
 *
 * @typedef {{type: string, start: number, end: number, [key: string]: Field}} Node
 */

const PRETTIER = realpathSync(
  execFileSync('which', ['prettier'], { encoding: 'utf8' }).trim(),
);
const { parsers } = createRequire(PRETTIER)('prettier/plugins/babel');

/**
 * A module's statements, and its comments in order.
 *
 * @param {string} text
 * @param {string} path
 * @returns {{program: Node, comments: Node[]}}
 */
export const parse = (text, path) =>
  parsers.babel.parse(text, { filepath: path });
