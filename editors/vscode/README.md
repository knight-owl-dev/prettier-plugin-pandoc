# Pandoc Language Tools

Colors [Pandoc](https://pandoc.org/) Markdown in VS Code: fenced divs, spans,
the attributes of headings, links, images and code, and raw TeX and HTML.

```markdown
::: {.pullquote style="ruled"}

A line worth [repeating]{.smallcaps lang=en}.

:::

![A map](map.png){width=50%}
```

Raw text has its own language's colors: a `{=latex}` or `{=html}` block or code,
a TeX command, and a TeX environment, where `*this*` is no emphasis.

It adds to VS Code's own Markdown, so the preview, the outline and your other
extensions work as before. The colors are your theme's. What Pandoc reads as
text stays plain, where one line can tell: `::: {.note} Title` does, as a fence
takes no title.

## Annotations

It also colors the comments that describe a project's classes, in Markdown, in
YAML, and in a code block of either:

```markdown
<!--
A quotation pulled out of the text.

@class pullquote (div)
@attr style : "plain" | "ruled" = plain - Whether rules draw above and below.
-->
```

[The annotations' spec](https://github.com/knight-owl-dev/prettier-plugin-pandoc/blob/main/packages/pandoc-annotations/SPEC.md)
has the syntax.

## Limits

Color goes by one line at a time, so these stay plain:

- the attributes of a heading underlined with `===` or `---`;
- a span's or a link's attributes past the end of their line, or after an
  address that starts one, and the opening bracket of a span that ends on a
  later line;
- a fence's attributes from a quoted value that runs past its line;
- spans in an image's caption, and the attributes of a table's caption and of a
  link definition;
- divs in a list in a quote, or in one marked `#.`, `a.` or `(@)`, and those in
  a code block of Markdown in a list marked `100.`;
- attributes after a code block's language, as in ` ```lua {.numberLines} `;
- the rest of a table's cell after the span, TeX command or raw code that starts
  it, with no space after the `|`;
- markup in the braces after a TeX font size, as in `\large{*this*}`;
- a TeX environment's `\end` indented four spaces or more, and an indented line
  right under it.

And these are colored, though Pandoc reads them as text:

- an opening `:::` right under a line of text: it needs a blank line above it;
- a `:::` or a code block in a list, a footnote or a definition, indented past
  its text;
- the attributes of a heading that is indented, outside a list;
- what is in an indented code block right after a table's `: Caption`;
- what looks like Pandoc's markup in a TeX command's argument, past the end of
  its line or on a line that starts with HTML;
- the same in a TeX environment over lines that starts mid-line, and in any
  other past a line that looks like a heading, a `:::` or a code block, or past
  the end of an inner one with the same name;
- the rest of a line after a TeX command's `{` that nothing closes;
- what is in a code block with no language inside one of Markdown;
- what is in code right after an HTML comment that starts a line, or in a
  comment after that one or in a table's cell;
- what is past the first empty line of a code block or a `<pre>` right under
  other HTML.

## License

GPL-2.0-or-later, as Pandoc's.
[The source](https://github.com/knight-owl-dev/prettier-plugin-pandoc/tree/main/editors/vscode).
