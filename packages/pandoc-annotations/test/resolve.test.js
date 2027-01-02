// A project's classes from its layers: what is inherited, which layer wins, and
// the mistakes that show only when they are put together.

// cspell:ignore bolean

import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  accepts,
  PANDOC,
  readAnnotations,
  resolveAnnotations,
} from '../src/index.js';

/**
 * `layers` resolved, each a list of annotations, each one's lines.
 *
 * @param {...string[][]} layers
 * @returns {import('../src/index.js').Resolved}
 */
const resolve = (...layers) =>
  resolveAnnotations(
    layers.map((comments, i) => [
      readAnnotations(
        comments.map((lines) => `<!--\n${lines.join('\n')}\n-->\n`).join('\n'),
        { source: `layer ${i}` },
      ),
    ]),
  );

/**
 * The messages of the warnings `layers` draw.
 *
 * @param {...string[][]} layers
 * @returns {string[]}
 */
const messages = (...layers) =>
  resolve(...layers).warnings.map((w) => w.message);

const ALIGN = [
  'Aligns text.',
  '@class align (div)',
  '@attr style (required) : "left" | "right" - Which way.',
  '@attr width : integer',
  '@see https://example.com/align',
];

test('a class inherits what it does not write', () => {
  const { classes, warnings } = resolve([
    ['@class poem-date : align', '@attr style = right', '@attr extra'],
    ALIGN,
  ]);
  assert.deepEqual(warnings, []);
  const c = classes.get('poem-date');
  assert.deepEqual(
    [c?.elements, c?.text, c?.see, c?.parent],
    [['div'], 'Aligns text.', ['https://example.com/align'], 'align'],
  );
  assert.deepEqual(
    [...(c?.attributes.keys() ?? [])],
    ['style', 'extra', 'width'],
  );
  const style = c?.attributes.get('style');
  assert.deepEqual(
    [style?.default, style?.text, style?.type.length, style?.required],
    ['right', 'Which way.', 2, false],
  );
  assert.equal(classes.get('align')?.attributes.get('style')?.required, true);
});

test('a default anywhere up the line lifts `required`', () => {
  const { classes } = resolve([
    ['@class c : b'],
    ['@class b : align', '@attr style = left'],
    ALIGN,
  ]);
  const style = classes.get('c')?.attributes.get('style');
  assert.deepEqual([style?.required, style?.default], [false, 'left']);
});

test("a parent's deprecation is its own", () => {
  const { classes } = resolve([
    ['@class new : old'],
    ['@class old', '@deprecated Use new.'],
  ]);
  assert.equal(classes.get('new')?.deprecated, undefined);
  assert.equal(classes.get('old')?.deprecated, 'Use new.');
});

test('an upper layer wins, part by part, with no warning', () => {
  const { classes, warnings } = resolve(
    [['@class align', '@attr style : text']],
    [['Ours.', '@class align (span)', '@attr style - Ours.', '@attr gap']],
    [ALIGN],
  );
  assert.deepEqual(warnings, []);
  const c = classes.get('align');
  assert.deepEqual(
    [c?.text, c?.elements, c?.source],
    ['Ours.', ['span'], 'layer 0'],
  );
  assert.deepEqual(
    [...(c?.attributes.keys() ?? [])],
    ['style', 'gap', 'width'],
  );
  const style = c?.attributes.get('style');
  assert.deepEqual([style?.type, style?.text], [[{ kind: 'text' }], 'Ours.']);
});

test('a class that says what it is takes only attributes from a lower one', () => {
  const LOWER = [
    'Theirs.',
    '@class a (div, empty, restricted)',
    '@attr gap : integer',
    '@see https://example.com/a',
    '@deprecated',
  ];
  for (const [lines, text, elements] of /** @type {const} */ ([
    [['@class a - Ours.'], 'Ours.', undefined],
    [['@class a (span)'], undefined, ['span']],
    [['@class a : align'], 'Aligns text.', ['div']],
  ])) {
    const { classes, warnings } = resolve([[...lines], ALIGN], [LOWER]);
    assert.deepEqual(warnings, []);
    const c = classes.get('a');
    assert.deepEqual([c?.text, c?.elements], [text, elements]);
    assert.deepEqual(
      [c?.empty, c?.restricted, c?.deprecated],
      [false, false, undefined],
    );
    assert.ok(!c?.see.includes('https://example.com/a'));
    assert.equal(c?.attributes.get('gap')?.type[0].kind, 'integer');
  }
});

