// What a grammar is made of, as VS Code reads one.

/** @typedef {Record<number, {name?: string, patterns?: Rule[]}>} Captures */

/**
 * A TextMate rule: a pattern, or two with others between them.
 *
 * @typedef {object} Rule
 * @property {string} [name] The scope of what it matches.
 * @property {string} [contentName] The scope of what is between its patterns.
 * @property {string} [include] Another grammar, or a rule of one, in its place.
 * @property {string} [match]
 * @property {string} [begin]
 * @property {string} [end]
 * @property {string} [while]
 * @property {Captures} [captures]
 * @property {Captures} [beginCaptures]
 * @property {Captures} [endCaptures]
 * @property {Rule[]} [patterns]
 */

/**
 * A grammar that adds to others, where its selector says.
 *
 * @typedef {object} Grammar
 * @property {string} scopeName
 * @property {string} injectionSelector
 * @property {Rule[]} patterns
 */

export {};
