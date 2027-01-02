// LaTeX read as Pandoc's LaTeX reader reads it, with raw TeX off and on and
// macros on and off; spans in order, each within its parent's.

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { readLaTeX, withoutSpans } from '../src/index.js';
import { pandocLaTeXAst } from './helpers/oracle.js';
import { assertNested } from './helpers/spans.js';

const VARIANTS = ['', '+raw_tex', '-latex_macros', '+raw_tex-latex_macros'];

const CASES = {
  paragraphs: 'Hello  world.\nNext line.\n\n\n Second  paragraph.\n',
  'dashes, quotes and ties':
    "a - b -- c --- d, ``double'' `single' it's \"`babel\"' “curly” ‘s’ x~y ''",
  'quotes left open': "``open and `open, then 'apostrophe' ok`'",
  'special characters': 'a # b & c _ d ^ e | f ^^41^^7a',
  comments: 'a % comment\nb%\nc\n%only\n\nd',
  groups: 'A {group} and {} and {{nested}} {\\bgroup x\\egroup}.',
  math: 'Math $x^2$, $$y$$, \\(a\\), \\[b\\], \\ensuremath{c}, $a{b}$, $\\$x$.',
  'math left open': 'a $$ b',
  'math environments':
    '\\begin{equation}\nx = 1\n\\end{equation}\n\\begin{align*}a&b\\\\c&d\\end{align*} and \\begin{math}m\\end{math}\n\\begin{dgroup}d\\end{dgroup}',
  'unknown commands':
    '\\unknown{arg} and \\foo[opt]{x}{y} \\qux*{z} \\baz<2>{w} \\noindent text \\index{i}',
  'block commands':
    '\\vspace{1em}\n\n\\maketitle\n\\clearpage text\n\n\\foo{a}\\qux{b}\n\nafter',
  'unknown environments':
    '\\begin{foo}[o]\nbody \\qcolor\n\\end{foo}\n\n\\begin{bar}a}b\\end{bar}',
  'macros defined and used':
    '\\newcommand{\\foo}{bar}\\newcommand\\two[2]{#2-#1}\\newcommand{\\opt}[2][d]{(#1,#2)}\n\\foo{} baz \\foo \\two{a}{b} \\opt{x} \\opt[y]{z}',
  'macros redefined':
    '\\newcommand{\\x}{A}\\newcommand{\\x}{B}\\x \\renewcommand{\\x}{C}\\x \\providecommand{\\x}{D}\\x \\providecommand{\\y}{E}\\y',
  'def, let and edef':
    '\\def\\x#1{<#1>}\\x{a} \\x b \\def\\y#1.{(#1)}\\y z. \\let\\z\\x\\z{c} \\edef\\w{\\x{d}}\\w \\let\\q=a\\q',
  "Pandoc's template macros, defined":
    '\\newcommand\\pandocbounded[1]{[#1]}\n\\def\\pandocfootnotemark#1{M}\\gdef\\pandocfootnotetext#1#2{T}\\let\\pandocbounded\\relax\n\\pandocbounded{x} a\\pandocfootnotemark{1} b\\pandocfootnotetext{1}{note}',
  'global definitions': '{\\def\\x{L}\\gdef\\y{G}\\global\\def\\z{Z}}\\x\\y\\z',
  conditionals:
    '\\iftrue yes\\else no\\fi \\iffalse A\\else B\\fi \\newif\\iffoo \\iffoo T\\else F\\fi \\footrue \\iffoo T\\else F\\fi \\newif\\foo x \\foo y',
  'conditionals nested':
    '\\newif\\iffoo\n\\iffalse \\ifx ab c\\fi d\\else e\\fi\n\n\\iftrue x\\iffoo y\\fi z\\else w\\fi\n\n\\iffalse a\\iffoo b\\else c\\fi d\\else e\\fi f\n\n\\let\\myif\\iftrue \\iffalse \\myif g\\fi h\\else i\\fi\n\n\\iftrue j \\iffalse',
  'expansions: of a special macro, of defaults, of a final newline':
    '\\def\\foo{bar}\\def\\x{a\n}\n\\iftrue\\foo\\fi\n\n\\newcommand{\\opt}[2][#2]{(#1)}\\opt{x} \\opt[y]{z}\n\n\\x\nb\n\n\\x % c\nd\n\n\\x\n\ne\n',
  'environments defined':
    '\\newenvironment{e}[1]{[#1:}{]}\n\\begin{e}{x}body\\end{e}\n\n\\DeclareMathOperator{\\op}{op}$\\op x$',
  'number of arguments':
    '\\newcommand{\\qa}[ 2 ]{#1#2}\\qa xy \\newcommand{\\qb}[(1)]{#1}\\qb z \\newcommand{\\qc}[0x2]{#2#1}\\qc pq \\newcommand{\\qd}[-1]{<#1>}\\qd',
  theorems:
    '\\newtheorem{thm}{Theorem}\\newtheorem{lem}[thm]{Lemma}\\theoremstyle{definition}\\newtheorem*{defn}{Definition}\\theoremstyle{remark}\\newtheorem{rem}{Remark}[thm]\n\\begin{thm}\nA claim.\n\n\\end{thm}\n\\begin{lem}[Note]\n$x$ holds.\n\\end{lem}\n\\begin{defn}Def.\\end{defn}\n\\begin{rem}\n\\vspace{1em}\n\nR.\n\\end{rem}',
  proofs:
    '\\begin{proof}\nEasy.\n\\end{proof}\n\\begin{proof}[Sketch]\n$x$\n\n\\begin{foo}y\\end{foo}\n\\end{proof}\n\\begin{proof}[\\def\\q{Q}S] \\q\\end{proof}',
  'math mode in a macro after `$`':
    '\\def\\x{\\ifmmode a\\else $b$\\fi}$\\x$ $$\\x$$ \\x',
  'theorems numbered and not':
    '\\newtheorem{a}{A}[section]\n\\newtheorem{b}[a]{B}\n\\newtheorem*{c}{C}\n\\newtheorem*{d}[a]{D}\n\\newtheorem {e} {E}\n\n\\begin{a}x\\end{a}\n\\begin{b}x\\end{b}\n\\begin{c}x\\end{c}\n\\begin{e}x\\end{e}',
};