test('a class is restricted where its parent or the lower one it adds to is', () => {
  const { classes, warnings } = resolve(
    [
      ['@class theirs', '@attr gap'],
      ['@class built : theirs (span)'],
      ['@class aside'],
    ],
    [['Theirs.', '@class theirs (div, restricted)', '@attr style']],
  );
  assert.deepEqual(warnings, []);
  const restricted = [...classes.values()].filter((c) => c.restricted);
  assert.deepEqual(restricted.map((c) => c.name).sort(), ['built', 'theirs']);
  const built = classes.get('built');
  assert.deepEqual(built?.elements, ['span']);
  assert.deepEqual([...(built?.attributes.keys() ?? [])], ['gap', 'style']);
});

test('a class that only adds keeps all a lower one has', () => {
  const { classes } = resolve(
    [['@class align', '@attr gap']],
    [['@class align', '@attr more']],
    [ALIGN],
  );
  const c = classes.get('align');
  assert.deepEqual(
    [c?.text, c?.elements, c?.see],
    ['Aligns text.', ['div'], ['https://example.com/align']],
  );
  assert.deepEqual(
    [...(c?.attributes.keys() ?? [])],
    ['gap', 'more', 'style', 'width'],
  );
});

test("a lower class's parent gives attributes alone", () => {
  const LIBRARY = [['@class a : align', '@attr gap'], ALIGN];
  const { classes } = resolve(
    [['@class b : a'], ['@class a - Ours.']],
    LIBRARY,
  );
  for (const name of ['a', 'b']) {
    const c = classes.get(name);
    assert.deepEqual([c?.text, c?.elements], ['Ours.', undefined], name);
    assert.deepEqual(
      [...(c?.attributes.keys() ?? [])],
      ['gap', 'style', 'width'],
      name,
    );
    assert.ok(c && !('lower' in c));
  }
});

test("a project's own class doesn't change what a lower layer means", () => {
  const LIBRARY = [
    ['Theirs.', '@class a (div)', '@attr s : "x" | "y"'],
    ['@class b : a'],
    ['@class c', '@attr t : a.s = x'],
  ];
  const { classes, warnings } = resolve(
    [['@class a - Ours.', '@attr s : "z"'], ['@class d : a']],
    LIBRARY,
  );
  assert.deepEqual(warnings, []);
  const b = classes.get('b');
  assert.deepEqual(
    [b?.text, b?.elements, b?.parent],
    ['Theirs.', ['div'], 'a'],
  );
  assert.equal(b?.attributes.get('s')?.type.length, 2);
  assert.equal(classes.get('c')?.attributes.get('t')?.type.length, 2);
  assert.equal(classes.get('d')?.text, 'Ours.');
  assert.deepEqual([...classes.keys()].sort(), ['a', 'b', 'c', 'd']);
});

test("a library's type names the library's class, wherever it is used", () => {
  const LIBRARY = [
    ['@type flank : a.s'],
    ['@class a (div)', '@attr s : "theirs"'],
  ];
  const { classes, warnings } = resolve(
    [
      ['@class a - Ours.', '@attr s : flank | "ours"'],
      ['@class u', '@attr x : flank = theirs'],
    ],
    LIBRARY,
  );
  assert.deepEqual(warnings, []);
  const ours = classes.get('a')?.attributes.get('s')?.type ?? [];
  const used = classes.get('u')?.attributes.get('x')?.type ?? [];
  assert.ok(accepts(ours, 'ours') && accepts(ours, 'theirs'));
  assert.ok(accepts(used, 'theirs') && !accepts(used, 'ours'));
});

