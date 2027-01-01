# Bumping Pandoc

`pandoc-parser` follows one Pandoc release: the one the oracle runs.
[`upstream.json`](../packages/pandoc-parser/upstream.json) records it:

| Field       | Holds                                                                 |
| ----------- | --------------------------------------------------------------------- |
| `pandoc`    | The release the port was last reviewed on, its Hackage sdist's sha256 |
| `modules`   | Each ported Pandoc module, with the release it was ported from        |
| `data`      | Each Pandoc data file taken, with its release                         |
| `libraries` | Each library the port follows: its version, sdist sha256 and modules  |

A module or data file keeps its release through a review that ports nothing into
it: `pandoc` alone names the release the whole port was reviewed on.

`upstream.test.js` checks the record against the oracle's binary, its release
and the library versions it links, and against the modules the ports' `@see`
tags name. The tools that read sources from Hackage refuse any whose sha256
differs from the record's, since those are the bytes the review read.

## A bump arrives

A Pandoc release arrives as a Renovate PR moving `PANDOC_AMD64` and
`PANDOC_ARM64` in [`tools/Dockerfile`](../tools/Dockerfile). Its Test job fails
in `upstream.test.js`, which names the release and each library that moved, and
wherever the port now reads a document differently from Pandoc.

The review lands on that branch, and its log is attached to a comment on the PR,
since Renovate owns the body. Main's oracle stays on the old release until the
PR merges, so a port of new behavior would fail there; only a speed-up can land
on main first.

## 1. Measure

```sh
gh pr checkout <number>
make test-image
make pandoc-drift
make test > .scratch/pandoc-<release>/test.log
make pandoc-cases SHOW=1000 > .scratch/pandoc-<release>/cases.log
```

The test image is one tag for every branch: build it again after switching
branches, or the oracle is whichever Pandoc built last. `make test`'s failures
are the regression, each a document the port now reads differently;
`pandoc-cases` adds those among the new release's own tests (playbook § Read
Pandoc's own cases).

`pandoc-drift` writes `.scratch/pandoc-<release>/`:

- `review.yaml`: the review log. An entry for each definition that changed
  beyond comments, by module, with where the port's `@see` names it; one for
  each module's changed imports, each data file, the manual and each library.
  Run again, `pandoc-drift` adds what is missing and leaves what the reviewer
  wrote. Where the branch already records a library's new version in
  `upstream.json`, run it with `FROM=origin/main`, or that library gets no
  entry.
- `definitions/`: by module, each of those definitions whole, its changes
  marked.
- `README.md`: each ported module, data file and library that changed, and the
  manual, each with its diff; Pandoc's dependencies added and dropped.
- `changelog.md`: Pandoc's changelog since the reviewed release.

The sources it diffed, both releases' and each changed library's, stay unpacked
in `.scratch/hackage/`. The README ends in a `git log` over the ported modules'
paths, which a clone of Pandoc turns into the commit behind each hunk:

```sh
git clone --filter=blob:none https://github.com/jgm/pandoc .scratch/pandoc
git -C .scratch/pandoc show <commit>
```

## 2. Review

Read `changelog.md` first: it names in Pandoc's words what changed for users.
Then each entry of `review.yaml` gets one verdict, by reading the whole
definition in `definitions/` beside its port:

| Verdict   | The change                                                  | Then                                                 |
| --------- | ----------------------------------------------------------- | ---------------------------------------------------- |
| behavior  | changes what a document reads as, logs or fails with        | port it                                              |
| unreached | changes a function or branch the port has no counterpart of | nothing                                              |
| speed     | changes cost alone                                          | port it when the port's structure maps it; benchmark |
| refactor  | moves or renames, behavior kept                             | follow the rename where the port names it (`@see`)   |

The note says what bears the verdict out. "Speed" or "unreached" on a definition
that reads input takes a probe of that input (`make probe`): a check moved ahead
of a read changes what is logged, and an entry with no port may be a function
the port folded into another.

The entries that are no definition's:

- **A module's imports** change what its definitions do where a name comes from
  another module: at 3.13, the Markdown reader's `isURI`.
- **A library that moved**: what its definitions' entries leave out of its diff,
  its data and the modules `upstream.json` doesn't list.
- **A dependency Pandoc adds** in place of one the port follows (yamlet for
  yaml) is ported from its source.
