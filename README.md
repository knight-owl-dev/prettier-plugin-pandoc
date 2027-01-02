# prettier-plugin-pandoc

[![npm](https://img.shields.io/badge/install-npm-red)](https://www.npmjs.com/org/knight-owl-llc)

Format [Pandoc](https://pandoc.org/) Markdown with
[prettier](https://prettier.io/), and lint it, in an editor too. All of it runs
on a port of Pandoc's own Markdown reader. A formatted document reads to Pandoc
as its source did.

Before 1.0: a block the plugin does not format yet prints as written.

## Packages

| Package                                                                     | What it is                                                      |
| --------------------------------------------------------------------------- | --------------------------------------------------------------- |
| [`@knight-owl-llc/prettier-plugin-pandoc`](packages/prettier-plugin-pandoc) | The prettier plugin                                             |
| [`@knight-owl-llc/pandoc-parser`](packages/pandoc-parser)                   | Pandoc's Markdown reader in JavaScript, with source spans       |
| [`@knight-owl-llc/pandoc-lint`](packages/pandoc-lint)                       | Pandoc's warnings and misreads, at file, line and column        |
| [`@knight-owl-llc/pandoc-annotations`](packages/pandoc-annotations)         | What a project's classes and attributes are, read from comments |
| [`@knight-owl-llc/pandoc-language-server`](packages/pandoc-language-server) | The linter's findings in an editor, as the author types         |

[Pandoc Language Tools](editors/vscode) is the VS Code extension: Pandoc's
markup in color, and the language server.

```mermaid
flowchart TD
  vscode["editors/vscode"] --> server["pandoc-language-server"]
  server --> lint["pandoc-lint"]
  server --> annotations["pandoc-annotations"]
  server --> parser
  plugin["prettier-plugin-pandoc"] --> parser
  lint --> parser
  annotations --> parser["pandoc-parser"]
```

An arrow is a dependency. Where to look:

| What is off                                                    | Where                                              |
| -------------------------------------------------------------- | -------------------------------------------------- |
| A document is read otherwise than Pandoc reads it              | `packages/pandoc-parser`                           |
| A formatted file is laid out wrong                             | `packages/prettier-plugin-pandoc`                  |
| A finding is wrong or missing, in the editor and a build alike | `packages/pandoc-lint`                             |
| A finding is wrong or missing in the editor alone              | [docs/language-server.md](docs/language-server.md) |
| An annotation in a comment is misread                          | `packages/pandoc-annotations`                      |
| Markup has the wrong color                                     | `editors/vscode/src/grammar/`                      |

## Development

`make help` lists the commands. Tests run in an image with Node and a pinned
Pandoc, whose read is the oracle: each formatted corpus file must read as its
source does. The plugin's `test/expected/` holds the output aimed at.
[docs/playbook.md](docs/playbook.md) has the recipes for fuzzing, probing,
snapshots and benchmarks.

## Releasing

The packages and the extension share one version. `make release RELEASE=patch`
(or `minor`, `major`, `X.Y.Z`), or the Release workflow, stamps it into each
package and opens a `release/vX.Y.Z` pull request; `AUTOMERGE=1` queues its
merge.

Before a release, set VS Code's current version in `tools/vscode/Dockerfile`,
run `make vscode-grammars`, then `make test` and `make extension-check`: nothing
else says that VS Code's grammars have changed under the extension.

npm can't take a new package from the workflow until its name is claimed, and
`make release` stops until it is. `make npm-claim PACKAGE=<folder in packages/>`
logs in to npm, publishes a placeholder and makes `publish.yml` the package's
trusted publisher. Claim it when the release is due: npm drops a trusted
publisher that publishes nothing in 2 days. Where the npm job fails for that,
claim the package again and rerun the job.

Merging it tags `vX.Y.Z`, and the tag publishes:

- on a GitHub Release, attested and with checksums, the VS Code extension and
  the `pandoc-lint` binaries for Linux x64 and arm64, each packed with
  `LICENSE`, `NOTICE.md` and its source;
- the packages on npm, with provenance;
- the extension in the VS Code Marketplace and Open VSX, by `marketplaces.yml`.

`publish.yml` refuses a tag the packages' version does not match.
`gh attestation verify <file> --repo knight-owl-dev/prettier-plugin-pandoc`
checks that the workflow built a file from its tag.

## License

GPL-2.0-or-later, as Pandoc's: [LICENSE](LICENSE). [NOTICE.md](NOTICE.md) gives
the port's provenance and the notices of the libraries ported with it.
