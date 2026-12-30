// Display width as Pandoc measures it: a wide character or an emoji counts
// 2, a combining mark or a control 0, any other character 1, an ambiguous
// one too. Simple and multiline tables split their lines into columns by it.
//
// Ported from doclayout's `Text.DocLayout`, its narrow context.

import { codePoint } from './code-points.js';
import { BASE_EMOJIS, UNICODE_SPEC } from './text-width-table.js';

const ZWJ = 0x200d;
const VARIATION = 0xfe0f;

/**
 * How wide a character counts: narrow, wide, combining, a control, the
 * joiner, the emoji variation selector or a skin tone.
 *
 * @see Text.DocLayout.UnicodeWidth
 * @typedef {'N' | 'W' | 'C' | 'X' | 'J' | 'V' | 'S'} WidthClass
 */

/**
 * A test of a code point and what it gives, a class or guards of its own:
 * `['<=', to, then]`, `['=', cp, then]`, `['in', from, to, then]` or
 * `['else', then]`. `then` is a `Then`, typed `unknown`: TypeScript 6 takes
 * no JSDoc type that holds itself.
 *
 * @typedef {['<=' | '=', number, unknown] | ['in', number, number, unknown] | ['else', unknown]} Guard
 * @typedef {WidthClass | Guard[]} Then
 */

/**
 * Whether `cp` is an emoji skin tone.
 *
 * @see Text.DocLayout.isSkinToneModifier
 * @param {number} cp
 * @returns {boolean}
 */
const isSkinTone = (cp) => cp >= 0x1f3fb && cp <= 0x1f3ff;

/**
 * The width class of each range of code points, by its first: the spec's,
 * an ambiguous width narrow, runs of one class merged, and the joiner and
 * emoji modifiers classes of their own, the class before each restored
 * after it.
 *
 * @see Text.DocLayout.unicodeRangeMap
 * @see Text.DocLayout.addEmojiClasses
 * @type {{starts: number[], widths: WidthClass[]}}
 */
const RANGES = (() => {
  const map = new Map();
  let last;
  for (const [cp, spec] of UNICODE_SPEC) {
    const width = spec === 'A' ? 'N' : spec;
    if (width !== last) map.set(cp, width);
    last = width;
  }
  /** @type {[number, number, WidthClass][]} */
  const modifiers = [
    [0x1f3fb, 0x1f3ff, 'S'],
    [VARIATION, VARIATION, 'V'],
    [ZWJ, ZWJ, 'J'],
  ];
  for (const [from, to, width] of modifiers) {
    const keys = [...map.keys()].sort((x, y) => x - y);
    const i = lastAtOrBelow(keys, from);
    const before = i < 0 ? undefined : map.get(keys[i]);
    map.set(from, width);
    if (before !== undefined && !map.has(to + 1)) map.set(to + 1, before);
  }
  const starts = [...map.keys()].sort((a, b) => a - b);
  return { starts, widths: starts.map((cp) => map.get(cp)) };
})();

/**
 * The index of the last of the sorted `keys` at or below `cp`; -1 for none.
 *
 * @see Text.DocLayout.unicodeWidth
 * @param {number[]} keys One at least.
 * @param {number} cp
 * @returns {number}
 */
function lastAtOrBelow(keys, cp) {
  let [lo, hi] = [0, keys.length - 1];
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1;
    if (keys[mid] <= cp) lo = mid;
    else hi = mid - 1;
  }
  return keys[lo] <= cp ? lo : -1;
}

/**
 * The width class of `cp` in the ranges: a control where none holds it.
 *
 * @see Text.DocLayout.unicodeWidth
 * @param {number} cp
 * @returns {WidthClass}
 */
function rangeClass(cp) {
  const i = lastAtOrBelow(RANGES.starts, cp);
  return i < 0 ? 'X' : RANGES.widths[i];
}

/**
 * doclayout's shortcuts for common blocks, in order, which Pandoc reads
 * before the ranges and which disagree with them in places.
 *
 * @see Text.DocLayout.updateMatchStateNarrow
 * @type {Guard[]}
 */