- **A generated table** is generated again once its source is restamped:
  `make tables` (playbook § Generate the tables again).
- **The manual**, `MANUAL.txt`, is where `pandoc-annotations` takes most of
  Pandoc's own classes and attributes from. Where its diff adds, changes or
  drops one, the verdict is `behavior`: edit its `src/pandoc/annotations.md` to
  match, then `make annotations` (playbook § Write Pandoc's annotations again).
  Otherwise it is `unreached`.
- **GHC** moving means checking `data-char.js` against its Unicode version.

Three entries, judged; the last is a divergence kept on purpose:

```yaml
Text.Pandoc.Readers.Markdown:
  bracketedSpan:
    change: changed
    port: [markdown/links.js:798]
    verdict: behavior
    note: keeps inner spaces
  str:
    change: changed
    port: [markdown/inlines.js:612]
    verdict: speed
    note: "probed: letters, digits"
Text.Pandoc.MetaFields:
  MetaFields:
    change: added
    port: []
    verdict: diverges
    note: metadata in the order written
    decision:
      "Whole-number keys come first, as a JavaScript object holds them; the
      values are the same (Owl, #230)."
```

Where there was a choice to make, the entry gains a `decision`: what was
settled, why and by whom, with its issue. A divergence kept on purpose is
`diverges`, and takes one. Cite the issue, not the port's commit: a rebase-merge
changes its hash.

## 3. Port

For each behavior entry:

1. Probe the input that shows it (`make probe`), at more than one tab stop where
   indentation is involved.
2. Port the hunk where its `@see` points, and cite the source of what it adds,
   as `CLAUDE.md` § Documentation says.
3. Add the input as a case to the module's test, compared against Pandoc.
4. Prove the case catches the change: restore the source alone
   (`git show HEAD:<file> > <file>`), see the case fail, then put the port back
   and see it pass.
5. Commit it alone, its subject the change: "Keep a bracketed span's inner
   spaces, as Pandoc 3.13 does".

`queries.js` is the port's adapter, ours and cited `none`: where a port it asks
has changed, check its answers, and fix the adapter, not the port, to suit its
callers.

After each area, run `make test` and that area's fuzzers. A test helper changed
on the way has callers in `tools/` as well, so `git grep` for them across the
repo.

Work split between people or agents still lands on the one branch, each part
brought in by cherry-pick, with conflicts to expect in `upstream.json` and in
test files both sides touched. Parallel work belongs in worktrees outside the
repo, because the linters take a worktree inside it for the repo's own files and
`lint-fix` rewrites them. Since `git stash` is shared between worktrees, work
set aside goes in a commit.

## 4. Restamp

`make pandoc-restamp` writes the new release and its sha256 into
`upstream.json`. It refuses while an entry has no verdict, or a divergence no
decision. It also packs the review's folder as
`.scratch/pandoc-<release>-review.tgz`: attach that to the PR on the web page,
since `gh` attaches images and videos alone. A past bump's PR holds its own. A
verdict corrected later takes another run. The rest of `upstream.json` is by
hand:

- `modules`, `data`: the new release where a behavior entry was ported into it;
  the rest stay. A module is added or dropped as the `@see` names change.
- `libraries`: each at the version `upstream.test.js` names, with the sha256 the
  drift README gives; one added or dropped with its port.

`make citations` then reads the new sources: a name it no longer finds was moved
or renamed upstream.

`NOTICE.md` gains or loses a library with the port, and takes a license that
changed (the library's diff shows its `LICENSE`); each package's copy follows.

## 5. Check

```sh
make test
make lint
make pandoc-cases
make fuzz-print SEED=1
make fuzz-parser KIND=markdown SEED=1
make fuzz-parser KIND=containers SEED=1
make fuzz-parser KIND=raw-tex SEED=1
make fuzz-parser KIND=yaml SEED=1
make fuzz-parser KIND=yaml-keys SEED=1
make fuzz-parser KIND=yaml-chars SEED=1
make fuzz-parser KIND=latex EXT=+raw_tex-latex_macros SEED=1
make fuzz-parser KIND=latex-tables EXT=+raw_tex-latex_macros SEED=1
```

Run several seeds of each fuzzer, as the [playbook](playbook.md) says (§ Fuzz
before a printer or parser PR). The PR merges once green, by rebase when its
commits are the ports, one per change, and a port whose reads changed is then
released (README § Releasing).
