// What an annotation declares, each part and where it is; and what is none.

// cspell:ignore clsas divv elment imge

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { readAnnotations, readComments } from '../src/index.js';

/**
 * What `text` declares, written short: each class and type with its parts.
 *
 * @param {string} text
 * @param {Parameters<typeof readAnnotations>[1]} [options]
 * @returns {{classes: string[], types: string[], warnings: [string, string][]}}
 */
const read = (text, options) => {
  const { classes, types, warnings } = readAnnotations(text, options);
  return {
    classes: classes.map((c) => c.name),
    types: types.map((t) => t.name),
    warnings: warnings.map((w) => [text.slice(w.start, w.end), w.message]),
  };
};

/**
 * The one class in an annotation of `lines`.
 *
 * @param {...string} lines
 * @returns {import('../src/index.js').ClassDeclaration}
 */
const classOf = (...lines) => {
  const text = `<!--\n${lines.join('\n')}\n-->\n`;
  const { classes, warnings } = readAnnotations(text);
  assert.deepEqual(warnings, []);
  assert.equal(classes.length, 1);
  return classes[0];
};

/**
 * The warnings an annotation of `lines` draws: what each is at, and its message.
 *
 * @param {...string} lines
 * @returns {[string, string][]}
 */
const warningsOf = (...lines) =>
  read(`<!--\n${lines.join('\n')}\n-->\n`).warnings;

test('a class, with every part', () => {
  const c = classOf(
    'A quotation pulled out.',
    '',
    '  Indented.',
    '@class pull-quote : quote (div, span, empty, restricted)',
    '@deprecated Use `aside`,',
    '  which has a title.',
    '@see https://example.com/a',
    '@see https://example.com/b',
  );
  assert.deepEqual(
    [c.name, c.parent, c.elements, c.empty, c.restricted],
    ['pull-quote', 'quote', ['div', 'span'], true, true],
  );
  assert.deepEqual(
    [c.text, c.deprecated, c.see],
    [
      'A quotation pulled out.\n\n  Indented.',
      'Use `aside`,\nwhich has a title.',
      ['https://example.com/a', 'https://example.com/b'],
    ],
  );
});

test('a class with a name alone writes nothing else', () => {
  const c = classOf('@class a');
  assert.deepEqual(
    [c.parent, c.elements, c.empty, c.restricted, c.text, c.deprecated],
    [undefined, undefined, false, false, undefined, undefined],
  );
  assert.deepEqual([c.see, c.attributes], [[], []]);
});

test('@deprecated with no text', () => {
  assert.equal(classOf('@class a', '@deprecated').deprecated, '');
});

test('an attribute, with every part', () => {
  const [a] = classOf(
    '@class c',
    '@attr font-size (required, deprecated) : "a b" | "-" | integer(2..4) | x.y = "a b" - Some - text,',
    '  on two lines.',
  ).attributes;
  assert.deepEqual(
    [a.name, a.required, a.fixed, a.deprecated, a.type, a.default, a.text],
    [
      'font-size',
      true,
      false,
      true,
      [
        { kind: 'value', value: 'a b' },
        { kind: 'value', value: '-' },
        { kind: 'integer', min: 2, max: 4 },
        { kind: 'attribute', class: 'x', attribute: 'y' },
      ],
      'a b',
      'Some - text,\non two lines.',
    ],
  );
});

