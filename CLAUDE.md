# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with
code in this repository.

## What this is

A prettier plugin for Pandoc markdown, the port of Pandoc's reader it is built
on, a linter and a language server over it, and a VS Code extension. See
[README.md](README.md). The plan of record is
[keystone#773](https://github.com/knight-owl-dev/keystone/issues/773).

## Commands

Always use `make` targets; run `make help` for the list. Node, npm and Pandoc
come from the compose services (`docker-compose.yaml`), the linters from the
pinned `ci-tools` image — never the host.

## Playbook

Recipes live in [docs/playbook.md](docs/playbook.md); reach for one when:

- **A change to the printer, the parser or `pandoc-lint` is ready for a PR** → §
  Fuzz.
- **A fuzz run fails, or a format changes on a second run** → § When fuzz-print
  or fuzz-parser fails, § When fuzz-lint fails.
- **Pandoc and `pandoc-parser` may read a document differently** → § Probe a
  document.
- **A change moves the plugin's output** → § Snapshots.
- **A change may cost speed, or a benchmark shows it does** → § Benchmark.
- **A manuscript may draw Pandoc's warnings** → § Lint a manuscript.
- **A reader change may break a case Pandoc tests** → § Read Pandoc's own cases.
- **A table taken from upstream data must follow its source** → § Generate the
  tables again.
- **Pandoc's own annotations change** → § Write Pandoc's annotations again.
- **The VS Code extension changes, or VS Code's grammars have** → § Try the VS
  Code extension.
- **The language server misbehaves, or gains a part** →
  [docs/language-server.md](docs/language-server.md).
- **An `@see` is added or changed, or a Pandoc bump lands** → § Check the
  citations.
- **A change is meant to touch comments alone** → § Check a change to comments.
- **A Renovate PR bumps Pandoc** →
  [docs/bumping-pandoc.md](docs/bumping-pandoc.md).
- **A release is due, or a package is added** → README § Releasing.
- **A change to `pandoc-lint` may behave differently in its Bun binary** → § Bun
  build.
- **A script is worth running again** → § Add a tool.

## Documentation

Required of all JS: `packages/`, `editors/`, `test/` and `tools/`, internal code
included. A change that leaves a function short of it is not finished.
`make lint` finds what is missing and a wrong type, not a wrong description.

- **Every function, method and class has a JSDoc block:** what it does or gives,
  then each `@param` and `@returns`. One-line helpers and parsers built from
  combinators count; a function inside another is covered by its block, and one
  in a table by the table's.
- **Every type is annotated, for safety:** each `@param` and `@returns`, a
  parser's or a table's `@type`, and a `@typedef` for a shape. Name the shape: a
  bare `object` or `any` tells the caller nothing. TypeScript checks the types
  in every file; no `@ts-nocheck`.
- **Every function in `pandoc-parser` names the Haskell it ports:** `@see`, the
  module and the name, checked in its source. A piece split out of a Haskell
  function names that function; one with a `'`, an operator or a word JavaScript
  reserves goes in brackets, or TypeScript misreads it:
  `@see [Text.Parsec.Prim.try]`. The port's own code says `@see none: <why>`. At
  a Pandoc bump, a function no `@see` names counts as not ported, and its fix is
  passed over: [docs/bumping-pandoc.md](docs/bumping-pandoc.md).
- **A difference from Pandoc left on purpose is in the function's comment,**
  with the reason and the issue, and in #230 § Known limits.
- **Every module opens with a comment:** what it holds and, for a port, the
  modules it ports.
- **A comment changes with its code.** It says what the code cannot; one that is
  wrong is a bug.

## Gotchas

- **Pandoc's parse is the oracle.** A change is correct when Pandoc reads the
  formatted file as it read the source: `oracle.test.js`. The output aimed at is
  the plugin's `test/expected/`; a snapshot not matched yet stays in
  `expected.test.js`'s `TODO` set so it runs.
- **`pandoc-parser` is a port.** Its modules and functions follow Pandoc's; it
  imports no prettier. It stays intact, its parsers internal: what a consumer
  needs is a function of our own around them, in its adapter, `queries.js`,
  exported as public API.
- **Probe Pandoc before encoding a rule**, at more than one tab stop when the
  rule involves indentation.
- **Structure from the AST, text from spans; what reads differently prints as
  written:** `print.js`, `check.js`.
- **A line breaks only where Pandoc reads the paragraph on:** `wrap.js`.
- **A container prints from the contents the parser read, its prefixes
  rebuilt:** `blocks.js`.
- **Keep issue numbers out of commit messages.** They belong in the PR; only a
  rebase-merged PR's commits each end with `Refs #N`.
