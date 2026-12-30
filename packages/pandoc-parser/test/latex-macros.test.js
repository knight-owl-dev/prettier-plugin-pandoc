// Macro definitions and arguments in LaTeX, read as Pandoc reads them, with
// raw TeX off and on, and with macros left alone.

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { readLaTeX, withoutSpans } from '../src/index.js';
import { pandocLaTeXAst } from './helpers/oracle.js';
import { assertNested } from './helpers/spans.js';

const VARIANTS = ['', '+raw_tex', '-latex_macros'];

const CASES = {
  'arguments after spaces and a newline':
    '\\newcommand{\\two}[2]{(#1|#2)}\\two\n{a} % c\n {b} \\two {a}\n\n{b}',
  'a blank line as an argument':
    '\\newcommand{\\f}[1]{<#1>}\\f\n\nx\n\n\\f\n\n\n\ny',
  'optional arguments after spaces':
    '\\newcommand{\\o}[2][d]{(#1,#2)}\\o\n[x]\n{y} \\o  {z} \\footnote [3] {n} \\section [s] {T}',
  'options on the next line':
    '\\\\\n[x] \\hspace\n{1cm} y \\foo [a] {b} c \\alert\n[1]{q}',
  'control sequences \\csname names':
    '\\expandafter\\def\\csname val-1\\endcsname{hi}\\csname val-1\\endcsname\\ x\n\n\\expandafter\\newcommand\\csname foo\\endcsname[1]{[#1]}\\foo{a} \\csname emph\\endcsname{x}',
  '\\csname with no name': '\\csname \\endcsname x \\csname a{b}\\endcsname',
  'environments \\def defines':
    '\\def\\proof{PP}\\begin{proof}x\\end{proof}\n\n\\renewcommand\\endquote{QQ}\\begin{quote}z\\end{quote}',
  'arguments a word ends':
    '\\def\\w#1end{<#1>}\\w somethingend. \\w {braced}end \\w {a}b end',
  'arguments spaces and commands delimit':
    '\\def\\it#1. {[#1]}\\it one. two\n\n\\it one.\ntwo',
  'an argument a command delimits':
    '\\def\\pair#1\\sep#2{(#1;#2)}\\pair a\\sep b \\pair a\\sep   b',
  'an argument \\par delimits':
    '\\def\\p#1\\par{<#1>}\\p text here\n\nnext \\p other\\par z',
  'comments in parameter text':
    '\\def\\p#1% c\n  .{<#1>}\\p text. z\n\n\\def\\foo\\bar\nzz {q}',
  'a name on the next line':
    '\\def\n\\foo\n#1{<#1>}\\foo a\n\n\\def\\baz\n  {body}\\baz',
  'active characters defined': '\\def~{x}\\gdef:{y}a~b:c',
  'active characters let':
    '\\let|\\emph a|b \\newcommand*{"}{z} "q\n\n\\newcommand!{z} ok',
  'active characters with parameters': '\\gdef!#1;{a} b',
  '\\global before no definition': '\\global\\let\\a=\\b \\global\\foo x',
  "algpseudocode's commands":
    '\\algnewcommand\\X{y}\\X \\algrenewcommand{\\X}[1]{z#1}\\X{a}',
  'tokens after an operator name':
    '\\DeclareMathOperator{\\Pol2}{Pol}$\\Pol2 x$',
  'tokens after a robust command name':
    '\\DeclareRobustCommand{\\Q2}[1]{<#1>}\\Q2{x}',
  'a number of arguments in the name braces':
    '\\newcommand{\\foo[1]}{<#1>}\\foo a \\newcommand{{\\bb}}{BB}\\bb',
  'environments defined over lines':
    '\\newenvironment\n{foo}\n[1]\n[d]\n{b#1}\n{e}\n\\begin{foo}x\\end{foo}\\begin{foo}[y]x\\end{foo}',
  'document commands defined over lines':
    '\\NewDocumentCommand\n\\foo\n{o m}\n{<#1|#2>}\\foo[a]{b} \\foo{c}\n\\NewDocumentEnvironment{en}\n{m +b}\n{(#1:#2)}\n{E}\\begin{en}{q}body {x}\\end{en}',
  'copies made over lines':
    '\\newcommand{\\q}{Q}\\NewCommandCopy\n\\r\n\\q\\r \\NewEnvironmentCopy\n{zz}\n{quote}\\begin{zz}a\\end{zz}',
  'dimensions and skips':
    '\\hskip 1truecm x \\hskip .7true cm y \\hskip 2 true pt z \\hskip --1em w \\hskip -\\baselineskip v \\hskip 0.5\\parindent u \\vskip 1pt plus 2pt minus 1fil t \\hspace{1cm} a \\kern-1pt b',
  'key–value lists':
    '\\includegraphics [,width=3cm,,height={2cm}, alt={A}b,trim=]{x.png} \\lstinline[language={C},]|x| \\includegraphics[alt={a},width={0.5\\textwidth}]\n{y}',
  'a label after a braced value':
    '\\begin{lstlisting}[caption={Text}\\label{lst:a},numbers=left]\ncode\n\\end{lstlisting}',
  'arguments of \\write': '\\write\\out{x}\n\na \\write18{y}\n\nb',
  "titlesec's \\titleformat":
    '\\titleformat*{\\section}{\\bf}\n\n\\titleformat{\\section}[hang]{a}{b}{c}{d}[e]\n\nx',
  'commands without arguments':
    '\\noindent{a} b \\newpage{c} \\pagebreak[2]{d} \\foo{a}\n{b}',
  'a group after a space': '\\bar[1]{x}{y} {z}',
  'evaluators in a parse of their own':
    '\\fpeval{0.1 + 0.2}, \\inteval{1+2}, \\inteval{foo(1)}, x\n\ny',
  'items after spaces':
    '\\begin{description}\\item [a] b \\item\n[c] d\\end{description}\\begin{enumerate}\\setcounter {enumi} {3}\\item [x] y\\end{enumerate}',
  'a split into a number of arguments in parentheses, or past 64 bits':
    '\\NewDocumentCommand{\\pair}{>{\\SplitArgument{(1)}{,}}m}{\\two#1}\\newcommand{\\two}[2]{<#1|#2>}\n\\pair{a,b}\n\n\\NewDocumentCommand{\\three}{>{\\SplitArgument{18446744073709551618}{,}}m}{\\show#1}\\newcommand{\\show}[3]{<#1|#2|#3>}\n\\three{a,b,c}',
  'a split into as many arguments as an integer holds, which wraps to none':
    '\\NewDocumentCommand{\\foo}{>{\\SplitArgument{9223372036854775807}{,}}m}{<#1>}\n\\foo{a,b} x',
  'a split into arguments without end, not used, not reached, or processed again':
    '\\NewDocumentCommand{\\foo}{>{\\SplitArgument{(999999999999)}{,}}m}{x}\n\\foo{a,b} y\n\n\\NewDocumentCommand{\\bar}{>{\\TrimSpaces}>{\\SplitArgument{999999999999}{,}}m O{z#1}}{x#2}\n\\bar{a,b}[q] y\n\n\\NewDocumentCommand{\\baz}{>{\\SplitArgument{999999999999}{,}}m}{x#2#1}\n\\baz{a,b} y',
  'a key value between a line separator and a byte order mark':
    '\\includegraphics[alt={ x\u2028 },width=\ufeff3in]{a.png}',
  '1 and -1 to powers with no end':
    '\\fpeval{1^(1/0)}; \\fpeval{1^(0/0)}; \\fpeval{(-1)^(1/0)}; \\fpeval{(-1)^(-1/0)}; \\fpeval{(-1)^(0/0)}; \\fpeval{1^(10^400)}; \\fpeval{max(0,1^(1/0))}; \\fpeval{2^(1/0)}; \\fpeval{1^2}; \\fpeval{(-1)^3}; \\fpeval{0^0}',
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