/** @type {Record<string, [string, unknown[]]>} */
const TYPES = {
  words: [
    'integer | number | boolean | text | shape',
    [
      { kind: 'integer' },
      { kind: 'number' },
      { kind: 'boolean' },
      { kind: 'text' },
      { kind: 'name', name: 'shape' },
    ],
  ],
  'ranges open at an end': [
    'integer(1..) | number(..0.5) | integer( -3..-1 )',
    [
      { kind: 'integer', min: 1 },
      { kind: 'number', max: 0.5 },
      { kind: 'integer', min: -3, max: -1 },
    ],
  ],
  'no space at a bar': [
    '"a"|"b"',
    [
      { kind: 'value', value: 'a' },
      { kind: 'value', value: 'b' },
    ],
  ],
  'quotes and backslashes in a value': [
    String.raw`"say \"hi\"" | "a\\b"`,
    [
      { kind: 'value', value: 'say "hi"' },
      { kind: 'value', value: String.raw`a\b` },
    ],
  ],
};
for (const [name, [written, type]] of Object.entries(TYPES)) {
  test(`a type: ${name}`, () => {
    const [a] = classOf('@class c', `@attr a : ${written} - Text.`).attributes;
    assert.deepEqual([a.type, a.text], [type, 'Text.']);
  });
}

test('marks inside a name are its own', () => {
  const { attributes } = classOf(
    '@class a:b',
    '@attr xml:lang = en-US',
    '@attr a=b',
  );
  assert.deepEqual(
    attributes.map((a) => [a.name, a.default]),
    [
      ['xml:lang', 'en-US'],
      ['a=b', undefined],
    ],
  );
});

test('values one to a line, each with its text', () => {
  const [a] = classOf(
    '@class c',
    '@attr style = left - The alignment,',
    'in every format.',
    '| "left" - Flush left,',
    '  ragged right.',
    '| "center"',
  ).attributes;
  assert.deepEqual(
    [a.text, a.type],
    [
      'The alignment,\nin every format.',
      [
        { kind: 'value', value: 'left', text: 'Flush left,\nragged right.' },
        { kind: 'value', value: 'center', text: undefined },
      ],
    ],
  );
});

test("an element's attributes, for each it names", () => {
  const text =
    '<!--\nOn any.\n@element div, span\n@attr lang - Its language.\n-->\n';
  const { elements, warnings } = readAnnotations(text);
  assert.deepEqual(warnings, []);
  assert.deepEqual(
    elements.map((e) => [
      e.name,
      text.slice(e.start, e.end),
      e.attributes.map((a) => [a.name, a.text]),
    ]),
    [
      ['div', 'div', [['lang', 'Its language.']]],
      ['span', 'span', [['lang', 'Its language.']]],
    ],
  );
});

test('a type with a name', () => {
  const text = '<!--\n@type side : "left" | "right" - Which side.\n-->\n';
  const [type] = readAnnotations(text).types;
  assert.deepEqual(
    [type.name, type.type.length, type.text],
    ['side', 2, 'Which side.'],
  );
});

test('a name is placed where the source has it', () => {
  const quoted = '> - x\n>\n>   <!--\n>   @class\ta\n>\n>   @attr b\n>   -->\n';
  const crlf = '<!--\r\n@class a\r\n@attr b\r\n-->\r\n';
  const inline = 'Text <!-- @class a\n@attr b --> and on.\n';
  const note =
    '[^1]\n\n[^1]: x\n\n    <!--\n    @class a\n    @attr b\n    -->\n';
  const yaml = 'k:\r\n  # @class a\r\n  # @attr b\r\n  l: 1\r\n';
  for (const text of [quoted, crlf, inline, note, yaml]) {
    const format = text === yaml ? 'yaml' : 'markdown';
    const [c] = readAnnotations(text, { format }).classes;
    const places = [c, ...c.attributes].map((d) => [
      text.slice(d.start, d.end),
      text
        .slice(0, d.start)
        .match(/@\w+\s$/)?.[0]
        .trim(),
    ]);
    assert.deepEqual(places, [
      ['a', '@class'],
      ['b', '@attr'],
    ]);
  }
});

test('in metadata, the block is where a class is', () => {
  const text = 'x\n\n---\nabstract: |\n  <!-- @class a\n  @attr b -->\n---\n';
  const [c] = readAnnotations(text).classes;
  const [b] = c.attributes;
  assert.deepEqual(
    [c.name, b.name, c.start, c.end, b.start, text.indexOf('---')],
    ['a', 'b', 3, 3, 3, 3],
  );
});

