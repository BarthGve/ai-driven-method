#!/usr/bin/env bash
# dm-mutation — CI tier only: run the project's mutation command (AGENTS.md, Checks row `mutation`) on the
# source files a ticket PR changes. Never run by an agent: full mutation is CI work (AGENTS.md rule).
# Usage: dm-mutation.sh --base <rev> --branch <head branch>
# The command gets $DM_MUTATE_FILES (changed source files, comma-separated) and $MUTATION_MIN_SCORE, and must
# exit non-zero below that score and print the surviving mutants. Row `none` = the stack has no mutation tool.
# The row is read from the base branch's AGENTS.md only, never the PR's: the PR does not choose its own judge.
# Other branches (framing docs, Quick Fix, release) are not measured: mutation judges ticket code.
set -euo pipefail

base="" branch=""
while [ $# -gt 0 ]; do
  case "$1" in
    --base) base="${2:-}"; shift 2 ;;
    --branch) branch="${2:-}"; shift 2 ;;
    *) echo "usage: dm-mutation.sh --base <rev> --branch <head branch>" >&2; exit 2 ;;
  esac
done
[ -n "$base" ] && [ -n "$branch" ] || { echo "usage: dm-mutation.sh --base <rev> --branch <head branch>" >&2; exit 2; }

case "$branch" in
  feature/*/*) ;;
  *) echo "dm-mutation: $branch is not a ticket branch — no mutation run."; exit 0 ;;
esac

if ! agents="$(git show "$base:AGENTS.md" 2>/dev/null)"; then
  echo "::warning::no AGENTS.md on the base branch — mutation not measured (the PR's own copy is never used)."
  exit 0
fi
cmd="$(printf '%s\n' "$agents" | awk -F'|' '$2 ~ /^[[:space:]]*mutation[[:space:]]*$/ { print $4; exit }' \
  | sed -E 's/^[[:space:]]*`?//; s/`?[[:space:]]*$//')"
case "$cmd" in
  "") echo "::warning::AGENTS.md has no 'mutation' row in its Checks table — run /dm-architect (mutation not measured)."; exit 0 ;;
  none) echo "dm-mutation: the stack has no mutation tool (Checks: none)."; exit 0 ;;
  *"<<"*) echo "::error::AGENTS.md 'mutation' row is still a placeholder — run /dm-architect."; exit 1 ;;
esac

files="$(git diff --name-only --diff-filter=AMR "$base...HEAD" \
  | grep -E '\.(js|jsx|mjs|cjs|ts|tsx|mts|cts|vue|svelte|py)$' \
  | grep -vE '(^|/)(tests?|__tests__|spec|e2e|docs|\.dm|\.github)/|(^|/)(test_[^/]*|[^/]*_test)\.py$|\.(test|spec)\.[a-z0-9]+$' || true)"
if [ -z "$files" ]; then
  echo "dm-mutation: no source file changed — nothing to mutate."
  exit 0
fi

export DM_MUTATE_FILES; DM_MUTATE_FILES="$(printf '%s\n' "$files" | paste -sd, -)"
export MUTATION_MIN_SCORE="${MUTATION_MIN_SCORE:-60}"
echo "dm-mutation: minimum score $MUTATION_MIN_SCORE on: $DM_MUTATE_FILES"
echo "dm-mutation: $cmd"
bash -c "$cmd"
