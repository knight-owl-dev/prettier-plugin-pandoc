# @knight-owl-llc/pandoc-parser

Pandoc's Markdown reader, ported to JavaScript: a document's AST as Pandoc reads
it, each node with the span of source it was read from.

```js
import { readMarkdown, withoutSpans } from "@knight-owl-llc/pandoc-parser";

const doc = readMarkdown(text, { tabStop: 4 });
doc.blocks[0].start; // where the first block starts in `text`
JSON.stringify(withoutSpans(doc)); // what `pandoc -f markdown -t json` writes
```

## Exports

Build on these: they are the public API, and we keep them steady when Pandoc
changes. The parsers behind them follow Pandoc's Haskell and change with it, in
any release, so they stay internal. If you need something these don't give, open
an issue.

| Export                                            | What it is                                                                             |
| ------------------------------------------------- | -------------------------------------------------------------------------------------- |
| `readMarkdown(text, {tabStop, sources})`          | The document as Pandoc's Markdown reader reads it                                      |
| `readLaTeX(text, options)`                        | The document as Pandoc's LaTeX reader reads it                                         |
| `withoutSpans(value)`                             | A read without its spans: Pandoc's JSON                                                |
| `withPositions(doc, files, {tabStop, attribute})` | Pandoc's JSON, each element's source range in its attributes                           |
| `toSources(files)`                                | Files joined as Pandoc's CLI joins them: `text`, `sources` to read it by, and `locate` |
| `continuesParagraph(next, options)`               | Whether Pandoc reads a paragraph on into the line `next`                               |
| `attributesEnd(source, options)`                  | Where the attributes in braces `source` starts with end, or null                       |
| `fencedCodeEnd(source, options)`                  | Where the fenced code `source` starts with ends, or null                               |
| `editorPositions(text)`                           | A function from an offset to its `line` and `column`, from 1, in UTF-16 code units     |
| `DEFAULT_TAB_STOP`                                | Pandoc's default `--tab-stop`, 4                                                       |
| `PandocError`                                     | The error a read throws where Pandoc's fails: `start`, `end`, and any `detail`         |
| `PandocParseError`                                | Its kind for what Pandoc can't parse                                                   |
| `PandocMacroLoop`                                 | Its kind for a TeX macro that expands without end                                      |

## What a read holds

Pandoc's JSON, with a `start` and `end` on each node: offsets into the text in
UTF-16 code units, as JavaScript indexes a string.

A Markdown read also carries properties outside its JSON:

| Property         | What it holds                                                                       |
| ---------------- | ----------------------------------------------------------------------------------- |
| `definitions`    | Each reference definition: the `key` links find it by, its `raw` label, its spans   |
| `log`            | The messages Pandoc logs reading it, in order, each with Pandoc's fields and a span |
| `unresolved`     | Each reference and note looked up and not found: kind, form, label and span         |
| `metadataBlocks` | Each YAML metadata block and title block read for metadata, with its span           |
| `notes`          | Each note definition: its label, `key`, and span                                    |

## Pandoc's JSON

`withoutSpans` leaves what Pandoc writes for the same text, with one difference:
metadata keys that are whole numbers (`1: x`) come first, in ascending order, as
JavaScript objects list them. Pandoc keeps the order written.

## Source positions

`withPositions` leaves the same, with each element's place in the source among
its attributes, where a Pandoc filter can read it:

```js
const files = [{ path: "ch1.md", text: "See `x`.\n" }];
const { text, sources } = toSources(files);
const tree = withPositions(readMarkdown(text, { sources }), files);
// the code's attributes: [["data-pos", "ch1.md@1:5-1:8"]]
```

Each `Div`, `Span`, `Header`, `CodeBlock`, `Code`, `Link`, `Image`, `Table` and
`Figure` outside metadata has one. `attribute` names it, `data-pos` by default,
and one so named in the source is replaced.

The range has the form of Pandoc's `sourcepos` extension, which its CommonMark
readers have: `file@line:col-line:col`, the end exclusive. A column is a code
point, and a tab as many as `tabStop` expands it to. An element that runs into
another file has a range in each: `ch1.md@9:1-12:1;ch2.md@1:1-3:4`.

It differs from `sourcepos` in what it covers:

- A block ends where its text does, not at the start of the next line.
- An element in a quote or list has one range, not one for each line.
- Inline code's range holds its attributes.
- Nothing is wrapped in a `Div` or `Span` to carry a range.

## The Pandoc it follows

The reader has Pandoc's default Markdown extensions, and reads raw TeX with a
port of Pandoc's LaTeX reader. Both follow the release
[`upstream.json`](upstream.json) names, which
`@knight-owl-llc/pandoc-parser/upstream` exports as `PANDOC_RELEASE`.

## License

GPL-2.0-or-later, as Pandoc's: [LICENSE](LICENSE). [NOTICE.md](NOTICE.md) gives
the port's provenance and the notices of the libraries ported with it.
