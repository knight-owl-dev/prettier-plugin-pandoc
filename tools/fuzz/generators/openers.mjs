// Random div openers for the lint's fuzzers, each export a generator for one
// thing `../lint.mjs` checks. It gives the document and what is known of it. `r`
// is `random()` from `../cases.mjs`: a seed draws the same documents.

/** @typedef {import('../cases.mjs').Random} Random */
/** @typedef {import('../../../packages/pandoc-parser/src/index.js').Attr} Attr */

/**
 * A document that holds an opener, and where that starts.
 *
 * @typedef {{doc: string, at: number}} Opener
 */

/**
 * An attribute as written, and what it is: a class, an id, or a key and value.
 *
 * @typedef {{written: string, name?: string, id?: string, pair?: [string, string]}} Attribute
 */

// What closes the div each opener was meant to open.
const BODY = '\n\nx\n\n:::\n';

// What an opener may be made of, a space or a line break included.
const FRAGMENTS = [
  '.a',
  '#b',
  'k=v',
  't="x y"',
  'note',
  'Title',
  '{',
  '{',
  '}',
  '}',
  '{}',
  ' ',
  ' ',
  ' ',
  ' ',
  '\t',
  '\u00a0',
  '\n',
  '.2col',
  '#a/b',
  'c: #d',
  'a:b',
  'k: v',
  'w:50%',
  'x:y,',
  'q:"r s"',
  '12:30',
  'http://x.y',
  'title=',
  ' = ',
  '=html',
  '=',
  ':',
  ': ',
  ',',
  ';',
  '#',
  ' .5',
  '50%',
  '"',
  "'",
  '“x y”',
  'it’s',
  '\\',
  '-',
  '...',
  'é',
  ':::',
  ' :::',
];

/**
 * An opener of random fragments, under text or not.
 *
 * @param {Random} r
 * @returns {Opener}
 */
export function fragments({ below, pick }) {
  // Four spaces or more make it code.
  const indent = ' '.repeat(pick([0, 0, 0, 0, 0, below(6)]));
  const space = pick([' ', ' ', ' ', '']);
  const parts = Array.from({ length: 1 + below(9) }, () => pick(FRAGMENTS));
  const before = pick(['', '', '', 'Text\n']);
  const opener = `${indent}:::${space}${parts.join('')}`;
  return { doc: before + opener + BODY, at: before.length + indent.length };
}

const KEYS = ['title', 'b', 'data-x', 'xml:lang'];

/** @type {Attribute[]} */
const SOUND = [
  { written: '.w', name: 'w' },
  { written: '.a:b', name: 'a:b' },
  { written: '#i', id: 'i' },
  { written: 'k=v', pair: ['k', 'v'] },
  { written: 'm="x y"', pair: ['m', 'x y'] },
  { written: "n='p: q'", pair: ['n', 'p: q'] },
];

// Words of a value, less those the lint is known to take for its end or start:
// `'90s`, or `5"` before another attribute.
const WORDS = [
  'Foo',
  'the',
  "It's",
  'Alex’s',
  '“best”',
  'One:',
  'C#',
  '5',
  '7-8',
  'c, d',
  '- e',
  '50%',
  '1:',
  '(x)',
  'R&D',
  'note.',
  '#1',
  'x/y',
  '¿q?',
  'é',
];

// Values that are an attribute's for sure after a colon.
const SETTINGS = ['50%', '"a b"', '"a: b"', '"x, y"', "'c:d'", '""', "'{e}'"];

/**
 * How a pair may be misspelt: its value's quotes or its equals sign. Each gives
 * the pair as written, of a key and a value.
 *
 * @type {Record<string, (key: string, r: Random) => Attribute>}
 */
