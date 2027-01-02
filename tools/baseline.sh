#!/bin/sh
# A baseline checkout for comparisons, at .scratch/wt/NAME (`base` by default),
# detached at a commit so no branch is held. Its node_modules links every package
# but the workspace's own, which resolve to the baseline's: linked whole, they
# would run this checkout's packages.
#
#   tools/baseline.sh add [REF] [NAME]    tools/baseline.sh remove [NAME]
#   tools/baseline.sh run REF SECONDS COMMAND...
#
# `run` gives a tool that compares this checkout with REF a baseline of its own,
# so that two at once don't share one: BASE, its root, and the commits of both,
# which the image has no Git to ask.
set -eu
case ${1:-} in
  add)
    N=${3:-base}
    W=.scratch/wt/$N
    [ -d "$W" ] && "$0" remove "$N"
    git worktree add --detach "$W" "$(git rev-parse "${2:-main}")" >/dev/null 2>&1
    mkdir "$W/node_modules"
    # The scope the ref's own packages are named in: a ref before the rename
    # imports another.
    scope=$(sed -n 's/^  "name": "\(@[^/]*\)\/.*/\1/p' "$W/packages/pandoc-parser/package.json")
    for e in node_modules/* node_modules/.[!.]*; do
      n=$(basename "$e")
      case "$n" in @knight-owl-*) continue ;; esac
      ln -s "../../../../node_modules/$n" "$W/node_modules/$n"
    done
    mkdir "$W/node_modules/$scope"
    for p in "$W"/packages/*; do
      n=$(basename "$p")
      ln -s "../../packages/$n" "$W/node_modules/$scope/$n"
    done
    git -C "$W" log --oneline -1
    ;;
  remove)
    W=.scratch/wt/${2:-base}
    rm -rf "$W/node_modules"
    git worktree remove --force "$W"
    git worktree prune
    ;;
  run)
    ref=$2
    limit=$3
    shift 3
    N=run-$$
    trap '"$0" remove "$N" 2>/dev/null || true' EXIT
    trap 'exit 130' INT TERM
    "$0" add "$ref" "$N"
    tools/run.sh "$limit" env BASE="/work/.scratch/wt/$N" \
      BASE_COMMIT="$(git rev-parse --short "$ref^{commit}")" \
      COMMIT="$(git rev-parse --short HEAD)" "$@"
    ;;
  *)
    echo "usage: tools/baseline.sh add [REF] [NAME] | remove [NAME] | run REF SECONDS COMMAND..." >&2
    exit 2
    ;;
esac
