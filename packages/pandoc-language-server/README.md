# @knight-owl-llc/pandoc-language-server

A language server for Pandoc Markdown: what
[`pandoc-lint`](https://github.com/knight-owl-dev/prettier-plugin-pandoc/blob/main/packages/pandoc-lint/README.md)
finds in a manuscript, shown in the editor as the author types.

The chapters are read as one document, as Pandoc reads them, with the editor's
unsaved text in place of what is on disk. So an edit to one chapter that breaks
a link in another shows there too, open or not.

## Install

In VS Code, install
[Pandoc Language Tools](https://marketplace.visualstudio.com/items?itemName=knight-owl-llc.pandoc-language-tools),
which has the server in it.

For any other editor that speaks the
[Language Server Protocol](https://microsoft.github.io/language-server-protocol/):

```sh
npm install --global @knight-owl-llc/pandoc-language-server
```

In Neovim 0.11 or later:

```lua
vim.lsp.config("pandoc", {
  cmd = { "pandoc-language-server" },
  filetypes = { "markdown", "pandoc" },
  root_markers = { ".pandoc-ls.yaml" },
})
vim.lsp.enable("pandoc")
```

The command speaks over standard input and output unless told otherwise:

```sh
pandoc-language-server [--stdio | --node-ipc | --socket=PORT | --pipe=NAME]
pandoc-language-server --version
```

## The config

A `.pandoc-ls.yaml` at a project's root turns checking on. Without one, nothing
is checked: a README right for GitHub may not be for Pandoc, which reads a list
right under a paragraph as text.

```yaml
files: publish.txt
exclude:
  - drafts/**
diagnostics:
  metadata-in-markdown: error
  note-defined-but-not-used: off
```

| Key           | What it holds                                                                         |
| ------------- | ------------------------------------------------------------------------------------- |
| `files`       | The chapters in order: a list of them, or the name of a file that lists one to a line |
| `exclude`     | Files whose findings are hidden: paths, folders or globs                              |
| `diagnostics` | A severity for each check: `error`, `warning`, `information`, `hint` or `off`         |
| `library`     | Annotations that come with a package the project uses; not read yet                   |
| `annotations` | The project's own files with annotations, besides its chapters; not read yet          |

Every key is optional, and the file can be empty. A mistake in it is underlined
where it is written.

With `files`, the chapters are checked and nothing else is. Without, each
Markdown file open in the editor is checked by itself.

A file belongs to the nearest config above it. So an empty one in a folder of
drafts has each draft checked by itself, beside a book that doesn't list them.

A path is relative to the file it is written in, each name in the letter case it
has on disk. In a file that lists chapters, blank lines and lines starting with
`#` are skipped.

A change made outside the editor shows once the editor tells of it, or at the
next edit.

The config is the editor's alone. `pandoc-lint` and the prettier plugin don't
read it, so a build still reports what is hidden here.

### Checks

The checks are
[pandoc-lint's rules](https://github.com/knight-owl-dev/prettier-plugin-pandoc/blob/main/packages/pandoc-lint/README.md#rules).
One with no severity given has the rule's own, except that these are off:
`metadata-in-markdown`, `parsing-unescaped` and `skipped-content`.

A `hint` is easy to miss: VS Code puts a few dots under its first letters and
leaves it out of Problems. `information` is listed there.

### Hiding findings

`exclude` hides a file's from the config. In the file itself, a comment hides
those from there to the next `on`, or to the end:

```markdown
<!-- @pandoc-ls off -->

::: a line of colons, and meant as one

<!-- @pandoc-ls on -->
```

Leave a blank line above each: right under a note's text, it is part of the
note.

A finding goes by where it starts: a div opened above `off` and never closed
still shows.

What is hidden is still read with the rest, as its notes and links may serve
them. An error that stops Pandoc there is shown all the same, as it stops the
whole book.

For a file that isn't meant for Pandoc, such as a template, use `exclude`: where
Pandoc can't read a file, its comments aren't read either.

## License

GPL-2.0-or-later, as Pandoc's: [LICENSE](LICENSE), [NOTICE.md](NOTICE.md).
