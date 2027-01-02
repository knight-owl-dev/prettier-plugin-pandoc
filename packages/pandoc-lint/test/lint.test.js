// The diagnostics of a manuscript of several files: Pandoc's messages, each
// once, in the file Pandoc's names, on the line it names where its position
// is the construct's own.

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { pandocFiles } from '../../pandoc-parser/test/helpers/oracle.js';
import { decode } from '../src/encoding.js';
import {
  formatGithub,
  formatJson,
  formatText,
  lint,
  lintSnippet,
} from '../src/index.js';

const MANUSCRIPTS = {
  'definitions across files': [
    '[a]: /a\n\n[^n]: Used.\n',
    'See [a].[^n]\n\n[A]: /b\n\n[^u]: Unused.\n',
  ],
  'a div open to the end': ['::: aside\nOpen.\n', 'More.\n', '# End\n'],
  'an HTML div open': ['<div>\ntext\n', '\n'],
  'identifiers across files': ['# One {#a}\n', '# Two {#a}\n\n# a\n'],
  'macros and toggles': [
    '\\newcommand{\\x}{1}\n',
    '\\newcommand{\\x}{2}\n\nA \\iftoggle{t}{x}{y} b.\n',
  ],
  'in a list item': ['- x\n\n  [b]: /b\n  [b]: /c\n'],
  'no final newlines': ['[a]: /a', '[a]: /b', '::: d\nx'],
};

// Where Pandoc's position is where the construct starts.
const AT_START = new Set([
  'UnclosedDiv',
  'DuplicateLinkReference',
  'DuplicateNoteReference',
  'NoteDefinedButNotUsed',
  'MacroAlreadyDefined',
]);

for (const [name, texts] of Object.entries(MANUSCRIPTS)) {
  test(name, () => {
    const files = texts.map((text, k) => ({ path: `f${k + 1}.md`, text }));
    const ours = lint(files, { info: true }).map((d) => ({
      rule: d.rule,
      source: d.source,
      line: d.line,
    }));
    const unique = new Map();
    for (const m of pandocFiles(files).log) {
      const { pretty, ...rest } = m;
      unique.set(JSON.stringify(rest), m);
    }
    const theirs = [...unique.values()].map((m) => {
      const at = m.openpos ?? m;
      const exact = AT_START.has(m.type) && !at.source.endsWith('chunk');
      return {
        rule: m.type.replace(/[a-z](?=[A-Z])/g, '$&-').toLowerCase(),
        source: at.source.replace(/_?chunk$/, ''),
        line: exact ? at.line : undefined,
      };
    });
    // Our line, where Pandoc's is exact.
    const exact = (d) =>
      theirs.some((t) => t.rule === d.rule && t.source === d.source && t.line);
    const comparable = ours.map((d) =>
      exact(d) ? d : { ...d, line: undefined },
    );
    const sorted = (xs) => xs.map((x) => JSON.stringify(x)).sort();
    assert.deepEqual(sorted(comparable), sorted(theirs));
  });
}

test('a diagnostic, framed', () => {
  const files = [
    { path: 'a.md', text: '[a]: /a\n' },
    { path: 'b.md', text: 'Text.\n\n  [a]: /b\n' },
  ];
  assert.equal(
    formatText(lint(files)),
    [
      'b.md:3:3: WARN: link reference [a] is defined again',
      '  a.md:1:1: [a]: /a',
      '  │ 3 |   [a]: /b',
      '  │   |   ^^^^^^^',
      '  Links use the last definition.',
      '',
    ].join('\n'),
  );
});

test('a link reference defined first in a block quote, its label over lines', () => {
  const text = '> [snowy\n> owl]: /a\n\n[Snowy Owl]: /b\n';
  const [d] = lint([{ path: 'a.md', text }]);
  assert.deepEqual(d.callouts.offenders, ['a.md:1:3: [snowy']);
});

test('link references defined again in metadata, each with its own first', () => {
  const text =
    '[a]: /0\n\n[b]: /1\n\n---\nabstract: |\n  [a]: /x\n\n  [b]: /y\n---\n';
  assert.deepEqual(
    lint([{ path: 'a.md', text }]).map((d) => d.callouts.offenders),
    [['a.md:1:1: [a]: /0'], ['a.md:3:1: [b]: /1']],
  );
});

