.DEFAULT_GOAL := help

# The lint toolchain, pinned by manifest-list digest. The v-tag rides along for
# readability; the digest is what resolves, so bump both together.
CI_TOOLS_IMAGE ?= ghcr.io/knight-owl-dev/ci-tools:v1.8.9@sha256:805b1d446a08b7b95ea1fa3898838dadcf601fe8ca80101d9453b1db158eda30

# Whether a human is watching, probed once.
IS_TTY := $(shell test -t 0 && echo 1)

# Pass `-t` to `docker run` when stdin is a terminal, so TTY-aware tools see a
# real terminal inside the container.
DOCKER_TTY ?= $(if $(IS_TTY),-t)

.PHONY: resolve test test-image lint lint-fix lint-actions lint-docker lint-js \
	lint-js-fix lint-md lint-md-fix lint-md-fmt lint-md-fmt-fix lint-sh lint-spell help \
	fuzz-print fuzz-parser fuzz-lint fuzz-lint-compare shrink probe snapshots-diff snapshots-write bench \
	bench-compare pandoc-drift pandoc-restamp pandoc-cases tables annotations citations comments-only pandoc-lint \
	bun-check release npm-check npm-claim extension extension-check vscode-grammars lint-docs lint-types

# Node, npm and Pandoc come from the compose services (docker-compose.yaml),
# never the host. They run as the invoking user, so node_modules on the mount
# stays the host's to delete.
COMPOSE = DOCKER_UID=$$(id -u) DOCKER_GID=$$(id -g) docker compose --progress quiet

# Each command in the `node` service, killed after TIMEOUT seconds: a hung
# parse otherwise blocks forever. About six times CI's `make test`.
TIMEOUT ?= 480
RUN = tools/run.sh $(TIMEOUT)

test-image:
	@$(COMPOSE) build node

# npm writes this file on every install, so it dates the tree it describes.
node_modules/.package-lock.json: package-lock.json | test-image
	@$(COMPOSE) run --rm -T npm ci --ignore-scripts

# Re-resolve the dependency tree into package-lock.json
resolve: test-image
	@$(COMPOSE) run --rm -T npm install --ignore-scripts

# Run every package's tests, the Pandoc oracle included, and the packaging rules
test: test-image node_modules/.package-lock.json
	@$(RUN) node --test

# The tools: docs/playbook.md says when to reach for each.
N ?= 1500
SEED ?= 1
SHOW ?= 4
KIND ?= markdown
EXT ?=
LINE ?= 1
FORMAT ?= markdown
WHAT ?= all
REF ?= main
RUNS ?= 5
TURNS ?= 12

fuzz-print: test-image node_modules/.package-lock.json
	@$(RUN) node tools/fuzz/print.mjs $(N) $(SEED) $(SHOW)

fuzz-parser: test-image node_modules/.package-lock.json
	@$(RUN) node tools/fuzz/parser.mjs $(KIND) $(N) $(SEED) $(SHOW) '$(EXT)'

# More cases than the others: a lint takes microseconds.
fuzz-lint: KIND = all
fuzz-lint: N = 30000
fuzz-lint: test-image node_modules/.package-lock.json
	@$(RUN) node tools/fuzz/lint.mjs $(KIND) $(N) $(SEED) $(SHOW)

fuzz-lint-compare: N = 30000
fuzz-lint-compare: test-image node_modules/.package-lock.json
	@tools/baseline.sh run $(REF) $(TIMEOUT) \
		node tools/fuzz/lint-compare.mjs $(N) $(SEED) $(SHOW)

shrink: test-image node_modules/.package-lock.json
	@test -n "$(CASE)" || { echo "CASE=<cases.jsonl> [LINE=n]" >&2; exit 2; }
	@$(RUN) node tools/fuzz/shrink.mjs '$(CASE)' $(LINE)

probe: test-image node_modules/.package-lock.json
	@$(RUN) node tools/probe.mjs '$(FILE)' '$(FORMAT)' '$(SPANS)'

snapshots-diff: test-image node_modules/.package-lock.json
	@$(RUN) node tools/snapshots.mjs diff $(KEYS)

snapshots-write: test-image node_modules/.package-lock.json
	@$(RUN) node tools/snapshots.mjs write $(KEYS)

