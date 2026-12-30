// Inline commands in LaTeX, read as Pandoc reads them, with raw TeX off
// and on.

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { readLaTeX, withoutSpans } from '../src/index.js';
import { pandocLaTeXAst } from './helpers/oracle.js';
import { assertNested } from './helpers/spans.js';

const VARIANTS = ['', '+raw_tex'];

const CASES = {
  'fonts and styles':
    "\\emph{ a b } \\textit{x} \\textbf{y}\\textsc{z} \\textsf{s} \\texttt{t--t ``q''} \\alert<2>{al} \\textsuperscript{2}\\textsubscript{i} \\textnormal{n} \\underline{u}",
  'boxes, lettrines and PDF strings':
    '\\mbox{a b\\\\c} \\hbox{h} \\vbox{v} \\lettrine[x]{L}{orem} \\texorpdfstring{A}{B}',
  'old TeX commands':
    '{\\em a b} {\\it c} {\\bf d} {\\tt e f} {\\rm g} {\\itshape h} {\\scshape i} {\\bfseries j}',
  case: '\\MakeUppercase{straße x} \\MakeLowercase{ΣΑΣ Ab} \\uppercase{q}',
  'footnotes and labels in them':
    'a\\footnote{note \\label{fn} here}b \\ref{fn} \\thanks[x]{t}',
  'footnote marks and texts':
    'a\\footnotemark{} b\\footnotetext{text} c\\footnotemark[5] d\\footnotetext[5]{five} e\\footnotemark[9]',
  "Pandoc's deferred notes, marks in their texts":
    '\\begin{tabular}{l}\na\\pandocfootnotemark{1}\\\\\n\\end{tabular}\n\\pandocfootnotetext{1}{one \\pandocfootnotemark{2}}\\pandocfootnotetext{2}{nested}\n\nb\\pandocfootnotemark{x y} c\\pandocfootnotetext{x y}{ex} d\\pandocfootnotemark{z} e\\pandocfootnotemark{s}\\pandocfootnotetext{s}{self \\pandocfootnotemark{s}} f\\footnotemark{}\\footnotetext{num}',
  'the footnote counter moved':
    'a\\footnotemark{} b\\footnotemark{}\n\n\\addtocounter{footnote}{-1}\n\\footnotetext{one}\n\\addtocounter{footnote}{1}\n\\footnotetext{two}\n\n\\addtocounter{page}{2} c\\footnotemark[3]\\addtocounter{footnote}{(- 1)}\\footnotetext{(-1)} \\addtocounter{footnote}{0x2}\\addtocounter{footnote}{1.0}\\addtocounter{footnote}{x}\\addtocounter{footnote}{1}{y}',
  'line breaks and passthrough': 'x\\newline y \\passthrough{\\texttt{a\\%b}}',
  links:
    '\\url{http://a.b/c\\_d#e} \\url{a\\\\b\\x\\\\\\%d} \\nolinkurl{x\\%y} \\href{http://z}{zed} \\hyperlink{t}{to t} \\hyperref[lab]{L} \\hyperref{u}{c}{n}{T} \\hypertarget{h}{H}',
  'hyphenat and colors':
    '\\nohyphens{n} \\textnhtt{a b} \\nhttfamily{c} \\textcolor{red}{r} \\colorbox[rgb]{1,0,0}{bg}',
  toggles:
    '\\newtoggle{t}\\toggletrue{t}\\iftoggle{t}{yes}{no} \\togglefalse{t}\\iftoggle{t}{yes}{no} \\iftoggle{u}{a}{b} c\n\n\\iftoggle{t}{Y}{N}\n\n\\iftoggle{v}{V}{W}\n\n\\}\\iftoggle{v}{V}{W}',
  'soul, ulem, ifdim':
    '\\st{s} \\ul{u} \\hl{ h } \\sout{o} \\uline{l} \\ifdim\\x>1pt big\\fi \\pandocbounded{p}',
  'verbatim and inline code':
    '\\verb!a\\!b! \\verb+x\\+y+ \\verb|a b| \\verb+x\\y+ \\Verb!q! \\lstinline[language=Python]{print(1)} \\lstinline|z| \\mintinline{c}{int x;} \\verb|a}|',
  'symbols and letters':
    '\\pounds\\euro \\textdegree \\aa\\AA\\ss\\o\\O\\L\\l\\ae\\AE\\oe\\OE\\i\\j',
  accents:
    "\\'e \\`a \\^o \\~n \\\"u \\c{c} \\v{s} \\H{o} \\k{a} \\={a} \\.{z} \\u{g} \\r{a} \\b{b} \\d{d} \\t{oo} \\'{} \\^ x \\textcircled{a} \\newtie{x} \\G{a}",
  characters:
    '\\ldots \\dots \\sim \\$ \\% \\& \\# \\_ \\{ \\} \\- \\qed \\lq\\rq \\textquoteleft \\/ a\\\\b \\, \\@ \\ \\ps x \\TeX\\ \\LaTeX \\bar \\slash \\faCheck \\bshyp \\glqq x\\grqq \\guillemetleft \\textquotedbl',
  biblatex:
    '\\RN{12} \\Rn{2024} \\RN 7 \\mkbibquote{q} \\mkbibemph{e} \\mkbibparens{p} \\mkbibbrackets{b} \\autocap{a} \\bibstring{and} \\adddot\\adddotspace\\addabbrvspace\\hyphen',
  references:
    '\\label{x} \\ref{x} \\cref{x} \\Cref{x} \\vref{x} \\eqref{x} \\autoref{x}',
  'LaTeX3 syntax, constants and argument markers':
    '\\ExplSyntaxOn\n\\ShowCommand\\foo \\ShowEnvironment{bar}\n\\DeclareKeys[x]{a=b} \\DeclareUnknownKeyHandler{h} \\ProcessKeyOptions[p] \\SetKeys[q]{k}\n\\c_ampersand_str \\c_atsign_str \\c_backslash_str \\c_left_brace_str \\c_right_brace_str \\c_circumflex_str \\c_colon_str \\c_dollar_str \\c_hash_str \\c_percent_str \\c_tilde_str \\c_underscore_str\n\\ExplSyntaxOff\n\na {\\ttfamily b c } d \\NoValue{} \\BooleanTrue{} \\BooleanFalse{} e\n',
  'LaTeX3 case changing':
    "\\DeclareUppercaseExclusions{iPhone, eBay}\n\\DeclareTitlecaseExclusions{of,the}\n\\DeclareLowercaseExclusions{NASA}\n\\AddToNoCaseChangeList{\\foo}\n\\DeclareCaseChangeEquivalent\\bar{\\baz}\n\\DeclareUppercaseMapping[de]{x}{y}\n\\DeclareLowercaseMapping{x}{y}\n\\DeclareTitlecaseMapping[de]{x}{y}\n\n\\MakeUppercase{an iPhone and \\emph{eBay}, \\NoCaseChange{keep} $x$ \\texttt{code} \\cite{key} \\textsuperscript{sup} ``q'' \\href{u}{link}}\n\n\\MakeUppercase[lang=de]{straße} \\MakeLowercase{NASA and NATO \\textbf{BOLD}} \\uppercase{ǆx}\n\n\\MakeTitlecase{\\emph{ǆa} of \\textbf{the} world} \\MakeTitlecase[words=all]{war of the worlds ﬂy \\emph{x y}}\n\n\\MakeTitlecase{ßa} \\MakeTitlecase{ა} \\MakeTitlecase{{} \\textsuperscript{s} z}\n\n\\MakeTitlecase{\\NoCaseChange{x}y} \\MakeTitlecase[words=all]{a\\\\b c~d}\n\nx\\CaseSwitch{a}{b}{c}{d}y \\NoCaseChange{n}\n\n\\MakeUppercase{a\\NoCaseChange{b}c} \\MakeUppercase{\\footnote{note} x}\n\n\\MakeTitlecase{ᾷ} \\MakeTitlecase{ﬂ} \\MakeTitlecase[words=all]{ǉ ῳ}\n",
  acronyms: '\\gls{api} \\Glspl{api} \\acf{x} \\acsp{y}',
  'cleveref labels':
    '\\section{A}\\label[sec]{s}\n\nSee \\ref{s}. \\label[eq]{e}\\cref{e}\n\n\\begin{figure}\\caption[s]{A \\label[fig]{f}}\\label [fig]\n{g}\\end{figure}',
  'inline code after spaces':
    '\\mintinline{c} |x y| \\lstinline [language=C] {a b} \\lstinline  +q+ \\verb|z|',
  'plain TeX font setup':
    '\\font\\tenBbb=msbm10 at 12pt \\font\\x = cmr10 scaled\\magstep1 \\font\\y=a scaled 1200 \\newfam\\Bbbfam \\textfont\\Bbbfam=\\tenBbb \\scriptfont1=\\seveni \\scriptscriptfont\\Bbbfam=\\fiveBbb text',
  'package messages, struts and paths':
    'a \\PackageError{p}{m}{h} b\\ClassWarning{c}{d} e\n\n\\PackageInfo{a}{b}\n\n\\strut x\\strut{} \\path{a\\_b}',
  rules:
    '\\hrule height 1ex width0.6pt\nText\n\n\\vrule width 1pt text \\hrule\n\na\\vrule height1truecm b \\rule{1em}{2pt}\n\n\\noindent\\rule{\\linewidth}{0.4pt} after\n\n\\rule{0pt}{2pt}\n\nx \\rule[1pt]{0.5\\textwidth}{1pt} y',
  'boxes in a paragraph':
    '\\centerline{b} c\n\n\\resizebox{1cm}{!}{x} y\n\n\\rotatebox{9}{r} \\hbox{a b}',
  'running heads': 'a \\markboth{x}{y} b\n\n\\markright{z} c',
  'footnote numbers in parentheses, a space after one':
    'a\\footnotemark[(5)] b\\footnotetext[0x5]{five} c\\footnotemark[(6) ] d\\footnotetext[6]{six}',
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

test('spans: verbatim cut at its delimiter keeps the text after', () => {
  const text = '\\verb|a|b c';
  const [{ c: inlines }] = readLaTeX(text).blocks;
  assert.deepEqual(
    inlines.map((x) => text.slice(x.start, x.end)),
    ['\\verb|a|', 'b', ' ', 'c'],
  );
});