test('a link reference defined first in metadata: the line its block starts at', () => {
  const text = '---\nabstract: |\n  [a]: /x\n---\n\n[a]: /y\n';
  const [d] = lint([{ path: 'a.md', text }]);
  assert.deepEqual(d.callouts.offenders, ['a.md:1:1: ---']);
});

test('a span ends in the file it starts in', () => {
  const files = [
    { path: 'a.md', text: '::: d\ntext\n' },
    { path: 'b.md', text: 'more\n' },
  ];
  const [d] = lint(files);
  assert.deepEqual(
    [d.source, d.line, d.column, d.endLine, d.endColumn, d.callouts.effect],
    ['a.md', 1, 1, 1, 6, 'Pandoc closes it at b.md:2:1.'],
  );
});

test('INFO messages only when asked for', () => {
  const files = [{ path: 'a.md', text: 'A \\textbf{a & b} c.\n' }];
  assert.deepEqual(lint(files), []);
  assert.deepEqual(
    lint(files, { info: true }).map((d) => [d.rule, d.column]),
    [['parsing-unescaped', 13]],
  );
});

test('a snippet placed in its file', () => {
  const body = 'Line one.\n\n::: d\nopen\n';
  const [d] = lintSnippet(body, {
    source: 'shortcuts.yaml',
    line: 7,
    column: 11,
    indent: 6,
  });
  assert.deepEqual(
    [d.source, d.line, d.column, d.callouts.verbatim],
    ['shortcuts.yaml', 9, 7, ['9 | ::: d', '  | ^^^^^']],
  );
});

test('JSON: versioned, the callouts apart from where a diagnostic is', () => {
  const files = [{ path: 'a.md', text: '::: d\n' }];
  const { version, diagnostics } = JSON.parse(formatJson(lint(files)));
  assert.equal(version, 1);
  assert.deepEqual(Object.keys(diagnostics[0]), [
    'rule',
    'severity',
    'source',
    'start',
    'end',
    'line',
    'column',
    'endLine',
    'endColumn',
    'callouts',
  ]);
  assert.equal(diagnostics[0].callouts.problem, 'div is never closed');
});

test('GitHub: a workflow command per diagnostic, escaped', () => {
  const files = [
    { path: 'a,b:c.md', text: '[a]: /a\n[a]: /b\n' },
    { path: 'd.md', text: 'Text\n# Heading\n' },
  ];
  assert.equal(
    formatGithub(lint(files)),
    [
      '::warning file=a%2Cb%3Ac.md,line=2,endLine=2,col=1,endColumn=7,title=duplicate-link-reference::link reference [a] is defined again%0Aa,b:c.md:1:1: [a]: /a%0ALinks use the last definition.',
      '::error file=d.md,line=2,endLine=2,col=1,endColumn=9,title=block-in-paragraph::heading is read as paragraph text%0AA paragraph runs on to the next blank line: a heading on the line after its text is part of it.%0APut a blank line before it; if it is meant as text, write \\# instead.',
      '',
    ].join('\n'),
  );
});

test('references and notes nothing in the manuscript defines', () => {
  const files = [
    { path: 'a.md', text: '[a][x], [b][], [c], ![i][y] and Text[^n].\n' },
    { path: 'b.md', text: '[^m]: See[^q].\n\nUse[^m].\n\n[x]: /x\n' },
  ];
  assert.deepEqual(
    lint(files).map((d) => [d.rule, d.column, d.callouts.problem]),
    [
      ['undefined-reference', 9, 'reference [b] is not defined'],
      ['undefined-reference', 21, 'reference [y] is not defined'],
      ['undefined-note', 37, 'note [^n] is not defined'],
    ],
  );
  for (const d of lint(files)) {
    assert.match(d.callouts.remedy ?? '', /, in any file of the manuscript\.$/);
    assert.equal(d.callouts.see, undefined);
  }
});

