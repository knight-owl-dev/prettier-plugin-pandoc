// Block commands in LaTeX, read as Pandoc reads them, with raw TeX off
// and on and macros on and off.

// @ts-nocheck

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { readLaTeX, withoutSpans } from '../src/index.js';
import { pandocLaTeXAst } from './helpers/oracle.js';
import { assertNested } from './helpers/spans.js';

const VARIANTS = ['', '+raw_tex', '-latex_macros'];

const CASES = {
  sections:
    '\\section{Intro} text \\subsection*{Star} \\subsubsection{Deep}\\label{d} \\ref{d}\n\n\\paragraph{P} \\subparagraph{SP} \\minisec{M}',
  'chapters and numbering':
    '\\chapter{One}\\section{A}\\section{A}\\chapter{Two}\\section[short]{B}',
  parts: '\\part{P}\\section{S}',
  'title and authors':
    '\\title{The Title}\\author{A. One \\and B. Two}\\date{2024}\\subtitle{Sub}\\dedication{D}\ntext \\maketitle',
  'title of blocks': '\\title{{\\bf Bold} title}\\author{Solo}',
  letters: '\\opening{Dear X,} Body. \\closing{Regards}\n\\signature{Me}',
  'letters with an author': '\\author{A}\\opening{Hi} \\closing{Bye}',
  'paragraph breaks and rules':
    'a \\par b\n\n\\hrule \\rule{0pt}{2pt} \\rule{1cm}{2pt} \\rule[1pt]{0.0in}{1pt} \\plainbreak{x} \\pfbreak \\strut \\raggedright',
  'centerline, caption and loose items':
    '\\centerline{ Centered } \\caption{Cap} \\item x',
  bibliography: '\\bibliography{refs, more.bib} \\addbibresource{x.bib}',
  hypertargets:
    '\\hypertarget{h1}{\\section{Head}} \\hypertarget{x}{\\section{Other}} \\hypertarget{y}{Para}',
  'colored blocks': '\\textcolor{red}{\\section{S}} \\colorbox{blue}{x}',
  'epigraph and package errors':
    '\\epigraph{Quote}{Source} \\PackageError{a}{b}{c} after',
  parbox: '\\parbox[t]{5cm}{Inside}',
  preamble:
    '\\documentclass[12pt]{article}\n\\newcommand{\\foo}{bar}\n\\begin{filecontents}{x.tex}\nhello\n\\end{filecontents}\n\\title{T}\n\\foo',
  endinput: 'before \\endinput after',
  'closed groups':
    '\\begingroup a\\endgroup\n\n\\bgroup \\begin{quote}a\\end{quote}\\egroup b',
  'groups in groups':
    '\\begingroup a \\bgroup b\\egroup c\\endgroup\n\nd \\endgroup e\n\n\\begingroup f\n\ng',
  'a group left open':
    '\\begingroup\\begin{quote}a\\end{quote}\n\n\\begingroup\n\nb',
  'a stray group end': 'a\n\n\\endgroup\n\nb\\egroup',
  'groups open at the end of the document':
    '\\begin{document}\n\\begingroup\n\n\\begin{quote}x\\end{quote}\n\n{\n\n\\begin{itemize}\\item a\\end{itemize}\n\n\\end{document}\nz',
  'a brace left open in the preamble':
    '\\documentclass{article}\n\\foo{\n\\begin{document}\nx\n\\end{document}',
  'environments that are macros in a group':
    '\\newenvironment{mine}{\\begin{quote}}{\\end{quote}}\\begingroup\\begin{mine}b\\end{mine}\n\nc',
  'definitions of packages':
    '\\newcolumntype{L}[1]{>{\\raggedright}p{#1}}\n\\newtcolorbox[init]{bx}[2][]{colback=red}\n\\renewtcblisting{q}{a}\nText',
  'titles, institutes, addresses and dates':
    '\\title{A\n\nB}\\institute{X \\and Y}\\address{a \\and b\\\\c}\\date{d\n\ne}\\author{P\\and Q}\\begin{document}x\\end{document}',
  'an address of paragraphs in a letter':
    '\\address{a\n\nb}\\begin{letter}{Q}\\opening{Hi}x\\end{letter}',
  'an address of a block in a letter':
    '\\address{\\begin{quote}q\\end{quote}}\\begin{letter}{Q}x\\end{letter}',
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

test("metadata in the order of Pandoc's", () => {
  const text = '\\title{T}\\date{D}\\author{A}\\title{U}\\nocite{x}';
  assert.deepEqual(
    Object.keys(readLaTeX(text).meta),
    Object.keys(pandocLaTeXAst(text).meta),
  );
});

// Pandoc refuses these with `raw_tex`.
const BLOCKS_IN_COMMANDS = {
  'lists and paragraphs in font commands':
    '\\textit{\\begin{itemize}\\item a\\end{itemize}} b\n\n\\textbf{a\n\nb} \\texttt{x\n\ny} \\underline{\\begin{quote}q\\end{quote}}\n\n\\emph{plain} text',
  'tables and paragraphs in boxes':
    '\\resizebox{1cm}{!}{\\begin{tabular}{l}a\\end{tabular}}\n\n\\scalebox{2}[1]{x\n\ny} z \\rotatebox[origin=c]{90}{r} \\reflectbox{\\parbox{1cm}{p}} \\adjustbox{width=1cm}{q} \\resizebox*{1cm}{2cm}{s}\n\n\\hbox{\\parbox{1cm}{a\\\\b}} \\mbox{a b} \\vbox{x\\hrule y} \\vbox{\\hrule width 1pt}\n\n\\centerline{\\begin{tabular}{l}a\\end{tabular}}\n\n\\centerline{b} c\n\nd \\centerline{ e } f\n\ng \\scalebox{2}{\\begin{tikzpicture}\\end{tikzpicture}} h',
};

for (const [name, text] of Object.entries(BLOCKS_IN_COMMANDS)) {
  test(`${name}: Pandoc's AST`, () => {
    assert.deepEqual(withoutSpans(readLaTeX(text)), pandocLaTeXAst(text));
  });
}