const SHORTCUTS = [
  ['<=', 0x1f, 'X'],
  ['<=', 0x7e, 'N'],
  ['<=', 0x9f, 'X'],
  ['=', 0xad, 'X'],
  ['<=', 0x2ff, 'N'],
  ['<=', 0x36f, 'C'],
  ['in', 0x3250, 0xa4cf, 'W'],
  [
    'in',
    0x600,
    0x6ff,
    [
      ['<=', 0x605, 'X'],
      ['<=', 0x60f, 'N'],
      ['<=', 0x61a, 'C'],
      ['=', 0x61b, 'N'],
      ['<=', 0x61c, 'X'],
      ['<=', 0x64a, 'N'],
      ['<=', 0x65f, 'C'],
      ['=', 0x670, 'C'],
      ['<=', 0x6d5, 'N'],
      ['<=', 0x6dc, 'C'],
      ['=', 0x6dd, 'X'],
      ['=', 0x6de, 'N'],
      ['<=', 0x6e4, 'C'],
      ['<=', 0x6e6, 'N'],
      ['=', 0x6e9, 'N'],
      ['<=', 0x6ed, 'C'],
      ['else', 'N'],
    ],
  ],
  [
    'in',
    0x900,
    0x97f,
    [
      ['<=', 0x902, 'C'],
      ['<=', 0x939, 'N'],
      ['=', 0x93a, 'C'],
      ['=', 0x93c, 'C'],
      ['<=', 0x940, 'N'],
      ['<=', 0x948, 'C'],
      ['=', 0x94d, 'C'],
      ['<=', 0x950, 'N'],
      ['<=', 0x957, 'C'],
      ['=', 0x962, 'C'],
      ['=', 0x963, 'C'],
      ['else', 'N'],
    ],
  ],
  [
    'in',
    0x980,
    0xa02,
    [
      ['=', 0x981, 'C'],
      ['=', 0x9bc, 'C'],
      ['<=', 0x9c0, 'N'],
      ['<=', 0x9c4, 'C'],
      ['=', 0x9cd, 'C'],
      ['<=', 0x9e1, 'N'],
      ['<=', 0x9e3, 'C'],
      ['<=', 0x9fd, 'N'],
      ['else', 'C'],
    ],
  ],
  [
    'in',
    0x370,
    0x58f,
    [
      ['<=', 0x482, 'N'],
      ['<=', 0x489, 'C'],
      ['else', 'N'],
    ],
  ],
  [
    'in',
    0x2e80,
    0x324f,
    [
      ['<=', 0x3029, 'W'],
      ['<=', 0x302d, 'C'],
      ['=', 0x303f, 'N'],
      ['<=', 0x3096, 'W'],
      ['<=', 0x309a, 'C'],
      ['<=', 0x3247, 'W'],
      ['else', 'N'],
    ],
  ],
  ['in', 0xac00, 0xd7a3, 'W'],
  [
    'in',
    0xc00,
    0xc80,
    [
      ['=', 0xc00, 'C'],
      ['=', 0xc04, 'C'],
      ['<=', 0xc39, 'N'],
      ['=', 0xc3d, 'N'],
      ['<=', 0xc40, 'C'],
      ['<=', 0xc44, 'N'],
      ['<=', 0xc56, 'C'],
      ['=', 0xc62, 'C'],
      ['=', 0xc63, 'C'],
      ['else', 'N'],
    ],
  ],
  [
    'in',
    0xb80,
    0xbff,
    [
      ['<=', 0xb82, 'C'],
      ['=', 0xbc0, 'C'],
      ['=', 0xbcd, 'C'],
      ['else', 'N'],
    ],
  ],
  [
    'in',
    0xe00,
    0xe7f,
    [
      ['=', 0xe31, 'C'],
      ['in', 0xe34, 0xe3a, 'C'],
      ['in', 0xe47, 0xe4e, 'C'],
      ['else', 'N'],
    ],
  ],
  ['=', ZWJ, 'J'],
  ['=', VARIATION, 'V'],
  ['in', 0xf900, 0xfaff, 'W'],
  ['in', 0xff01, 0xff60, 'W'],
  ['in', 0xffe0, 0xffe6, 'W'],
  ['in', 0x20000, 0x3ffff, 'W'],
  ['in', 0x1f3fb, 0x1f3ff, 'S'],
];