test("a project's class of the same name doesn't hide a library's mistake", () => {
  const PROJECT = [['@class a - Ours.', '@attr z : "q"']];
  const LIBRARY = [['@class a (div)'], ['@class c', '@attr t : a.z']];
  assert.deepEqual(placed(PROJECT, LIBRARY), [
    ['layer 1', 't', 'type a.z is not declared'],
  ]);
  const t = resolve(PROJECT, LIBRARY).classes.get('c')?.attributes.get('t');
  assert.deepEqual(
    t?.type.map((a) => a.kind === 'attribute' && a.class),
    ['a'],
  );
});

test("a project's class of the same name doesn't hide a library's loop", () => {
  const LIBRARY = [['@class a : b'], ['@class b : a']];
  assert.deepEqual(placed([['@class a - Ours.']], LIBRARY), [
    ['layer 1', 'a', 'class a inherits from itself'],
    ['layer 1', 'b', 'class b inherits from itself'],
  ]);
});

test("a library's class over a project's of its own name is no loop", () => {
  const { classes, warnings } = resolve(
    [['@class c : a'], ['@class a - Ours.', '@attr gap']],
    [['@class a : c', '@attr pad']],
  );
  assert.deepEqual(warnings, []);
  assert.equal(classes.get('c')?.text, 'Ours.');
});

test('what a project adds to a class reaches those that inherit from it', () => {
  const { classes, warnings } = resolve(
    [['@class align', '@attr style = left', '@attr gap', '@see https://ours']],
    [['@class poem-date : align'], ALIGN],
  );
  assert.deepEqual(warnings, []);
  const date = classes.get('poem-date');
  assert.equal(date?.attributes.get('style')?.default, 'left');
  assert.ok(date?.attributes.has('gap'));
  assert.deepEqual(date?.see, ['https://ours', 'https://example.com/align']);
});

test('a class may inherit from one that inherits from the one it hides', () => {
  const { classes, warnings } = resolve(
    [['@class a : b']],
    [
      ['@class b : a', '@attr gap'],
      ['@class a (span)', '@attr pad'],
    ],
  );
  assert.deepEqual(warnings, []);
  const a = classes.get('a');
  assert.deepEqual([a?.elements, a?.parent], [['span'], 'b']);
  assert.deepEqual([...(a?.attributes.keys() ?? [])], ['gap', 'pad']);
});

test("a class's own line of parents wins over a lower class", () => {
  const { classes, warnings } = resolve(
    [
      ['@class a : b', '@attr side = left'],
      ['@class b : c'],
      ['@class c', '@attr side : "left" | "right"', '@attr gap = s'],
    ],
    [
      ['@class a : d', '@attr side : "top" = top', '@attr more'],
      ['@class d', '@attr gap = m', '@attr last'],
    ],
  );
  assert.deepEqual(warnings, []);
  const attributes = classes.get('a')?.attributes;
  assert.deepEqual(
    [...(attributes?.keys() ?? [])],
    ['side', 'gap', 'more', 'last'],
  );
  assert.equal(attributes?.get('side')?.type.length, 2);
  assert.equal(attributes?.get('gap')?.default, 's');
});

test('three layers of a class, each its own', () => {
  const { classes } = resolve(
    [['@class a - One.', '@attr x = 1']],
    [['@class a - Two.', '@attr x = 2', '@attr y = 2']],
    [['@class a - Three.', '@attr y = 3', '@attr z = 3']],
  );
  const a = classes.get('a');
  assert.equal(a?.text, 'One.');
  assert.deepEqual(
    [...(a?.attributes.values() ?? [])].map((x) => x.name + x.default),
    ['x1', 'y2', 'z3'],
  );
});

test('a type may name an attribute that only a layer above adds', () => {
  const { classes, warnings } = resolve(
    [['@class box', '@attr pad : "s" | "m"']],
    [['@class box (div)'], ['@class note', '@attr gap : box.pad']],
  );
  assert.deepEqual(warnings, []);
  assert.equal(classes.get('note')?.attributes.get('gap')?.type.length, 2);
});

test("a project's class that shares a name with Pandoc's is its own", () => {
  const own = readAnnotations(
    [
      '@class example - A worked example.',
      '@class ul - A list.',
      '@class columns\n@attr gap',
    ]
      .map((lines) => `<!--\n${lines}\n-->\n`)
      .join('\n'),
  );
  const { classes, warnings } = resolveAnnotations([[own], [PANDOC]]);
  assert.deepEqual(warnings, []);
  for (const name of ['example', 'ul']) {
    const c = classes.get(name);
    assert.deepEqual([c?.elements, c?.see], [undefined, []], name);
  }
  const columns = classes.get('columns');
  assert.deepEqual(columns?.elements, ['div']);
  assert.ok(columns?.attributes.has('gap') && columns.attributes.has('align'));
});