test('a metadata block that is no YAML, the only diagnostic', () => {
  const files = [
    { path: 'a.md', text: '[a]: /a\n\n[a]: /b\n' },
    { path: 'b.md', text: '---\nkeywords: [unclosed\n---\n\n# One\n' },
  ];
  for (const noMetadata of [false, true]) {
    const [d, ...rest] = lint(files, { noMetadata });
    assert.deepEqual(rest, []);
    assert.deepEqual(
      [d.rule, d.severity, d.source, d.line, d.column],
      ['pandoc-parse-error', 'error', 'b.md', 3, 1],
    );
  }
});

test("metadata in the second file that fails: where Pandoc's error is", () => {
  const files = [
    { path: 'f1.md', text: 'Text.\n' },
    { path: 'f2.md', text: '---\nk: 1\nk: 2\n---\n' },
  ];
  const [d, ...rest] = lint(files);
  assert.deepEqual(rest, []);
  const pandoc = () => {
    try {
      pandocFiles(files);
    } catch (e) {
      return /** @type {Error} */ (e).message;
    }
    assert.fail('Pandoc reads it');
  };
  const at = /\n(\S+):(\d+):(\d+): /.exec(pandoc()) ?? [];
  assert.deepEqual(
    [d.rule, d.source, d.line, d.column],
    ['pandoc-parse-error', at[1], Number(at[2]), Number(at[3])],
  );
});

test('metadata in the Markdown, with noMetadata alone', () => {
  const files = [
    { path: 'a.md', text: '% Title\n\nText.\n' },
    { path: 'b.md', text: 'More.\n\n---\nauthor: B\n...\n' },
  ];
  assert.deepEqual(lint(files), []);
  assert.deepEqual(
    lint(files, { noMetadata: true }).map((d) => [d.rule, d.source, d.line]),
    [
      ['metadata-in-markdown', 'a.md', 1],
      ['metadata-in-markdown', 'b.md', 3],
    ],
  );
  const body = lintSnippet('---\nk: v\n---\n', { noMetadata: true });
  assert.deepEqual(
    body.map((d) => d.rule),
    ['metadata-in-markdown'],
  );
});

test('raw TeX into the same file read again: why Pandoc fails', () => {
  const text = '\\end{foo}\n\n\\begin{foo}\na\n';
  const [d, ...rest] = lint([
    { path: 'ch1.md', text },
    { path: 'ch1.md', text },
  ]);
  assert.deepEqual(rest, []);
  assert.equal(d.rule, 'pandoc-parse-error');
  assert.deepEqual([d.source, d.line, d.column], ['ch1.md', 3, 1]);
  assert.equal(d.callouts.problem, 'raw TeX runs on into ch1.md again');
  assert.equal(d.callouts.remedy, 'End the TeX in ch1.md.');
});

// A macro that expands to itself, and the use that does.
const LOOPS = {
  'a command that wraps itself': [
    '\\renewcommand{\\emph}[1]{\\emph{#1!}}\n\nText \\emph{a}.\n',
    '\\emph{a}',
  ],
  'two that use each other, in math': [
    '\\newcommand{\\a}{\\b}\n\\newcommand{\\b}{\\a}\n\nMath $1 + \\a$.\n',
    '\\a$',
  ],
  'in display math': [
    '\\newcommand{\\x}{\\x}\n\n$$\n  1 +\n  \\x\n$$\n',
    '\\x\n',
  ],
  'in a quote in a list': [
    '- a\n\n  > \\newcommand{\\x}{\\x}\n  >\n  > has \\x in\n',
    '\\x in',
  ],
  'after an unknown command': [
    '\\newcommand{\\x}{\\foo\\x}\n\na \\x b\n',
    '\\x b',
  ],
  'an environment': [
    '\\newenvironment{q}{\\begin{q}}{\\end{q}}\n\n\\begin{q}\nx\n\\end{q}\n',
    '\\begin{q}\nx',
    'q',
  ],
  'a command that begins the environment of its name': [
    '\\newcommand{\\center}{\\begin{center}}\n\na \\center b\n',
    '\\center b',
  ],
  'through a conditional': [
    '\\renewcommand{\\emph}[1]{\\ifmmode\\textit{#1}\\else\\emph{#1}\\fi}\n\\newcommand{\\term}[1]{\\emph{#1}}\n\nText \\term{a}.\n',
    '\\term{a}',
    'ifmmode',
  ],
  'defined and used in one environment': [
    '\\begin{center}\n\\newcommand{\\y}{\\y}\n\\y\n\\end{center}\n',
    '\\y\n\\end',
  ],
};

