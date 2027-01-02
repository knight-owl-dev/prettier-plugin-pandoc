#!/bin/sh
# Bundle the extension's code and the language server into dist/vscode/, each one
# file with all it needs, and list what went into each, for notices.mjs.
#
#   sh tools/vscode/bundle.sh
set -eu

bundle() {
  bun build "$1" --outfile "dist/vscode/$2" --metafile="dist/$2.meta.json" \
    --target=node --format=cjs --minify --external vscode
}

bundle editors/vscode/src/extension.js extension.cjs
bundle editors/vscode/src/browser.js browser.js
bundle packages/pandoc-language-server/src/cli.js server.cjs
