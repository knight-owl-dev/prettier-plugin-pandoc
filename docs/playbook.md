# Maintainer playbook

Recipes for the tools under `tools/`. Each runs by a `make` target in the
compose `node` service (`docker-compose.yaml`) unless its recipe names another:
the test image's Node and Pandoc, no network, the repo mounted at `/work`.
`make help` lists every target with its variables.

Every run in that service stops after `TIMEOUT` seconds (default 480), a lint
run after `LINT_TIMEOUT` (default 120): a hung parse otherwise blocks forever,
and `timeout` inside the image cannot stop Node. A fuzz run of a larger `N`
needs a larger `TIMEOUT`. Right after many files under the repo are deleted, a
run can fail throughout while Docker Desktop's mount catches up, and passes when
run again. Output the tools keep lands in `.scratch/`.

## Fuzz

| Changed       | Run                                                  |
| ------------- | ---------------------------------------------------- |
| The printer   | `fuzz-print`                                         |
| The parser    | `fuzz-parser`, each `KIND` it may move; `fuzz-print` |
| `pandoc-lint` | `fuzz-lint`, then `fuzz-lint-compare`                |

Run several seeds: each draws other documents. A seed draws the same ones every
time, and a smaller `N` the first of them. The first `SHOW` failures print; all
go to the file the run names, in `.scratch/fuzz/`, one case per line. A fuzzer
that finds any exits 1.

### fuzz-print

```sh
make fuzz-print SEED=1                 # N=1500 documents per seed
```

Formats random Markdown at random tab stops, widths and `proseWrap`, and asks
the Pandoc CLI to read each output.

### fuzz-parser

```sh
make fuzz-parser KIND=containers SEED=2
```

Reads random documents with `pandoc-parser` and Pandoc. `KIND` is `markdown`,
`containers`, `raw-tex`, `yaml`, `yaml-keys` (explicit keys, `? k`) or
`yaml-chars` (characters YAML refuses), read as Markdown at random tab stops, or
`latex` and `latex-tables`, which take `EXT=+raw_tex-latex_macros`.

### shrink

```sh
make shrink CASE=.scratch/fuzz/print-3.jsonl LINE=2
```

Drops lines, then words, then characters while the case fails the same way. The
first line printed is the shrunk case: saved as a file of its own, it is a
`CASE` again. The rest shows the source and how it fails. A `hang`, and all of
`fuzz-lint`'s but a `throw`, don't shrink: cut them by hand, with `make probe`.

### When fuzz-print or fuzz-parser fails