test('a class inherits from one in another layer', () => {
  const { classes, warnings } = resolve([['@class a : align']], [ALIGN]);
  assert.deepEqual(warnings, []);
  assert.equal(classes.get('a')?.attributes.size, 2);
});

test('a type by name, through names and attributes', () => {
  const { classes, warnings } = resolve(
    [
      ['@class a', '@attr b : side | "none" = none', '@attr c : align.style'],
      ['@type side : flank | "top"'],
    ],
    [ALIGN, ['@type flank : align.style'], ['@type side : "lower layer"']],
  );
  assert.deepEqual(warnings, []);
  const values = (/** @type {string} */ name) =>
    classes
      .get('a')
      ?.attributes.get(name)
      ?.type.map((t) => t.kind === 'value' && t.value);
  assert.deepEqual(values('b'), ['left', 'right', 'top', 'none']);
  assert.deepEqual(values('c'), ['left', 'right']);
});

test("an inherited attribute's type is the one meant", () => {
  const { classes } = resolve([
    ['@class a : align'],
    ['@class b', '@attr c : a.style'],
    ALIGN,
  ]);
  assert.equal(classes.get('b')?.attributes.get('c')?.type.length, 2);
});

test("an element's attributes, from every comment and layer", () => {
  const { elements, warnings } = resolve(
    [
      ['@element image', '@attr width = 50%'],
      ['@element image, div', '@attr lang'],
    ],
    [['@element image', '@attr width (required) : size - How wide.']],
    [['@type size : "50%" | "100%"']],
  );
  assert.deepEqual(warnings, []);
  assert.deepEqual([...elements.keys()], ['image', 'div']);
  const width = elements.get('image')?.get('width');
  assert.deepEqual(
    [width?.default, width?.required, width?.type.length, width?.text],
    ['50%', false, 2, 'How wide.'],
  );
  assert.deepEqual([...(elements.get('div')?.keys() ?? [])], ['lang']);
});

test('a type named again adds nothing, however deep', () => {
  const chain = Array.from({ length: 40 }, (_, i) => [
    `@type t${i} : t${i + 1} | t${i + 1}`,
  ]);
  const { classes, warnings } = resolve([
    ...chain,
    ['@type t40 : "x"'],
    ['@class a', '@attr b : t0'],
  ]);
  assert.deepEqual(warnings, []);
  const type = classes.get('a')?.attributes.get('b')?.type;
  assert.deepEqual(
    type?.map((t) => t.kind === 'value' && t.value),
    ['x'],
  );
});

/**
 * The warnings `layers` draw: each one's layer, what it is at, and its message.
 *
 * @param {...string[][]} layers
 * @returns {[string, string, string][]}
 */
const placed = (...layers) =>
  resolve(...layers).warnings.map(({ source, start, end, message }) => {
    const comments = layers[Number(source.replace('layer ', ''))];
    const text = comments
      .map((lines) => `<!--\n${lines.join('\n')}\n-->\n`)
      .join('\n');
    return [source, text.slice(start, end), message];
  });

test('a mistake in a type is at the type, used or not', () => {
  assert.deepEqual(
    placed([
      ['@type side : nope'],
      ['@type loop : loop'],
      ['@type x : y'],
      ['@type y : x | "v"'],
      ['@class a', '@attr b : side', '@attr c : side | loop | y'],
    ]),
    [
      ['layer 0', 'side', 'type nope is not declared'],
      ['layer 0', 'loop', 'type loop is made of itself'],
      ['layer 0', 'x', 'type x is made of itself'],
      ['layer 0', 'y', 'type y is made of itself'],
    ],
  );
});

test('a type made of itself through an attribute', () => {
  assert.deepEqual(
    placed([['@type t : a.b'], ['@class a', '@attr b : t'], ['@class c : a']]),
    [['layer 0', 'b', 'type a.b is made of itself']],
  );
});

