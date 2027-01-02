# Pandoc Language Tools

[Pandoc](https://pandoc.org/) Markdown in VS Code: its markup in color, and what
Pandoc would misread or warn of, underlined as you type.

## Color

Fenced divs, spans, the attributes of headings, links, images and code, and raw
TeX and HTML:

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

## Findings

A div never closed, a list Pandoc reads as text, a link to a reference nothing
defines: each is underlined where it is, and listed under **Problems**. They are
[pandoc-lint's](https://github.com/knight-owl-dev/prettier-plugin-pandoc/blob/main/packages/pandoc-lint/README.md#rules),
which a build can run too.

They are off until a project asks for them, with a `.pandoc-ls.yaml` at its
root. An empty one checks each Markdown file you open. One that names the
chapters checks them as one book, your unsaved text included:

```yaml
files:
  - introduction.md
  - chapter-1.md
```

[The config](https://github.com/knight-owl-dev/prettier-plugin-pandoc/blob/main/packages/pandoc-language-server/README.md#the-config)
can also leave files out, and give each check a severity.

If they look stuck, run **Pandoc: Restart Language Server** from the Command
Palette.

## Annotations

The comments that describe a project's classes are colored too, in Markdown, in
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

Findings need the files on disk, in a folder you trust. VS Code for the Web, and
Restricted Mode, have the colors alone.

Color goes by one line at a time, so some markup stays plain:

- the attributes of a heading underlined with `===` or `---`;
- attributes past the end of the line they start on;
- spans in an image's caption, and the attributes of a table's caption;
- attributes after a code block's language, as in ` ```lua {.numberLines} `.

And some is colored that Pandoc reads as text:

- an opening `:::` right under a line of text: it needs a blank line above it,
  and a finding says so;
- a `:::` or a code block in a list, indented past its text.

## License

GPL-2.0-or-later, as Pandoc's.
[The source](https://github.com/knight-owl-dev/prettier-plugin-pandoc/tree/main/editors/vscode).
