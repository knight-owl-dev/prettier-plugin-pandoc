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

| Export                                   | What it is                                                                             |
| ---------------------------------------- | -------------------------------------------------------------------------------------- |
| `readMarkdown(text, {tabStop, sources})` | The document as Pandoc's Markdown reader reads it                                      |
| `readLaTeX(text, options)`               | The document as Pandoc's LaTeX reader reads it                                         |
| `withoutSpans(value)`                    | A read without its spans: Pandoc's JSON                                                |
| `toSources(files)`                       | Files joined as Pandoc's CLI joins them: `text`, `sources` to read it by, and `locate` |
| `continuesParagraph(next, options)`      | Whether Pandoc reads a paragraph on into the line `next`                               |
| `DEFAULT_TAB_STOP`                       | Pandoc's default `--tab-stop`, 4                                                       |
| `PandocParseError`                       | The error a read throws where Pandoc's fails: `start`, `end`, and any `detail`         |

## What a read holds

Pandoc's JSON, with a `start` and `end` on each node: offsets into the text in
UTF-16 code units, as JavaScript indexes a string.

A Markdown read also carries properties outside its JSON:

| Property         | What it holds                                                                       |
| ---------------- | ----------------------------------------------------------------------------------- |
| `definitions`    | Each reference definition, with the span of each of its parts                       |
| `log`            | The messages Pandoc logs reading it, in order, each with Pandoc's fields and a span |
| `unresolved`     | Each reference and note looked up and not found: kind, form, label and span         |
| `metadataBlocks` | Each YAML metadata block and title block read for metadata, with its span           |
| `notes`          | Each note definition: its label, `key`, and span                                    |

## Pandoc's JSON

`withoutSpans` leaves what Pandoc writes for the same text, with one difference:
metadata keys that are whole numbers (`1: x`) come first, in ascending order, as
JavaScript objects list them. Pandoc keeps the order written.

## The Pandoc it follows

The reader has Pandoc's default Markdown extensions, and reads raw TeX with a
port of Pandoc's LaTeX reader. Both follow the release
[`upstream.json`](upstream.json) names, which
`@knight-owl-llc/pandoc-parser/upstream` exports as `PANDOC_RELEASE`.

## License

GPL-2.0-or-later, as Pandoc's: [LICENSE](LICENSE). [NOTICE.md](NOTICE.md) gives
the port's provenance and the notices of the libraries ported with it.