test('a mistake is at what writes it, not at what is over it', () => {
  const BASE = ['@class b : nope', '@attr s : integer = x', '@attr f (fixed)'];
  const mistakes = (/** @type {string} */ layer) => [
    [layer, 'b', 'class b inherits from nope, not declared'],
    [layer, 's', "attribute s's type doesn't take its default, x"],
    [layer, 'f', 'attribute f is fixed and has no default'],
  ];
  const over = ['@attr s - Mine.', '@attr f - Mine.'];
  assert.deepEqual(
    placed([['@class a : b', ...over], BASE]),
    mistakes('layer 0'),
  );
  assert.deepEqual(
    placed([['@class b', ...over]], [BASE]),
    mistakes('layer 1'),
  );
});

test("a type's change that an inherited default doesn't fit", () => {
  assert.deepEqual(
    placed(
      [['@class a', '@attr s : integer']],
      [['@class a', '@attr s : "x" = x']],
    ),
    [['layer 0', 's', "attribute s's type doesn't take its default, x"]],
  );
});

test('text beside a name is that of what it stands for, if that has none', () => {
  const { classes } = resolve([
    ['@type side', '| "left"', '| "right" - Right.'],
    ['@class a', '@attr b', '| side - Which side.', '| "none" - No side.'],
  ]);
  assert.deepEqual(
    classes
      .get('a')
      ?.attributes.get('b')
      ?.type.map((t) => t.text),
    ['Which side.', 'Right.', 'No side.'],
  );
});

test("a name a library doesn't declare isn't the project's", () => {
  const LIBRARY = [['@type gap : size']];
  assert.deepEqual(placed([['@type size : gap | "x"']], LIBRARY), [
    ['layer 1', 'gap', 'type size is not declared'],
  ]);
  const { classes } = resolve(
    [['@type size : "x"'], ['@class a', '@attr b : gap']],
    LIBRARY,
  );
  const type = classes.get('a')?.attributes.get('b')?.type ?? [];
  assert.ok(accepts(type, 'anything'));
});

test('a parent, and the class a type names, can be in a layer above', () => {
  const { classes, warnings } = resolve(
    [['@class box (div)', '@attr pad : "s" | "m" = s']],
    [['@class note : box', '@attr gap : box.pad']],
  );
  assert.deepEqual(warnings, []);
  const note = classes.get('note');
  assert.equal(note?.attributes.get('pad')?.default, 's');
  assert.equal(note?.attributes.get('gap')?.type.length, 2);
});

test('what a layer takes from one above counts for its own mistakes', () => {
  const BOX = [['@class box (div)', '@attr pad : "s" | "m" = s']];
  assert.deepEqual(
    placed(BOX, [['@class note : box', '@attr pad (fixed)']]),
    [],
  );
  assert.deepEqual(placed(BOX, [['@class note : box', '@attr pad = q']]), [
    ['layer 1', 'pad', "attribute pad's type doesn't take its default, q"],
  ]);
});

test("a name a library's attribute doesn't declare isn't the project's", () => {
  assert.deepEqual(
    placed([['@type size : a.s']], [['@class a', '@attr s : size']]),
    [['layer 1', 's', 'type size is not declared']],
  );
});

test('a mistake in two texts with no source is told for each', () => {
  const text = '# @class a\n# @attr b : nope\n';
  const read = () => readAnnotations(text, { format: 'yaml' });
  const { warnings } = resolveAnnotations([[read()], [read()]]);
  assert.equal(warnings.length, 2);
});

test('a mistake in an attribute of two elements is told once', () => {
  assert.deepEqual(messages([['@element div, span', '@attr a : nope']]), [
    'type nope is not declared',
  ]);
});

test('an attribute of a class with a dot in its name', () => {
  const { warnings } = resolve([
    ['@class v1.2', '@attr s : "x"'],
    ['@class a', '@attr b : v1.2.s'],
  ]);
  assert.deepEqual(warnings, []);
});

test("a class's elements replace its parent's", () => {
  const { classes } = resolve([['@class b : a (span)'], ['@class a (div)']]);
  assert.deepEqual(classes.get('b')?.elements, ['span']);
});

