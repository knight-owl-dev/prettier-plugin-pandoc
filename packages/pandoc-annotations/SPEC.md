# Annotations for Pandoc Markdown

Version 1.

Pandoc lets a div, a span or a heading carry any class and attribute, and says
nothing of what they mean. An annotation does: a comment that declares a class
or an element's attributes, and the values they accept. An editor or a linter
reads it without knowing how the project implements the class.

## An annotation

A comment in Markdown:

```markdown
<!--
A quotation pulled out of the text.

@class pullquote (div)
@attr style : "plain" | "ruled" = plain - Whether rules draw above and below.
@attr source - The attribution, a line of Markdown.
@see https://example.com/pullquote
-->
```

The same in YAML, in `#` lines:

```yaml
# The date under a poem.
#
# @class poem-date : align
# @attr style = right
```

Text above the first tag describes the class, and so does text after a dash, as
on an attribute: `@class note (div) - A note.` Above an `@element` or a `@type`,
it is the author's own note. A tag starts its line and has its parts there; its
text can run on over the lines under it, until the next tag.

A comment is an annotation when it has `@class`, `@element`, `@attr` or `@type`.
It has at most one `@class` or `@element`, and counts for the whole project,
wherever it sits.

### What is a comment

- **In Markdown,** what Pandoc reads as one. A comment shown in a code sample
  declares nothing, nor does one among other HTML in a `{=html}` block.
- **In YAML,** `#` lines with nothing before the `#`, joined until a line that
  is not one. A `#` inside a block of text is that text's.

A commented-out annotation declares nothing: in `# # @class note`, the line
starts with `#`, where a tag would start with `@`.

## Tags

| Tag                                              | What it declares                                                      |
| ------------------------------------------------ | --------------------------------------------------------------------- |
| `@class name : parent (flag, ...) - text`        | A class                                                               |
| `@element name, ...`                             | The elements the comment's attributes belong to, whatever their class |
| `@attr name (flag, ...) : type = default - text` | An attribute of the comment's class or element                        |
| `@type name : type - text`                       | A type, named for attributes to share                                 |
| `@deprecated text`                               | The class is deprecated; the text says what to use                    |
| `@see url`                                       | Where the class is documented                                         |

`...` stands for more of the same, separated by commas. Everything after a name
is optional, except a `@type`'s type. The marks `:`, `=` and `-` have a space on
each side, so a name can hold them: `xml:lang`, `font-family`.

A class is named without its dot: `note` for `{.note}`. A type's name has no dot
in it, and isn't one of the types there are already.

### An element's attributes

Some attributes belong to an element whatever its class:

```markdown
<!--
@element image
@attr width - Such as `50%` or `8cm`.
@attr height
-->
```

The elements are those a class can go on, under Flags. Several comments can add
to one element.

### Flags

| On a class                                                 | Meaning                                             |
| ---------------------------------------------------------- | --------------------------------------------------- |
| `div`, `span`, `heading`, `code`, `link`, `image`, `table` | An element it goes on; with none, any               |
| `empty`                                                    | It takes no content                                 |
| `restricted`                                               | A use takes only the attributes its classes declare |

| On an attribute | Meaning                                                  |
| --------------- | -------------------------------------------------------- |
| `required`      | A use gives it                                           |
| `fixed`         | A use can't give it: it always has the default           |
| `deprecated`    | A use should drop it; the text says what to give instead |

### Types

| Type              | What it takes                             |
| ----------------- | ----------------------------------------- |
| `"left"`          | That value                                |
| `integer`         | A whole number                            |
| `number`          | A number, with or without a decimal point |
| `boolean`         | `true` or `false`                         |
| `text`            | Anything; the type where none is given    |
| `name`            | What the `@type` of that name takes       |
| `class.attribute` | What that class's attribute takes         |

A number can have a range, its ends included: `integer(2..4)`, `number(0..1)`.
Either end can be left open: `integer(1..)`.

`|` joins types. One that includes `text` takes anything, so its other values
are suggestions: `"red" | "blue" | text`.