test('a declaration carries its source', () => {
  const text = '<!--\n@class a\n@attr b (no)\n-->\n';
  const { classes, warnings } = readAnnotations(text, { source: 'a.md' });
  assert.deepEqual(
    [classes[0].source, classes[0].attributes[0].source, warnings[0].source],
    ['a.md', 'a.md', 'a.md'],
  );
});

/** @type {Record<string, [string, string[]]>} */
const PLACES = {
  'metadata, on one line': [
    '---\ntitle: My <!-- @class a --> title\n---\n',
    [''],
  ],
  "metadata's figure": [
    '---\nabstract: |\n  ![Cap. <!-- @class a -->](x.png)\n---\n',
    [''],
  ],
  'a note with two references': [
    'x[^1] y[^1]\n\n[^1]: Note. <!-- @class a -->\n',
    ['a'],
  ],
  'a figure': ['![Cap. <!-- @class a -->](x.png)\n', ['a']],
  "a table's first column": [
    [
      '+-----------------+-----+',
      '| <!--            | q   |',
      '| @class a (div)  | a   |',
      '|                 |     |',
      '| @attr b - Text. | c   |',
      '| -->             | d   |',
      '+-----------------+-----+',
      '',
    ].join('\n'),
    ['a', 'b'],
  ],
  "a table's last column": [
    [
      '+-----+-----------------+',
      '| q   | <!--            |',
      '| a   | @class a (div)  |',
      '| b   | @attr b - Text. |',
      '| d   | -->             |',
      '+-----+-----------------+',
      '',
    ].join('\n'),
    ['a', 'b'],
  ],
  'a raw block': [
    'x\n\n```{=html}\n  <!-- @class a\n  @attr b -->\n```\n',
    ['a', 'b'],
  ],
  'raw HTML in a line': ['x `<!-- @class a -->`{=html} y\n', ['a']],
  'a quote in a quote': [
    '> > <!--\n> > @class a\n> > @attr b\n> > -->\n',
    ['a', 'b'],
  ],
};
for (const [name, [text, places]] of Object.entries(PLACES)) {
  test(`a comment in ${name}: read once, where it is`, () => {
    const { classes, warnings } = readAnnotations(text);
    assert.deepEqual(warnings, []);
    assert.equal(classes.length, 1);
    const [own] = classes;
    assert.equal(own.name, 'a');
    assert.deepEqual(
      [own, ...own.attributes].map((d) => text.slice(d.start, d.end)),
      places,
    );
  });
}

test('a class is described above its tag, on its line and under it', () => {
  assert.equal(classOf('@class a (div) - A note.').text, 'A note.');
  assert.equal(
    classOf('Above.', '@class a - On it,', '  and under.', '@attr b').text,
    'Above.\n\nOn it,\nand under.',
  );
});

test('text that starts beside the mark has the indent under it alone', () => {
  const text = [
    '<!-- A quotation pulled',
    '     out.',
    '',
    '       More.',
    '     @class a -->',
  ].join('\n');
  assert.equal(
    readAnnotations(text).classes[0].text,
    'A quotation pulled\nout.\n\n  More.',
  );
});

test('a comment among other HTML in a raw block declares nothing', () => {
  for (const html of [
    '<hr>\n<!-- @class a -->',
    '<!-- x --><script>var s = "<!-- @class a -->"</script>',
  ]) {
    const text = `\`\`\`{=html}\n${html}\n\`\`\`\n`;
    assert.deepEqual(readAnnotations(text).classes, [], html);
  }
  const both = '```{=html}\n<!-- @class a -->\n<!-- @class b -->\n```\n';
  assert.equal(readAnnotations(both).classes.length, 2);
});

test('a comment in a code sample declares nothing', () => {
  const block = '```markdown\n<!--\n@class a\n-->\n```\n';
  const inline = 'Write `<!-- @class a -->`.\n';
  assert.deepEqual(read(block + inline).classes, []);
});

test('two comments on one line are two annotations', () => {
  const text = '<!-- @class a --><!-- @class b -->\n';
  assert.deepEqual(read(text).classes, ['a', 'b']);
});