bench: test-image node_modules/.package-lock.json
	@$(RUN) env COMMIT=$$(git rev-parse --short HEAD) \
		node tools/bench/run.mjs $(WHAT) HEAD $(RUNS)

bench-compare: test-image node_modules/.package-lock.json
	@tools/baseline.sh run $(REF) $(TIMEOUT) node tools/bench/compare.mjs $(WHAT) $(TURNS)

# In the `fetch` service: it reads Hackage. FROM's record is taken here: the
# service has no Git.
DRIFT_RECORD = .scratch/upstream-from.json
pandoc-drift: test-image node_modules/.package-lock.json
	@$(if $(FROM),mkdir -p .scratch && git show '$(FROM):packages/pandoc-parser/upstream.json' > $(DRIFT_RECORD))
	@$(COMPOSE) run --rm -T fetch node tools/drift.mjs '$(if $(FROM),$(DRIFT_RECORD))'

pandoc-restamp: test-image node_modules/.package-lock.json
	@$(RUN) node tools/restamp.mjs

# In the `fetch` service: Pandoc's cases come from its sdist.
pandoc-cases: test-image node_modules/.package-lock.json
	@$(COMPOSE) run --rm -T fetch node tools/pandoc-cases.mjs '$(MATCH)' '$(SHOW)'

# In the `fetch` service, then formatted as the linter wants them.
tables: test-image node_modules/.package-lock.json
	@$(COMPOSE) run --rm -T fetch node tools/tables.mjs
	@$(LINT_RUNNER) lint-js-fix

annotations: test-image node_modules/.package-lock.json
	@$(COMPOSE) run --rm -T node tools/annotations.mjs
	@$(LINT_RUNNER) lint-js-fix

# In the `fetch` service: they come from VS Code's repo.
vscode-grammars: test-image
	@$(COMPOSE) run --rm -T fetch node tools/vscode/grammars.mjs

# In the `fetch` service: it reads Hackage.
citations: test-image
	@$(COMPOSE) run --rm -T fetch node tools/citations.mjs '$(filter none,$(SHOW))'

# In the ci-tools image, for its Git and its prettier. A worktree's history is in
# the main checkout's `.git`, mounted where the worktree looks for it.
comments-only:
	@git=$$(git rev-parse --path-format=absolute --git-common-dir) \
		&& docker run --rm -v "$$git:$$git:ro" -v "$(CURDIR):/work" -w /work \
			$(CI_TOOLS_IMAGE) node tools/comments-only.mjs '$(REF)'

pandoc-lint: test-image node_modules/.package-lock.json
	@test -n "$(FILES)" || { echo "FILES=<file.md ...> [ARGS]" >&2; exit 2; }
	@$(RUN) node packages/pandoc-lint/src/cli.js $(ARGS) $(FILES)