Values can go one to a line, each with its own text:

```markdown
<!--
@class align (div)
@attr style = left - The alignment.
| "left" - Flush left.
| "center"
| "right" - Flush right.
-->
```

A default is a word, or text in quotes: `= "two words"`. In quotes, `\"` is a
quote and `\\` a backslash.

## Inheritance

`@class poem-date : align` takes from `align` whatever it does not write itself:
its elements, its attributes, and each attribute's type, default, flags and
text. An attribute written again changes only the parts it writes, as
`@attr style = right` changes the default. Flags add to those inherited, except
that the elements a class writes replace its parent's. So a class built on a
`restricted` one is restricted too, to its own attributes and its parent's.
`@deprecated` isn't inherited.

A default lifts an inherited `required`: the class now has a value where a use
gives none.

## Layers

Declarations come in layers, each over the next:

1. the project's own;
2. its libraries', a layer for each, in the order the project lists them;
3. Pandoc's, which a reader of annotations has built in.

Where two declare one attribute, of a class or an element, the upper one's parts
win and the lower one's fill the rest, as in inheritance.

Where two declare one class, what the upper one writes decides:

- **A description, elements or a parent** say what the class is. It is the upper
  layer's own, and takes only attributes from the lower one.
- **With none of them,** the upper one adds to the lower class. Its parts win,
  the lower one's fill the rest, and the `@see` links of both are kept.

`@class example - A worked example.` goes on any element, though Pandoc's
`example` goes on a slide's heading. `@class columns` with an `@attr gap` is
Pandoc's `columns` with one more attribute.

### What a name means

A parent, a type's name and the class in `class.attribute` mean what their own
layer declares, or else what the nearest layer further down does. So a project's
own `note` changes nothing for a library's classes that inherit from the
library's `note`. What a project adds to that `note` does reach them.

A parent or a class not found there is looked for in the layers above, the
nearest first.

## Checking a use

An element can have several classes, and an attribute may belong to any of them.
In `::: {.align .mark style=center}`, `style` is `align`'s. Where a class and
the element both declare an attribute, the class's counts.

An attribute is unknown only where the element has a class, every class it has
is declared, and neither they nor the element declare it. Pandoc writes an
attribute it doesn't know into HTML, so with no class to go by, any may be
meant.

Where one of the classes is `restricted`, what the element declares doesn't
count, and what the other classes declare still does. Pandoc gives every div a
`lang`, but with `@class align (div, restricted)`, the `lang` in
`::: {.align .mark lang=fr}` is unknown unless `mark` declares it.

## Mistakes

A mistake in an annotation is a warning at its place, and the rest is still
read:

- an unknown tag in an annotation. A comment with a tag one letter off, such as
  `@atr`, counts as one; a comment with only `@todo` doesn't;
- an unknown flag or element, or a type or parent not declared;
- a class that inherits from itself, or a type made of itself;
- a class, an attribute or a type declared twice in one layer;
- a default its type doesn't take, or `fixed` with no default.

A later version of this spec only adds, so an older reader still reads a newer
file, with a warning at each tag or flag it doesn't know.

## The project's file

A tool finds a project's annotations through `.pandoc-ls.yaml` at its root:

```yaml
files: publish.txt
library:
  - vendor/symbols.md
annotations:
  - shortcuts.yaml
diagnostics:
  unknown-class: information
```

| Key           | What it holds                                                                         |
| ------------- | ------------------------------------------------------------------------------------- |
| `files`       | The chapters in order: a list of them, or the name of a file that lists one to a line |
| `library`     | Annotations that come with a package the project uses                                 |
| `annotations` | The project's own files with annotations, besides its chapters                        |
| `diagnostics` | A severity for each check: `error`, `warning`, `information`, `hint` or `off`         |

Every key is optional. Files of annotations can be Markdown or YAML: one ending
in `.yaml` or `.yml` is read as YAML, any other as Markdown.

A path is relative to the file it is written in. In a file that lists chapters,
blank lines and lines starting with `#` are skipped.