test('YAML: a comment is lines of `#`, one after another', () => {
  const text = [
    '# First.',
    '# @class a',
    '',
    '# @class b',
    'k: v # @class tail',
    'body: |',
    '  # @class block',
    's: "',
    '  # @class quoted"',
    'list:',
    '  # @class c',
    '  - x',
  ].join('\n');
  const { classes, warnings } = readAnnotations(text, { format: 'yaml' });
  assert.deepEqual(
    classes.map((c) => [c.name, c.text]),
    [
      ['a', 'First.'],
      ['b', undefined],
      ['c', undefined],
    ],
  );
  assert.deepEqual(warnings, []);
});

test('a commented-out annotation declares nothing', () => {
  const yaml = '# my-font:\n#   # @class garamond : font\n#   class: font\n';
  assert.deepEqual(read(yaml, { format: 'yaml' }), {
    classes: [],
    types: [],
    warnings: [],
  });
});

test('the comments in a text, whatever they say', () => {
  const text = '<!-- Mine. -->\n\n> <!--\n> Two\n> lines\n> -->\n';
  const comments = readComments(text);
  assert.deepEqual(
    comments.map(({ lines }) => lines.map((line) => line.text.trim())),
    [['Mine.'], ['', 'Two', 'lines', '']],
  );
  const [, two] = comments[1].lines;
  assert.equal(two.at, text.indexOf('Two'));
  const [{ lines }] = readComments('# Mine.\nkey: 1\n', { format: 'yaml' });
  assert.equal(lines[0].text.trim(), 'Mine.');
});

test("an author's own comments are left alone", () => {
  for (const comment of [
    '@todo fix',
    '@ta check this',
    '@typo fix this',
    '@attn Bob',
    '@yt a link',
    '@see Bob',
    '@deprecated',
    'mail a@class',
  ]) {
    assert.deepEqual(read(`<!-- ${comment} -->\n`).warnings, [], comment);
  }
});

test('a blank line under a tag parts its text', () => {
  const c = classOf(
    '@class a - First.',
    '',
    'Second.',
    '@attr b - One of:',
    '',
    '- x',
    '- y',
    '@attr c',
    '| "d" - Third.',
    '',
    '  Fourth.',
  );
  assert.equal(c.text, 'First.\n\nSecond.');
  assert.equal(c.attributes[0].text, 'One of:\n\n- x\n- y');
  assert.equal(c.attributes[1].type?.[0].text, 'Third.\n\nFourth.');
});

test('a line of text may start with a citation', () => {
  for (const key of [
    'smith',
    'lee',
    'smith2004',
    'café2019',
    'smith:2004',
    'doe/x',
    'a.b',
  ]) {
    const c = classOf('As in', `@${key}, p. 3.`, '@class a');
    assert.equal(c.text, `As in\n@${key}, p. 3.`);
  }
});