1. **Shrink the case.**
2. **Shrink it on `main` too,** to see whether the change brought it:

   ```sh
   tools/baseline.sh add main
   tools/run.sh 480 env ROOT=/work/.scratch/wt/base \
     node tools/fuzz/shrink.mjs .scratch/fuzz/print-3.jsonl 2
   tools/baseline.sh remove
   ```

   `the case no longer fails` means that it did. For a kind that doesn't shrink,
   run the seed there with the same `ROOT`. A failure `main` has too, with the
   same stack for a `throw`, gets an issue of its own with the shrunk case,
   unless it is a known limit (#230 § Known limits); the PR goes on.

3. **Fix it,** by its kind:

   | Kind       | Meaning                                                                                         | What to do                                                                                                                           |
   | ---------- | ----------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------ |
   | `misread`  | Pandoc reads the formatted document differently: formatting changed the text                    | `make probe` the source. Where `pandoc-parser` misreads it, go on as for `differ`; else fix the printer, or have it print as written |
   | `unstable` | A second format changes the output: a file never settles                                        | Fix the printer, so that the first format gives what a second keeps                                                                  |
   | `differ`   | `pandoc-parser` reads the document differently from Pandoc                                      | Compare the function with the Haskell its `@see` names, and port what differs                                                        |
   | `span`     | A node's span lies outside its parent's: the lint points at the wrong place                     | Fix where the node's start or end is taken                                                                                           |
   | `contents` | A container's contents map a child's span wrongly, with the same effect                         | Fix the container's map; `make probe SPANS=1` shows it                                                                               |
   | `log`      | A Markdown read logs other than Pandoc does: a warning is missing or wrong                      | Port the message where the Haskell logs it                                                                                           |
   | `refused`  | The plugin refuses a document Pandoc reads, or its own output: the file stays unformatted       | `make probe` the text printed after the case: `pandoc-parser` throws where the Haskell doesn't                                       |
   | `throw`    | The plugin or the parser crashes: the file stays unformatted, or the lint reports nothing of it | Fix where the stack printed points                                                                                                   |
   | `hang`     | Pandoc takes longer than 30 seconds: nothing was compared                                       | Nothing here: the fault is Pandoc's                                                                                                  |

4. **Keep the shrunk document as a test:** for the printer, in the corpus file
   of its construct, then `make snapshots-write`; for the parser, in the `CASES`
   of its construct's test.
5. **Run the same seed again, then others.**

A difference left on purpose is written down where `CLAUDE.md` § Documentation
says.

A run killed at `TIMEOUT` had too large an `N`, or a document hangs the code
under test, and so would an editor: halve `N` with the same seed until the run
ends. The smallest `N` that hangs has that document last.

### fuzz-lint

```sh
make fuzz-lint SEED=2                  # N=30000 openers per kind
```

Holds the lint's reading of random div openers, where it guesses what was meant,
to `pandoc-parser`'s. Its `KIND`, all by default:

| Kind        | Openers                                         | What must hold                                                           |
| ----------- | ----------------------------------------------- | ------------------------------------------------------------------------ |
| `fragments` | random pieces                                   | a line given to write opens a div, with no finding                       |
| `slips`     | known attributes, one misspelt                  | a slip Pandoc misreads is reported; a line given reads as what was meant |
| `swallowed` | right under text, their braces over lines       | reported where a blank line would have the div open                      |
| `quotes`    | sound values, one maybe in a quote never closed | that one is reported, and no other                                       |
| `blocks`    | a quote never closed, over blocks               | reported where a block below closes it                                   |

### When fuzz-lint fails

None is known on `main`: one is the change's, or a seed's first find.

1. **Probe the document** (§ Probe a document). Pandoc's read is right. Where
   `pandoc-parser`'s is another, the fault is the parser's: go on as for
   `differ` above.
2. **Ask whether an author would write it.** Where nobody would, leave it out of
   `tools/fuzz/generators/openers.mjs`, with a comment that says why, and say so
   in the PR: no code for it.
3. **Fix it,** by its kind, in `packages/pandoc-lint/src/`:

   | Kind     | Meaning for the author                                      | What to do                                                                                                |
   | -------- | ----------------------------------------------------------- | --------------------------------------------------------------------------------------------------------- |
   | `line`   | The line given to write is wrong, and they will write it    | Fix the reading, in `openers.js` or, for a quote's pair, `rules.js`. Where it isn't certain, give no line |
   | `false`  | A sound opener is reported                                  | Narrow what reports it, in `misreads.js`                                                                  |
   | `missed` | A div or an attribute is lost, and nothing says so          | Report it, in `misreads.js`; where it can't be told from prose, stay silent and leave it out as in step 2 |
   | `throw`  | The lint crashes, and reports nothing of the whole document | Fix where the stack printed points                                                                        |

4. **Add the document to `packages/pandoc-lint/test/misreads.test.js`.**
5. **Run the same seed again, then others, then `fuzz-lint-compare`,** for what
   the fix moved.

### fuzz-lint-compare

```sh
make fuzz-lint-compare REF=main
```

Lints the same openers, and pieces of the corpus, with `REF`'s version and this
one, and prints each finding that differs. It shows what `fuzz-lint` passes: a
finding that says less, such as one with no line to write any more.

### When fuzz-lint-compare shows a difference

A `throw` is this version's crash, and the run exits 1: fix it as `fuzz-lint`'s.
Any other difference is no failure. After a change meant to move nothing, each
is a bug. After any other, probe one document of each sort:

| Kind      | Right where                                    | Wrong where, and a fix is due                           |
| --------- | ---------------------------------------------- | ------------------------------------------------------- |
| `new`     | Pandoc misreads what is reported               | the document is sound: a false finding                  |
| `gone`    | the finding was false                          | Pandoc still misreads it: the author is no longer told  |
| `changed` | it says more, or no longer says what is unsure | it says less for no reason, or its line reads otherwise |

Say in the PR what moved, with an example of each sort.

### Change what a fuzzer checks

What must hold is in `tools/fuzz/checks/`, a module for each fuzzer; `shrink`
asks the same ones. A change there gets a test in `test/fuzz.test.js`: a
stand-in with the fault, and the failure it must give.

## Probe a document

```sh
make probe FILE=.scratch/case.md SPANS=1
printf -- '- a\n  > q\n' | make probe
make probe FILE=.scratch/case.tex FORMAT=latex+raw_tex
sed -n 2p .scratch/fuzz/lint-slips-2.jsonl | jq -j .doc | make probe   # a fuzz case
```

Prints Pandoc's native read, once where tab stops 2, 4 and 8 agree, and whether
`pandoc-parser` reads the same at each, with where the two part. `SPANS=1` adds
each block with the source it spans, and each container's contents and indent.

## Snapshots

```sh
make snapshots-diff KEYS=always/divs.md   # no KEYS: every snapshot
make snapshots-write KEYS=always/divs.md
```

`test/expected/<proseWrap>/<file>` is the output aimed at for each corpus file.
`snapshots-diff` prints a unified diff per snapshot the current output misses;
`snapshots-write` makes the current output the snapshot.

### When a snapshot differs

Where the change meant it, run `snapshots-write`, drop each key it now matches
from `expected.test.js`'s `TODO` set, and let the PR show the diffs. Where it
didn't, the printer moved more than it should: fix the printer. A snapshot
written to pass a test hides the fault.

## Benchmark

`WHAT` is `parser`, `plugin`, `lint` or `all`.

### bench

```sh
make bench WHAT=parser RUNS=7
```

Times the combinator core, `readMarkdown` on the corpus and synthetic documents,
the plugin's format at each `proseWrap`, and `pandoc-lint` on documents and on
openers it reads closely. Results stay in `.scratch/bench/`.

### bench-compare

```sh
make bench-compare REF=main WHAT=parser
```

Runs the same cases on a worktree of `REF` and on this checkout, in `TURNS`
turns. Prints the median change and, under `between`, the range it lies in 19
times of 20. A range that holds 0 may be noise: with other work running, a case
of `main` beside itself can read 10% slower. More turns narrow it. Its times are
higher than `bench`'s, whose process is warmer.

### The budget

- A read costs the same per character at any size: `corpus x20` reads no slower
  per character than `corpus x10`.
- The plugin formats the corpus in under 200ms at every `proseWrap`, by `bench`.
- A case more than 5% slower than `main`, by `bench-compare`, its range all
  above 0, needs its reason in the PR.

### When a case is slower

The run exits 0 whatever it shows: the table is there to be read.

1. **Run it again.** Noise moves from case to case; a real change stays on the
   same ones. Where a case stays over 5% and its range still holds 0, run it
   with `TURNS=30`.
2. **See which cases slowed:**

   | Slower                                    | Where to look                                                                                       |
   | ----------------------------------------- | --------------------------------------------------------------------------------------------------- |
   | `core:`                                   | `core.js` and `char.js`: all that reads slows with them                                             |
   | `read: corpus x20`, more than twice `x10` | A step that goes over the rest of the document each time: over the budget, whatever the change buys |
   | One `read:` case                          | The parser of what it is made of                                                                    |
   | `format`, and no `read:`                  | The printer                                                                                         |
   | `lint:`, and no `read:`                   | The lint; its opener cases, how it reads a div's opener                                             |

3. **Find the commit,** where there are several:
   `make bench-compare REF=HEAD~1 WHAT=parser`.
4. **Profile it,** and open the `.cpuprofile` in VS Code or Chrome's DevTools:

   ```sh
   tools/run.sh 110 node --cpu-prof --cpu-prof-dir=.scratch/prof \
     tools/bench/run.mjs parser prof 1
   ```

5. **Fix it, or say in the PR what the time buys.**

## Review a Pandoc bump

```sh
make pandoc-drift
make pandoc-drift FROM=<ref>
make pandoc-restamp
```

`pandoc-drift` lists what moved upstream since the Pandoc the port was reviewed
on, and writes the log to judge it in; `pandoc-restamp` marks the port reviewed
once every change has a verdict. [Bumping Pandoc](bumping-pandoc.md) walks
through the review. `FROM` starts from the release `upstream.json` recorded at a
Git ref, to review a past bump again.

## Read Pandoc's own cases

```sh
make pandoc-cases
make pandoc-cases MATCH=9171 SHOW=20
```

Reads the inputs of Pandoc's `test/command/` and its readers' test files, from
the oracle's release, with `pandoc-parser` and Pandoc, a LaTeX input as raw TeX
and in Markdown too. The first `SHOW` differences print with where the two part.
`MATCH` keeps the cases whose file name contains it. Cases for an extension the
port does not read are counted as skipped; one ported comes off `UNPORTED` in
`tools/pandoc-cases.mjs`.

### When a case of Pandoc's differs

The run exits 1. Each is a `differ`, a case Pandoc's own authors thought worth a
test: fix it as § When fuzz-print or fuzz-parser fails says. On a Pandoc bump,
[the review](bumping-pandoc.md) says which are due.

## Generate the tables again

```sh
make tables
```

Writes the tables taken from upstream data (`*-table.js`, `abbreviations.js`,
`uri-schemes.js`, `skylighting/syntaxes.js`) from the sources `upstream.json`
names, fetched from Hackage into `.scratch/hackage/`. Run with nothing moved, it
rewrites each as it is.

## Write Pandoc's annotations again

```sh
make annotations
```

Writes `pandoc-annotations/src/pandoc/annotations.md`, Pandoc's own classes and
attributes, into `source.js` beside it, the module the package loads: a Bun
binary carries modules, not files read at run time. Format the Markdown first; a
test compares the two.

## Try the VS Code extension

### extension

```sh
make extension
code --install-extension dist/pandoc-language-tools.vsix
```

Packs `editors/vscode`, the language server bundled, as the marketplaces get it.
After a change, install it again and reload the window.
`Developer: Inspect Editor Tokens and Scopes` shows what a color comes from, and
the output channel `Pandoc Language Tools` what the server logs.

### extension-check

```sh
make extension-check
```

Packs the extension, then opens a small project with it in VS Code, in a
container. `tools/vscode/check.mjs` edits a chapter, restarts the server, stuck
or crashed, and waits for the findings to come and go. CI runs it.

It exits 1 after VS Code's own log, most of it about being offline. Look for
`AssertionError`, then at the end, where the server's log is:

- **The findings are `[]` or others than expected:** the server runs. Its tests
  find the fault sooner: `packages/pandoc-language-server/test/`.
- **An error in `activate`, or a server that stopped:** the bundle lacks
  something, or the manifest names a file that isn't packed: `bundle.sh` and
  `editors/vscode/package.json`.
- **Nothing of ours in the log:** VS Code didn't start. Build its image again:
  `docker compose build --no-cache vscode`.

### vscode-grammars

`make vscode-grammars` takes VS Code's own grammars again, which the tests color
text with, at the release `tools/vscode/Dockerfile` pins.

## Check the citations

```sh
make citations
make citations SHOW=none
```

Checks that each `@see` in `pandoc-parser` names a module `upstream.json`
records and something that module defines, in the sources recorded there,
fetched from Hackage into `.scratch/hackage/` by the `fetch` service, which has
the network. `SHOW=none` lists the functions marked as the port's own, each with
its reason. A stand-in for one of GHC's own libraries is one of these and says
what it stands in for, `Data.Char` aside: `upstream.json` lists it, so its
functions are cited, but Hackage has no source to check them in. A name that
exists can still be the wrong one: compare a changed citation with the Haskell.

### When a citation is wrong

The run exits 1, and names each with why. Find the function in the source under
`.scratch/hackage/`: it is misspelt, in another module, or renamed upstream, and
the `@see` follows it. Where upstream dropped it, the port may have to as well:
[Bumping Pandoc](bumping-pandoc.md).

## Check a change to comments

```sh
make comments-only
make comments-only REF=HEAD~3
```

Fails on a JavaScript file that differs from where the branch left `REF` in more
than its comments and layout. Runs in the `ci-tools` image.

### When a file has more than comments

Code changed in a PR that says it didn't. Undo it there, or move it to a commit
that names it.

## Lint a manuscript

```sh
make pandoc-lint FILES="ch1.md ch2.md"
make pandoc-lint FILES="ch1.md ch2.md" ARGS="--format=json --info"
make pandoc-lint FILES="ch1.md" ARGS="--shortcuts=shortcuts.yaml"
```

Joins the files into one document, in the order given, as Pandoc does, and
reports Pandoc's warnings and misreads at file, line and column, in keystone's
frame. `--info` adds Pandoc's INFO messages; `--strict` exits 1 on a warning;
`--shortcuts` lints a keystone shortcuts file's templates.

## Bun build

```sh
make bun-check
```

Compiles `pandoc-lint` with the pinned Bun into standalone binaries for linux
x64 and arm64 in `.scratch/bun/`, lints the corpus and a shortcuts fixture with
the one this machine runs, and fails unless its JSON is Node's byte for byte.
The other target is checked for its architecture alone. CI runs it on every PR.

### When Bun differs from Node

The two lint the same source, so a difference is the runtimes', and a release
would ship it.

```sh
diff .scratch/bun/node.json .scratch/bun/bun.json
```

Find the finding that differs, and write its code in a way both read alike.

## Add a tool

A tool is a script under `tools/`. It takes positional arguments with defaults
(`args()` in `tools/lib/run.mjs`), and loads the code under test through
`load()`, so `ROOT` can point it at a baseline worktree. It gets a `make`
target, a line in `make help`, a recipe here, and a trigger in `CLAUDE.md`. One
that can fail exits 1, and its recipe says what each failure means and what to
do.