test("a type's name is its own layer's, or one's further down", () => {
  const { classes, warnings } = resolve(
    [
      ['@type size : "s" | "m"'],
      ['@class ours', '@attr a : size = s', '@attr b : gap'],
    ],
    [
      ['@type size : "50%" | "100%"'],
      ['@type gap : size'],
      ['@class theirs', '@attr a : size = 50%'],
    ],
  );
  assert.deepEqual(warnings, []);
  const values = (
    /** @type {string} */ name,
    /** @type {string} */ attribute,
  ) =>
    classes
      .get(name)
      ?.attributes.get(attribute)
      ?.type.map((t) => t.kind === 'value' && t.value);
  assert.deepEqual(values('ours', 'a'), ['s', 'm']);
  assert.deepEqual(values('ours', 'b'), ['50%', '100%']);
  assert.deepEqual(values('theirs', 'a'), ['50%', '100%']);
});

test('mistakes that show when put together', () => {
  assert.deepEqual(messages([['@class a'], ['@class a']]), [
    'class a is declared again',
  ]);
  assert.deepEqual(messages([['@type a : "x"'], ['@type a : "y"']]), [
    'type a is declared again',
  ]);
  assert.deepEqual(
    messages([
      ['@element image', '@attr a = b'],
      ['@element image', '@attr a : integer = x'],
    ]),
    ['image attribute a is declared again'],
  );
  assert.deepEqual(messages([['@element image', '@attr a : integer = x']]), [
    "attribute a's type doesn't take its default, x",
  ]);
  assert.deepEqual(messages([['@class a : b']]), [
    'class a inherits from b, not declared',
  ]);
  assert.deepEqual(messages([['@class a : a']]), [
    'class a inherits from itself',
  ]);
  assert.deepEqual(messages([['@class a', '@attr b : bolean | c.d | a.e']]), [
    'type bolean is not declared',
    'type c.d is not declared',
    'type a.e is not declared',
  ]);
  assert.deepEqual(messages([['@class a', '@attr b : a.b']]), [
    'type a.b is made of itself',
  ]);
  assert.deepEqual(messages([['@class a', '@attr b (fixed)']]), [
    'attribute b is fixed and has no default',
  ]);
  assert.deepEqual(
    messages([['@class a : align', '@attr style = center'], ALIGN]),
    ["attribute style's type doesn't take its default, center"],
  );
});

test('a loop of parents ends, and each class in it still has its own', () => {
  const { classes, warnings } = resolve([
    ['@class a : b', '@attr x'],
    ['@class b : a', '@attr y'],
  ]);
  assert.equal(warnings.length, 2);
  assert.deepEqual(
    [...(classes.get('a')?.attributes.keys() ?? [])],
    ['x', 'y'],
  );
});

test("a mistake is told once, whatever inherits it, after each text's own", () => {
  assert.deepEqual(
    messages([
      ['@class a', '@attr b : nope'],
      ['@class c : a'],
      ['@class d : a', '@atr'],
    ]),
    ['unknown tag @atr: @attr?', 'type nope is not declared'],
  );
});

/** @type {[string, string[], string[]][]} */
const VALUES = [
  ['"a" | "b"', ['a', 'b'], ['A', '', 'ab']],
  ['integer', ['0', '-3', '007'], ['', '1.5', '1e3', '1px']],
  ['integer(2..4)', ['2', '4'], ['1', '5', '3.0']],
  ['integer(1..)', ['1', '999'], ['0']],
  ['number(..0.5)', ['-1', '0.5', '.25'], ['0.51', '.', '-']],
  ['boolean', ['true', 'false'], ['yes', '']],
  ['"a" | text', ['a', '', 'anything'], []],
  ['undeclared', ['anything'], []],
];
for (const [written, taken, refused] of VALUES) {
  test(`what ${written} takes`, () => {
    const text = `<!--\n@class c\n@attr a : ${written}\n-->\n`;
    const [{ type = [] }] = readAnnotations(text).classes[0].attributes;
    for (const value of taken) assert.equal(accepts(type, value), true, value);
    for (const value of refused)
      assert.equal(accepts(type, value), false, value);
  });
}