# What pandoc-lint lints in the Bun check: the corpus, and a shortcuts file.
BUN_CHECK_ARGS = --shortcuts=packages/pandoc-lint/test/fixtures/shortcuts.yaml \
	packages/prettier-plugin-pandoc/test/corpus/*.md

# A release/vX.Y.Z PR stamping the version; its merge tags, the tag publishes.
release:
	@test -n "$(RELEASE)" || { echo "ERROR: name the release: RELEASE=patch, minor, major, or X.Y.Z" >&2; exit 1; }
	@AUTOMERGE="$(AUTOMERGE)" tools/release/release.sh $(RELEASE)

tools/vscode/node_modules/.package-lock.json: tools/vscode/package-lock.json | test-image
	@$(COMPOSE) run --rm -T npm ci --prefix tools/vscode --ignore-scripts

# The VS Code extension, packed in dist/ as the marketplaces and VS Code take it.
extension: test-image node_modules/.package-lock.json tools/vscode/node_modules/.package-lock.json
	@$(RUN) node tools/vscode/build.mjs
	@$(COMPOSE) build bun
	@$(COMPOSE) run --rm -T bun tools/vscode/bundle.sh
	@$(RUN) node tools/vscode/notices.mjs
	@$(RUN) sh -c 'cd dist/vscode && node ../../tools/vscode/node_modules/@vscode/vsce/vsce \
		package --no-dependencies --no-rewrite-relative-links --out ../pandoc-language-tools.vsix'

# The packed extension, in VS Code itself
extension-check: extension
	@$(COMPOSE) build vscode
	@$(COMPOSE) run --rm -T vscode tools/vscode/check.sh

# npm in its container: the login's token isn't left here.
NPM_TOOL = --entrypoint node npm tools/release

# Whether npm has each package: the folders in PACKAGES, or all in packages/.
npm-check: test-image
	@$(COMPOSE) run --rm -T $(NPM_TOOL)/npm-check.mjs $(PACKAGES)

npm-claim: test-image
	@test -n "$(PACKAGE)" || { echo "ERROR: name the package: PACKAGE=<folder in packages/>" >&2; exit 1; }
	@$(COMPOSE) run --rm $(NPM_TOOL)/npm-claim.mjs $(PACKAGE)

bun-check: test-image node_modules/.package-lock.json
	@$(COMPOSE) build bun
	@$(COMPOSE) run --rm -T bun tools/bun/check.sh $(BUN_CHECK_ARGS)
	@$(RUN) sh -c 'node packages/pandoc-lint/src/cli.js --format=json --info \
		$(BUN_CHECK_ARGS) > .scratch/bun/node.json || true; \
		node packages/pandoc-lint/src/cli.js --version > .scratch/bun/node.version'
	@cmp .scratch/bun/node.json .scratch/bun/bun.json \
		&& echo "Bun's JSON is Node's"
	@cmp .scratch/bun/node.version .scratch/bun/bun.version \
		&& echo "Bun's --version is Node's"

# The lint targets invoke their tools bare; the aggregate targets re-enter the
# ci-tools image, so the toolchain is the pinned one wherever make runs.
LINT_TARGETS := lint-actions lint-docker lint-js lint-docs lint-types lint-md lint-md-fmt lint-sh lint-spell

# `timeout` ends a run whose client died forwarding nothing, and as PID 1
# passes Ctrl-C and `docker stop` on to make's recipe.
LINT_TIMEOUT ?= 120
LINT_RUNNER ?= docker run --rm $(DOCKER_TTY) -e GITHUB_TOKEN \
	-v "$(CURDIR):/work" -w /work $(CI_TOOLS_IMAGE) timeout $(LINT_TIMEOUT) make

# TypeScript, and the types it reads, come from node_modules.
lint: test-image node_modules/.package-lock.json
	@$(LINT_RUNNER) $(LINT_TARGETS)

lint-fix:
	@$(LINT_RUNNER) lint-js-fix lint-md-fmt-fix lint-md-fix

# validate-action-pins checks each SHA against its tag's comment through the
# GitHub API, which GITHUB_TOKEN keeps under the rate limit.
lint-actions:
	@echo "Linting GitHub Actions..." && actionlint .github/workflows/*.yml && echo "OK"
	@echo "Validating GitHub Actions pins..." \
		&& validate-action-pins .github/workflows/*.yml && echo "OK"

lint-sh:
	@echo "Linting shell scripts..." && shellcheck tools/*.sh tools/*/*.sh && echo "OK"

lint-docker:
	@echo "Linting Dockerfile..." && hadolint tools/Dockerfile tools/bun.Dockerfile tools/vscode/Dockerfile && echo "OK"

# --error-on-warnings: Biome reports most rules as warnings, which would
# otherwise exit 0.
lint-js:
	@echo "Checking JavaScript and JSON..." && biome check --error-on-warnings && echo "OK"

lint-js-fix:
	@echo "Fixing JavaScript and JSON..." && biome check --write && echo "OK"

# The rule is CLAUDE.md § Documentation.
lint-docs:
	@echo "Checking JavaScript documentation..." && node tools/lint-docs.mjs && echo "OK"

# What it checks: tsconfig.json.
lint-types:
	@echo "Checking types..." && node node_modules/typescript/bin/tsc && echo "OK"

lint-md:
	@echo "Linting Markdown..." && markdownlint-cli2 '**/*.md' && echo "OK"

lint-md-fix:
	@echo "Fixing Markdown..." && markdownlint-cli2 --fix '**/*.md' && echo "OK"

# Options live in the files prettier reads, so an editor formats as this does.
lint-md-fmt:
	@echo "Checking Markdown formatting..." && prettier --check '**/*.md' && echo "OK"

