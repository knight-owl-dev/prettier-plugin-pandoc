# prettier-plugin-pandoc

[![npm](https://img.shields.io/badge/install-npm-red)](https://www.npmjs.com/org/knight-owl-llc)

Format [Pandoc](https://pandoc.org/) Markdown with
[prettier](https://prettier.io/), and lint it. Both run on a port of Pandoc's
own Markdown reader. A formatted document reads to Pandoc as its source did.

Before 1.0: a block the plugin does not format yet prints as written.

## Packages

| Package                                                                     | What it is                                                      |
| --------------------------------------------------------------------------- | --------------------------------------------------------------- |
| [`@knight-owl-llc/prettier-plugin-pandoc`](packages/prettier-plugin-pandoc) | The prettier plugin                                             |
| [`@knight-owl-llc/pandoc-parser`](packages/pandoc-parser)                   | Pandoc's Markdown reader in JavaScript, with source spans       |
| [`@knight-owl-llc/pandoc-lint`](packages/pandoc-lint)                       | Pandoc's warnings and misreads, at file, line and column        |
| [`@knight-owl-llc/pandoc-annotations`](packages/pandoc-annotations)         | What a project's classes and attributes are, read from comments |

## Development

`make help` lists the commands. Tests run in an image with Node and a pinned
Pandoc, whose read is the oracle: each formatted corpus file must read as its
source does. The plugin's `test/expected/` holds the output aimed at.
[docs/playbook.md](docs/playbook.md) has the recipes for fuzzing, probing,
snapshots and benchmarks.

## Releasing

The four packages share one version. `make release RELEASE=patch` (or `minor`,
`major`, `X.Y.Z`), or the Release workflow, stamps it into each package and
opens a `release/vX.Y.Z` pull request; `AUTOMERGE=1` queues its merge.

npm can't take a new package from the workflow until its name is claimed, and
`make release` stops until it is. `make npm-claim PACKAGE=<folder in packages/>`
logs in to npm, publishes a placeholder and makes `publish.yml` the package's
trusted publisher. Claim it when the release is due: npm drops a trusted
publisher that publishes nothing in 2 days. Where the npm job fails for that,
claim the package again and rerun the job.

Merging it tags `vX.Y.Z`, and the tag publishes:

- the `pandoc-lint` binaries for Linux x64 and arm64, each packed with
  `LICENSE`, `NOTICE.md` and its source, attested, on a GitHub Release with
  checksums;
- the packages on npm, with provenance.

`publish.yml` refuses a tag the packages' version does not match.
`gh attestation verify <tarball> --repo knight-owl-dev/prettier-plugin-pandoc`
checks that the workflow built a binary from its tag.

## License

GPL-2.0-or-later, as Pandoc's: [LICENSE](LICENSE). [NOTICE.md](NOTICE.md) gives
the port's provenance and the notices of the libraries ported with it.
