#!/bin/bash
# Run check.mjs in VS Code, with the extension in dist/vscode/ and a project of two
# chapters, a link in one defined in the other. Exits as the check does.
#
#   bash tools/vscode/check.sh
set -euo pipefail

home="$(mktemp -d)"
project="${home}/project"
mkdir "${project}"
printf 'files: [one.md, two.md]\n' > "${project}/.pandoc-ls.yaml"
printf '# One\n\nSee [the map][map].\n' > "${project}/one.md"
printf '# Two\n\n[map]: https://example.com/\n' > "${project}/two.md"

# VS Code logs much of its own, offline: shown only where the check fails.
status=0
xvfb-run -a /opt/vscode/code --no-sandbox --disable-gpu --disable-updates \
  --disable-workspace-trust --skip-welcome --skip-release-notes \
  --user-data-dir="${home}/user" --extensions-dir="${home}/extensions" \
  --extensionDevelopmentPath="${PWD}/dist/vscode" \
  --extensionTestsPath="${PWD}/tools/vscode/check.mjs" \
  "${project}" > "${home}/log" 2>&1 || status=$?

if [[ "${status}" -ne 0 ]]; then
  cat "${home}/log" "${home}"/user/logs/*/window1/exthost/knight-owl-llc.*/*.log >&2
  exit "${status}"
fi
grep '^extension-check: ' "${home}/log"
