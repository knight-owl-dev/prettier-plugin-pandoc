// What a text's annotations declare, comment by comment. `declarations.js` reads
// each tag's parts; `../resolve/` adds what is inherited or in another file.

import { commentsOf } from './comments.js';
import { classOf, elementsOf, typeOf, unknown } from './declarations.js';
import { annotationIn, nearest, TAGS } from './tags.js';

/** @typedef {import('./comments.js').Line} Line */
/** @typedef {import('./declarations.js').Attribute} Attribute */
/** @typedef {import('./declarations.js').ClassDeclaration} ClassDeclaration */
/** @typedef {import('./declarations.js').ElementDeclaration} ElementDeclaration */
/** @typedef {import('./declarations.js').Place} Place */
/** @typedef {import('./declarations.js').TypeDeclaration} TypeDeclaration */
/** @typedef {import('./declarations.js').Reading} Reading */
/** @typedef {import('./tags.js').Tag} Tag */

/** @typedef {Place & {message: string}} Warning */

/**
 * What a text declares, and the mistakes in it.
 *
 * @typedef {object} Annotations
 * @property {ClassDeclaration[]} classes
 * @property {ElementDeclaration[]} elements
 * @property {TypeDeclaration[]} types
 * @property {Warning[]} warnings
 */

/**
 * The annotations in `text`, Markdown or YAML. Throws `pandoc-parser`'s
 * `PandocParseError` where Pandoc can't read the Markdown.
 *
 * @param {string} text
 * @param {{format?: 'markdown' | 'yaml', source?: string, tabStop?: number}} [options]
 *   `source` names the text, for its declarations and warnings to carry.
 * @returns {Annotations}
 */
export function readAnnotations(text, options = {}) {
  const { format = 'markdown', source = '', tabStop } = options;
  const read = commentsOf(text, { format, tabStop }).map(({ lines, at }) => {
    const declared = declaredIn(lines, source);
    return at === undefined ? declared : placedAt(declared, at);
  });
  return {
    classes: read.flatMap((a) => a.classes),
    elements: read.flatMap((a) => a.elements),
    types: read.flatMap((a) => a.types),
    warnings: read.flatMap((a) => a.warnings),
  };
}

/**
 * What one comment declares: nothing, where it is no annotation.
 *
 * @param {Line[]} comment
 * @param {string} source
 * @returns {Annotations}
 */
function declaredIn(comment, source) {
  const { description, tags } = annotationIn(comment) ?? NOTHING;
  /** @type {Warning[]} */
  const warnings = [];
  /** @type {Reading} */
  const reading = {
    source,
    warn({ start, end }, message) {
      warnings.push({ source, start, end, message });
    },
  };
  const known = tags.filter((tag) => isKnown(tag, reading));
  const { subject, own } = subjectOf(known, reading);
  return {
    classes: named('class', subject).flatMap(
      (tag) => classOf(tag, description, own, reading) ?? [],
    ),
    elements: named('element', subject).flatMap((tag) =>
      elementsOf(tag, own, reading),
    ),
    types: named('type', known).flatMap((tag) => typeOf(tag, reading) ?? []),
    warnings,
  };
}

/**
 * The tags of one name.
 *
 * @param {string} name
 * @param {Tag[]} tags
 * @returns {Tag[]}
 */
const named = (name, tags) => tags.filter((tag) => tag.name === name);

/** @type {{description: Line[], tags: Tag[]}} */
const NOTHING = { description: [], tags: [] };

/**
 * `annotations` with everything in them at one offset.
 *
 * @param {Annotations} annotations
 * @param {number} at
 * @returns {Annotations}
 */
function placedAt({ classes, elements, types, warnings }, at) {
  const place = { start: at, end: at };
  /** @type {<T extends {attributes: Attribute[]}>(d: T) => T} */
  const whole = (d) => ({
    ...d,
    ...place,
    attributes: d.attributes.map((a) => ({ ...a, ...place })),
  });
  return {
    classes: classes.map(whole),
    elements: elements.map(whole),
    types: types.map((t) => ({ ...t, ...place })),
    warnings: warnings.map((w) => ({ ...w, ...place })),
  };
}

/**
 * Whether a tag exists; a warning where it doesn't.
 *
 * @param {Tag} tag
 * @param {Reading} reading
 * @returns {boolean}
 */
function isKnown(tag, reading) {
  if (TAGS.includes(tag.name)) return true;
  reading.warn(
    tag,
    unknown('tag', `@${tag.name}`, nearest(tag.name, TAGS), '@'),
  );
  return false;
}

// The tags that say something of what a comment is about.
const ABOUT = ['attr', 'deprecated', 'see'];

/**
 * What a comment is about, its `@class` or `@element`, and the tags that say
 * something of it. A warning at a second one, and at such tags with none.
 *
 * @param {Tag[]} tags
 * @param {Reading} reading
 * @returns {{subject: Tag[], own: Tag[]}} `subject` is one tag, or none.
 */
function subjectOf(tags, reading) {
  const [first, second] = tags.filter(
    (t) => t.name === 'class' || t.name === 'element',
  );
  if (second) {
    reading.warn(
      second,
      'a comment has one @class or @element: this one is skipped',
    );
  }
  const until = second ? tags.indexOf(second) : tags.length;
  const own = tags.slice(0, until).filter((t) => ABOUT.includes(t.name));
  if (!first) {
    for (const tag of own) {
      reading.warn(tag, `@${tag.name} in a comment with no @class or @element`);
    }
  }
  return { subject: first ? [first] : [], own };
}