for (const [name, text] of Object.entries(CASES)) {
  for (const ext of VARIANTS) {
    test(`${name}: Pandoc's AST (latex${ext})`, () => {
      const extensions = ext.match(/[+-][a-z_]+/g) ?? [];
      assert.deepEqual(
        withoutSpans(readLaTeX(text, { extensions })),
        pandocLaTeXAst(text, ext),
      );
    });
  }
  test(`${name}: spans in order, each within its parent's`, () => {
    for (const ext of VARIANTS) {
      const extensions = ext.match(/[+-][a-z_]+/g) ?? [];
      const { blocks } = readLaTeX(text, { extensions });
      assertNested(blocks, 0, text.length, `latex${ext}`);
    }
  });
}

test('spans: a paragraph runs from its first inline to its last', () => {
  const text = '  a {b} $c$\n\nd\n';
  const [p, q] = readLaTeX(text).blocks;
  assert.deepEqual(
    [p, q].map((b) => text.slice(b.start, b.end)),
    ['a {b} $c$', 'd'],
  );
  assert.deepEqual(
    p.c.map((x) => text.slice(x.start, x.end)),
    ['a', ' ', '{b}', ' ', '$c$'],
  );
});

test('spans: a macro expansion spans nothing, where the macro starts', () => {
  const text = '\\def\\x{a b}x \\x{} y';
  const [{ c: inlines }] = readLaTeX(text).blocks;
  assert.deepEqual(
    inlines.map((x) => [x.t, x.start, x.end]),
    [
      ['Str', 11, 12],
      ['Space', 12, 13],
      ['Str', 13, 13],
      ['Space', 13, 13],
      ['Str', 13, 13],
      ['Space', 17, 18],
      ['Str', 18, 19],
    ],
  );
});

test('spans: raw TeX and environments run from their commands', () => {
  const text = 'a \\foo[o]{x} b\n\n\\begin{bar}\nc\n\\end{bar}\n';
  const [p, env] = readLaTeX(text, { extensions: ['+raw_tex'] }).blocks;
  assert.equal(text.slice(p.c[2].start, p.c[2].end), '\\foo[o]{x}');
  assert.equal(text.slice(env.start, env.end), '\\begin{bar}\nc\n\\end{bar}');
});

test('a document Pandoc fails to read fails', () => {
  assert.throws(() => readLaTeX('a } b'), /the LaTeX reader failed/);
});

test('a macro expanding to itself at one position fails as a loop', () => {
  const text =
    '\\makeatletter\n\\def\\small{\\@setfontsize\\small\\@ixpt{10}}\n\\makeatother\n\\small test\n';
  assert.throws(() => readLaTeX(text), {
    name: 'PandocMacroLoop',
    message: 'Loop encountered in expanding macro small',
  });
});

test('a macro loop is at its use in the source, tabs and returns in it', () => {
  for (const text of [
    '\t\\newcommand{\\x}{\\x}\na\t\\x b\n',
    '\\newcommand{\\x}{\\x}\r\n\r\na \\x b\r\n',
  ]) {
    const start = text.lastIndexOf('\\x');
    assert.throws(() => readLaTeX(text), { start, end: start });
  }
});