/** @type {Record<string, [string[], [string, string][]]>} */
const MISTAKES = {
  'a misspelled tag': [
    ['@class a', '@atr b'],
    [['@atr', 'unknown tag @atr: @attr?']],
  ],
  'a misspelled @class, alone': [
    ['@clsas a'],
    [['@clsas', 'unknown tag @clsas: @class?']],
  ],
  'a tag in capitals': [
    ['@Class a'],
    [['@Class', 'unknown tag @Class: @class?']],
  ],
  'a tag that is none': [
    ['@class a', '@returns b'],
    [['@returns', 'unknown tag @returns']],
  ],
  'a misspelled tag with a colon': [
    ['@class a', '@atr: b'],
    [['@atr', 'unknown tag @atr: @attr?']],
  ],
  'a tag with no space': [['@class:a'], [['@class', '@class names no class']]],
  'a tag with a colon': [['@class: a'], [['@class', '@class names no class']]],
  'an attribute of no class': [
    ['@attr a'],
    [['@attr', '@attr in a comment with no @class or @element']],
  ],
  'a second class, and its attributes': [
    ['@class a', '@class b', '@attr c (no)'],
    [['@class', 'a comment has one @class or @element: this one is skipped']],
  ],
  'an element that is none': [
    ['@element imge, div, block', '@attr a'],
    [
      ['imge', 'unknown element imge: image?'],
      ['block', 'unknown element block'],
    ],
  ],
  'text on an element': [
    ['@element image, div - Any.', '@attr a'],
    [
      [
        '- Any.',
        'unexpected "- Any.": @element takes names alone, with commas between',
      ],
    ],
  ],
  'text under an element': [
    ['@element image', 'Any.', '@attr a'],
    [
      [
        'Any.',
        'unexpected "Any.": @element takes names alone, with commas between',
      ],
    ],
  ],
  "a class's dot": [
    ['@class .note : .box'],
    [
      ['.note', "a class's name goes without its dot: note"],
      ['.box', "a class's name goes without its dot: box"],
    ],
  ],
  'a type named as one there is': [
    ['@type text : "a"'],
    [['text', 'text is a type already']],
  ],
  'a type with a dot in its name': [
    ['@type font.size : "a"'],
    [
      [
        'font.size',
        "a type's name has no dot: font.size is an attribute of a class",
      ],
    ],
  ],
  'an element with no name': [
    ['@element', '@attr a'],
    [['@element', '@element names no element']],
  ],
  'a misspelled @element': [
    ['@elment image'],
    [['@elment', 'unknown tag @elment: @element?']],
  ],
  'a tag about a class, under an element': [
    ['@element image', '@deprecated No.', '@see https://example.com'],
    [
      [
        '@deprecated',
        '@deprecated is for a class, and this comment has @element',
      ],
      ['@see', '@see is for a class, and this comment has @element'],
    ],
  ],
  'a class and an element': [
    ['@class a', '@element image', '@attr b (no)'],
    [['@element', 'a comment has one @class or @element: this one is skipped']],
  ],
  'an attribute twice': [
    ['@class a', '@attr b', '@attr b'],
    [['b', 'attribute b is declared again']],
  ],
  'a flag that is none': [
    ['@class a (divv, block)', '@attr b (require)'],
    [
      ['divv', 'unknown flag divv: div?'],
      ['block', 'unknown flag block'],
      ['require', 'unknown flag require: required?'],
    ],
  ],
  'a range that is none': [
    [
      '@class a',
      '@attr b : integer(4..2)',
      '@attr c : number()',
      '@attr d : color(1..2)',
    ],
    [
      ['b', "the type of b can't be read"],
      ['c', "the type of c can't be read"],
      ['d', "the type of d can't be read"],
    ],
  ],
  'a type left out': [
    ['@class a', '@attr b : - Text.', '@attr c : "x" |', '@type d'],
    [
      ['b', "the type of b can't be read"],
      ['c', "the type of c can't be read"],
      ['d', '@type d has no type'],
    ],
  ],
  'text with no mark before it': [
    ['@class a The note.', '@attr b : integer the count'],
    [
      ['The note.', 'unexpected "The note.": text goes after " - "'],
      ['the count', 'unexpected "the count": text goes after " - "'],
    ],
  ],
  'parts out of their order': [
    ['@class a (div) : b'],
    [[': b', 'unexpected ": b": text goes after " - "']],
  ],
};
for (const [name, [lines, warnings]] of Object.entries(MISTAKES)) {
  test(`a mistake: ${name}`, () => {
    assert.deepEqual(warningsOf(...lines), warnings);
  });
}

test('what is right beside a mistake is read', () => {
  const text =
    '<!--\n@class a (no, div)\n@atr b\n@attr c : "x" | integer() = x\n-->\n';
  const [c] = readAnnotations(text).classes;
  const [a] = c.attributes;
  assert.deepEqual(
    [c.elements, a.name, a.type, a.default],
    [['div'], 'c', [{ kind: 'value', value: 'x' }], 'x'],
  );
});
