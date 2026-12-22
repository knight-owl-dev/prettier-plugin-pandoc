# Bun, for pandoc-lint's standalone build: `make bun-check` compiles the CLI
# with it and checks the binary lints as Node does. Debian's glibc, which the
# compiled binary links against.

FROM oven/bun:1.5.0-debian@sha256:5093ee12bc622d7a9bff71ead39a6f248e68d4161646ed6a208daa9464464709