lint-md-fmt-fix:
	@echo "Formatting Markdown..." && prettier --write --log-level warn '**/*.md' && echo "OK"

# --gitignore reuses .gitignore, so ignore paths live in one place.
lint-spell:
	@echo "Checking spelling..." && cspell --no-progress --gitignore '**/*' && echo "OK"

help:
	@echo ""
	@echo "prettier-plugin-pandoc Commands:"
	@echo "  make test              Run all tests, the Pandoc oracle and packaging rules included"
	@echo "  make resolve           Re-resolve package-lock.json"
	@echo "  make lint              Run all linters"
	@echo "  make lint-fix          Fix all auto-fixable lint issues"
	@echo "  make lint-actions      Lint workflows and verify action pins"
	@echo "  make lint-docker       Lint the Dockerfiles (test image, Bun)"
	@echo "  make lint-sh           Lint the shell scripts (shellcheck)"
	@echo "  make lint-js           Lint and format-check JavaScript and JSON (biome)"
	@echo "  make lint-js-fix       Fix JavaScript and JSON formatting and lint issues"
	@echo "  make lint-docs         Check every function is documented, its types and source named"
	@echo "  make lint-types        Check the types JSDoc gives (TypeScript)"
	@echo "  make lint-md           Lint Markdown files"
	@echo "  make lint-md-fix       Fix Markdown files"
	@echo "  make lint-md-fmt       Check Markdown formatting (prettier)"
	@echo "  make lint-md-fmt-fix   Format Markdown files (prettier)"
	@echo "  make lint-spell        Check spelling"
	@echo "  make help              Show this message"
	@echo ""
	@echo "Tools (docs/playbook.md; TIMEOUT=seconds kills a hung run):"
	@echo "  make fuzz-print        Fuzz the plugin against Pandoc [N SEED SHOW]"
	@echo "  make fuzz-parser       Fuzz pandoc-parser against Pandoc [KIND N SEED SHOW EXT]"
	@echo "  make fuzz-lint         Fuzz pandoc-lint's reading of div openers [KIND N SEED SHOW]"
	@echo "  make fuzz-lint-compare Show where pandoc-lint's findings differ from REF's (default main) [N SEED SHOW]"
	@echo "  make shrink            Shrink a fuzz failure (CASE=<file.jsonl> [LINE])"
	@echo "  make probe             Pandoc's read beside pandoc-parser's [FILE FORMAT SPANS=1]"
	@echo "  make snapshots-diff    Diff the plugin's output against its snapshots [KEYS]"
	@echo "  make snapshots-write   Make the plugin's output its snapshots [KEYS]"
	@echo "  make bench             Benchmark the parser, plugin and pandoc-lint [WHAT RUNS]"
	@echo "  make bench-compare     Benchmark against REF (default main), in turn [WHAT TURNS]"
	@echo "  make pandoc-drift      What moved upstream since the Pandoc the port was reviewed on [FROM]"
	@echo "  make pandoc-restamp    Mark the port reviewed on the oracle's Pandoc, once every change has a verdict"
	@echo "  make pandoc-cases      Read Pandoc's own test cases with both [MATCH SHOW]"
	@echo "  make tables            Generate the tables taken from upstream data again"
	@echo "  make annotations       Write Pandoc's own annotations into their module"
	@echo "  make citations         Check each @see names what its Haskell module defines [SHOW]"
	@echo "  make comments-only     Check a change is to comments alone, against REF (default main)"
	@echo "  make pandoc-lint       Lint a manuscript (FILES=<file.md ...> [ARGS])"
	@echo "  make bun-check         Compile pandoc-lint with Bun; check it lints as Node does"
	@echo "  make release           Open a release PR (RELEASE=patch|minor|major|X.Y.Z, AUTOMERGE=1)"
	@echo "  make npm-check         Check that npm has every package"
	@echo "  make extension         Pack the VS Code extension into dist/"
	@echo "  make extension-check   Pack it, and try it in VS Code itself"
	@echo "  make vscode-grammars   Take VS Code's own grammars again, for the extension's tests"
	@echo "  make npm-claim         Claim a new package's name on npm, at most 2 days before its release (PACKAGE=)"
	@echo ""