const SLIPS = {
  colon(key, { pick }) {
    const value = pick(SETTINGS);
    const sign = pick([':', ': ', ' : ']);
    const inner = value.replace(/^(["'])(.*)\1$/, '$2');
    return { written: key + sign + value, pair: [key, inner] };
  },
  neverClosed: (key, r) => quoted(key, r, (v) => `${r.pick(['"', "'"])}${v}`),
  neverOpened: (key, r) => quoted(key, r, (v) => `${v}"`),
  backward: (key, r) => quoted(key, r, (v) => `”${v}”`),
  mixed: (key, r) => quoted(key, r, (v) => r.pick([`“${v}"`, `"${v}”`])),
};

/**
 * A pair of `key` and random words, their quotes as `slip` puts them.
 *
 * @param {string} key
 * @param {Random} r
 * @param {(value: string) => string} slip
 * @returns {Attribute}
 */
function quoted(key, { below, pick }, slip) {
  const value = Array.from({ length: 2 + below(3) }, () => pick(WORDS));
  const words = value.join(' ');
  return { written: `${key}=${slip(words)}`, pair: [key, words] };
}

/**
 * An opener of known attributes, one of them misspelt: `attr` is what it means.
 *
 * @param {Random} r
 * @returns {Opener & {attr: Attr}}
 */
export function slips(r) {
  const { below, pick } = r;
  const attributes = Array.from({ length: below(3) }, () => pick(SOUND));
  const slip = pick(Object.values(SLIPS))(pick(KEYS), r);
  attributes.splice(below(attributes.length + 1), 0, slip);
  const written = attributes.map((a) => a.written).join(' ');
  return {
    doc: `::: {.a ${written}}${BODY}`,
    at: 0,
    attr: [
      attributes.findLast((a) => a.id !== undefined)?.id ?? '',
      ['a', ...attributes.flatMap((a) => a.name ?? [])],
      attributes.flatMap((a) => (a.pair === undefined ? [] : [a.pair])),
    ],
  };
}

// What braces that run over lines may hold, text that starts a block included;
// but a list's marker and an HTML block's tag, which the lint is known to
// misjudge there, and nobody writes.
const LINES = [
  '.b',
  '#c',
  'd=e',
  'f="g h"',
  'f="g\nh"',
  "k='l\n> m'",
  '\n',
  '\n',
  '\n',
  '}',
  '}',
  '{',
  'w',
  '# o',
  '::: p',
  ':::',
  '\\',
  '"',
  '=',
  '<b>',
  '`q`',
  '*r*',
  '$s$',
  '---',
  '===',
  '<!--',
  '-->',
  't: u',
  't: u: v',
  '...',
  '| a |',
  '[^2]: n',
];

/**
 * What text may be in: nothing, a quote, a list's item or a note.
 *
 * @type {((text: string) => string)[]}
 */
const CONTAINERS = [
  (text) => text,
  (text) => `> ${text.replace(/\n/g, '\n> ')}`,
  (text) => `- ${text.replace(/\n/g, '\n  ')}`,
  (text) => `a[^1]\n\n[^1]: ${text.replace(/\n/g, '\n    ')}`,
];

/**
 * An opener on the line under text, its braces over lines or not: `opener` is it
 * outside its container, and `apart` the document with a blank line between the
 * two.
 *
 * @param {Random} r
 * @returns {Opener & {opener: string, apart: Opener}}
 */
export function swallowed({ below, pick }) {
  const parts = Array.from(
    { length: 1 + below(7) },
    () => pick(LINES) + pick([' ', ' ', '']),
  );
  const braces = `${pick(['.a ', ''])}${parts.join('')}`
    // A blank line would end the paragraph that swallows it.
    .replace(/\n\s*\n/g, '\n')
    .trimEnd();
  const opener = `::: {${braces}${pick(['}', ''])}`;
  const within = pick(CONTAINERS);
  const under = (gap) => {
    const doc = `${within(`Text\n${gap}${opener}\nx\n:::`)}\n`;
    return { doc, at: doc.indexOf('::: {') };
  };
  return { ...under(''), opener, apart: under('\n') };
}

// What a value between quotes may hold; no hash, which makes an entity of `&#5;`.
const CHARS = ['a', 'Z', 'é', '5', '’', '”', '“', '&', ',', ';', '.'];
const MARKS = ['=', '-', '/', ':', '$', '%', 's'];

/**
 * An opener whose every value is bare or in sound quotes, or with one in a quote
 * never closed: `unclosed` is that one's key, quote and value.
 *
 * @param {Random} r
 * @returns {Opener & {unclosed: {key: string, quote: string, value: string} | null}}
 */
export function quotes({ below, pick }) {
  const word = (chars) =>
    Array.from({ length: 1 + below(5) }, () => pick(chars)).join('');
  const pairs = Array.from({ length: 1 + below(3) }, () => {
    if (below(3) === 0) return `${pick(KEYS)}=c`;
    const quote = pick(['"', "'"]);
    const other = quote === '"' ? "'" : '"';
    const value = word([...CHARS, ...MARKS, other, ' ', '{', '}']).trim();
    return `${pick(KEYS)}=${quote}${value}${quote}`;
  });
  const unclosed = pick([
    null,
    { key: 'alt', quote: pick(['"', "'"]), value: word(CHARS) },
  ]);
  if (unclosed !== null) {
    const written = `${unclosed.key}=${unclosed.quote}${unclosed.value}`;
    pairs.splice(below(pairs.length + 1), 0, written);
  }
  return { doc: `::: {.a ${pairs.join(' ')}}${BODY}`, at: 0, unclosed };
}

// What may follow an opener, its quotes ones that could close the opener's.
const BLOCKS = [
  'Use "x" now.',
  "It's here.",
  'Plain.',
  '```bash\necho "hi"\n```',
  "~~~\nit's\n~~~",
  '- item "x"',
  "- item\n- it's",
  '1. "x"',
  '> "q"',
  '<div class="x">\n\ny\n\n</div>',
  '# "H"',
  '| a | b |\n|---|---|\n| "c" | d |',
  '::: {.b title="x"}\nText\n:::',
  '---',
  '',
  'a } "b"',
  '" .x}',
  '"}',
  '\\"x',
  '"x',
  "'y",
];

/**
 * An opener with a quote never closed over other blocks, in a container or not.
 *
 * @param {Random} r
 * @returns {Opener}
 */
export function blocks({ below, pick }) {
  const quote = pick(['"', "'"]);
  const more = pick(['', ' b=c']);
  const opener = `::: {.a title=${quote}${pick(['Foo', 'Setup'])}${more}}`;
  const under = Array.from({ length: 1 + below(3) }, () => pick(BLOCKS));
  const body = under.join(pick(['\n', '\n', '\n\n']));
  // Under a paragraph: on a note's label line the lint says nothing of one.
  const doc = `${pick(CONTAINERS)(`Text\n\n${opener}\n${body}\n\n:::`)}\n`;
  return { doc, at: doc.indexOf('::: {.a') };
}