/**
 * The class the first guard holding `cp` gives; undefined for none.
 *
 * @see Text.DocLayout.updateMatchStateNarrow
 * @param {Guard[]} guards
 * @param {number} cp
 * @returns {WidthClass | undefined}
 */
function guarded(guards, cp) {
  for (const guard of guards) {
    const [op, a, b] = guard;
    const holds =
      op === 'else' ||
      (op === '<=' && cp <= a) ||
      (op === '=' && cp === a) ||
      (op === 'in' && cp >= a && cp <= b);
    if (holds) {
      const then = /** @type {Then} */ (guard.at(-1));
      return typeof then === 'string' ? then : guarded(then, cp);
    }
  }
  return undefined;
}

/**
 * The width class of `cp`, by the shortcuts, then by the ranges.
 *
 * @see Text.DocLayout.updateMatchStateNarrow
 * @param {number} cp
 * @returns {WidthClass}
 */
const widthClass = (cp) => guarded(SHORTCUTS, cp) ?? rangeClass(cp);

// Bits of what an emoji's first code point takes after it.
const TAKES_VARIATION = 1;
const TAKES_SKIN_TONE = 2;

/**
 * Each base emoji's first code point, and the modifiers it takes: its
 * flags, or'd over every emoji it starts.
 *
 * @see Text.DocLayout.emojiMap
 * @type {Map<number, number>}
 */
const EMOJI = (() => {
  const map = new Map();
  for (const emoji of BASE_EMOJIS) {
    const [first, second] = [...emoji].map((c) => c.codePointAt(0));
    let takes = 0;
    if (second === 0xfe0e || second === VARIATION) takes = TAKES_VARIATION;
    else if (second !== undefined && isSkinTone(second)) {
      takes = TAKES_SKIN_TONE;
    }
    map.set(first, (map.get(first) ?? 0) | takes);
  }
  return map;
})();

/**
 * A width count in progress: whether no character is read yet, the width
 * so far, the last code point read, and the width its group may still take
 * back.
 *
 * @see Text.DocLayout.MatchState
 * @typedef {{first: boolean, total: number, last: number, tentative: number}} MatchState
 */

/**
 * `state` after `cp`: an emoji modifier rewrites the width of the group
 * before it, a joiner drops it for the next emoji's.
 *
 * @see Text.DocLayout.resolveWidth
 * @param {MatchState} state
 * @param {number} cp
 * @returns {MatchState}
 */
function step({ first, total, last, tentative }, cp) {
  const settled = total + tentative;
  const width = (w) => ({
    first: false,
    total: settled,
    last: cp,
    tentative: w,
  });
  const regroup = (t) => ({ first: false, total: t, last: cp, tentative: 2 });
  const emoji = EMOJI.get(last);
  const takes = emoji ?? 0;
  switch (widthClass(cp)) {
    case 'N':
      return width(1);
    case 'W':
      return width(2);
    case 'C':
      return width(first ? 1 : 0);
    case 'J':
      return emoji !== undefined || last === VARIATION || isSkinTone(last)
        ? regroup(total - 2)
        : width(0);
    case 'V':
      return takes & TAKES_VARIATION ? regroup(total) : width(0);
    case 'S':
      return takes & TAKES_SKIN_TONE ? regroup(total) : width(2);
    default:
      return width(0);
  }
}

/**
 * The display width of `text`.
 *
 * @see Text.DocLayout.realLength
 * @param {string} text
 * @returns {number}
 */
export function realLength(text) {
  let state = { first: true, total: 0, last: 0x20, tentative: 0 };
  for (const c of text) state = step(state, codePoint(c));
  return state.total + state.tentative;
}

/**
 * The display width of the character `c`, read after another.
 *
 * @see Text.DocLayout.charWidth
 * @param {string} c
 * @returns {number}
 */
export function charWidth(c) {
  const state = { first: false, total: 0, last: 0x20, tentative: 0 };
  const { total, tentative } = step(state, codePoint(c));
  return total + tentative;
}
