// The classes and attributes Pandoc itself gives a meaning to: the lowest layer.
// They are written in annotations.md.

import { readAnnotations } from '../read/annotations.js';
import { SOURCE } from './source.js';

/**
 * Pandoc's own declarations.
 *
 * @type {import('../read/annotations.js').Annotations}
 */
export const PANDOC = readAnnotations(SOURCE, { source: 'pandoc' });