for (const [name, [text, use, named = use.match(/\w+/)?.[0]]] of Object.entries(
  LOOPS,
)) {
  test(`a macro that expands to itself, at its use: ${name}`, () => {
    const files = [
      { path: 'a.md', text: 'One.[^gone]\n' },
      { path: 'b.md', text },
    ];
    const [d, ...rest] = lint(files);
    assert.deepEqual(rest, []);
    const macro = /^\\\w+/.exec(use)?.[0] ?? '';
    assert.deepEqual(
      [d.rule, d.severity, d.source, text.slice(d.start, d.end)],
      ['pandoc-macro-loop', 'error', 'b.md', macro],
    );
    assert.equal(d.start, text.indexOf(use));
    const loop = `oop encountered in expanding macro ${named}`;
    assert.equal(d.callouts.problem, `l${loop}`);
    assert.throws(
      () => pandocFiles(files),
      (e) => e instanceof Error && e.message.includes(loop),
    );
  });
}

test('a macro that expands to itself and is never used is fine', () => {
  const text = '\\newcommand{\\x}{\\x}\n\nNever used.\n';
  assert.deepEqual(lint([{ path: 'a.md', text }]), []);
});

test('a macro that expands to itself: the remedy, which Pandoc reads', () => {
  const loops = '\\renewcommand{\\emph}[1]{\\emph{#1!}}\n\nText \\emph{a}.\n';
  const [{ callouts }] = lint([{ path: 'a.md', text: loops }]);
  const saved = '\\let\\oldemph\\emph';
  assert.ok(callouts.remedy?.includes(saved));
  const text = `${saved}\n${loops.replace('{\\emph{#1', '{\\oldemph{#1')}`;
  assert.deepEqual(lint([{ path: 'a.md', text }]), []);
  pandocFiles([{ path: 'a.md', text }]);
});

test('a file that is not UTF-8: once for each, at its first such byte', () => {
  const files = [
    { path: 'a.md', text: Buffer.from('ok\n\na \xe9 \xe8\n', 'latin1') },
    { path: 'b.md', text: Buffer.from('caf\xe9\n') },
    { path: 'c.md', text: Buffer.from('\xff', 'latin1') },
  ];
  const ours = lint(files.map((f) => ({ path: f.path, ...decode(f.text) })));
  assert.deepEqual(
    ours.map((d) => [d.rule, d.severity, d.source, d.line, d.column]),
    [
      ['not-utf8-encoded', 'warn', 'a.md', 3, 3],
      ['not-utf8-encoded', 'warn', 'c.md', 1, 1],
    ],
  );
  assert.deepEqual(ours[0].callouts.verbatim, ['3 | a \xe9 \xe8', '  |   ^']);
  assert.deepEqual(
    pandocFiles(files).log.map((m) => [m.type, m.verbosity, m.source]),
    [
      ['NotUTF8Encoded', 'WARNING', 'a.md'],
      ['NotUTF8Encoded', 'WARNING', 'c.md'],
    ],
  );
});

test('a file that is not UTF-8, and a parse error: both, as Pandoc has it', () => {
  const files = [
    { path: 'a.md', text: Buffer.from('caf\xe9\n', 'latin1') },
    {
      path: 'b.md',
      text: Buffer.from('---\ntitle: \x93A\x94\n---\n', 'latin1'),
    },
  ];
  const ours = lint(files.map((f) => ({ path: f.path, ...decode(f.text) })));
  assert.deepEqual(
    ours.map((d) => [d.rule, d.source, d.line, d.column]),
    [
      ['not-utf8-encoded', 'a.md', 1, 4],
      ['not-utf8-encoded', 'b.md', 2, 8],
      ['pandoc-parse-error', 'b.md', 2, 8],
    ],
  );
  assert.throws(
    () => pandocFiles(files),
    /a\.md is not UTF-8[\s\S]*b\.md is not UTF-8[\s\S]*U\+0093/,
  );
});
