# @knight-owl-llc/pandoc-annotations

Reads annotations: comments that say which classes and attributes a Pandoc
Markdown project has, and what they take and mean. [SPEC.md](SPEC.md) has the
syntax.

```js
import {
  PANDOC,
  readAnnotations,
  resolveAnnotations,
} from "@knight-owl-llc/pandoc-annotations";

const own = readAnnotations(text, { source: "chapter.md" });
const library = readAnnotations(yaml, { format: "yaml", source: "lib.yaml" });
const { classes, warnings } = resolveAnnotations([[own], [library], [PANDOC]]);

classes.get("pullquote").attributes.get("style").default; // "plain"
```

## Exports

| Export                                             | What it is                                                                                                                                                                             |
| -------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `readAnnotations(text, {format, source, tabStop})` | What a text declares, as written: `classes`, `elements`, `types` and `warnings`. `format` is `markdown`, the default, or `yaml`                                                        |
| `resolveAnnotations(layers)`                       | A project's `classes` by name, with what they inherit, the attributes of its `elements`, and every warning in `warnings`. The upper layers come first, each library a layer of its own |
| `readComments(text, {format, tabStop})`            | The comments in a text, whatever they say: the `lines` of each, without its marks. A line has its `text` and, in `at`, its offset; a comment in metadata has one `at` for them all     |
| `accepts(type, value)`                             | Whether an attribute's type takes a value                                                                                                                                              |
| `PANDOC`                                           | The classes and attributes Pandoc gives a meaning to, to go in as the lowest layer                                                                                                     |

Every declaration and warning has a `source`, the name given to its text, and a
`start` and `end`: offsets into that text in UTF-16 code units, as JavaScript
indexes a string.

`readAnnotations` and `readComments` throw `pandoc-parser`'s `PandocParseError`
where Pandoc can't read the Markdown.

## License

GPL-2.0-or-later, as Pandoc's: [LICENSE](LICENSE), [NOTICE.md](NOTICE.md).
