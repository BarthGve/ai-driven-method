#!/usr/bin/env bash
# dm-oracle — seal a story's acceptance tests (its oracle) into its plan.
# Usage: dm-oracle.sh seal <story-id>
#   bash .dm/lib/dm-oracle.sh seal s01-x
# Reads the `## Oracle` section of docs/plans/<story-id>.md (one `- <path>` line per file, relative to the repo
# root) and writes `oracle: sha256:<key>` in the plan's frontmatter: it replaces an existing `oracle:` line, never
# adds a second one. Key = SHA-256 over the sorted, deduplicated paths, each as `<path>\0<git blob id>\n`, so it
# depends on the path and bytes of each file, not on the order of the lines. A missing file fails, named.
set -euo pipefail

usage() { echo "usage: dm-oracle.sh seal <story-id>" >&2; exit 2; }
fail() { echo "dm-oracle: $*" >&2; exit 1; }

[ "${1:-}" = seal ] || usage
story="${2:-}"
case "$story" in ""|*[!a-z0-9-]*) usage ;; esac

root="$(git rev-parse --show-toplevel)"
plan="$root/docs/plans/$story.md"
[ -f "$plan" ] || fail "no plan docs/plans/$story.md"
head -n 1 "$plan" | grep -qx -- '---' || fail "docs/plans/$story.md has no frontmatter (--- … ---)"

paths="$(awk '/^## / { inside = ($0 ~ /^## Oracle[[:space:]]*$/); next }
  inside && /^-[[:space:]]+[^[:space:]]/ { sub(/^-[[:space:]]+/, ""); gsub(/`/, ""); sub(/[[:space:]]+$/, ""); print }' "$plan" \
  | LC_ALL=C sort -u)"
[ -n "$paths" ] || fail "docs/plans/$story.md has no '## Oracle' section listing '- <path>' lines"

missing=""
while IFS= read -r p; do
  case "/$p/" in //*|*/../*|*/./*) fail "oracle path outside the repo or not normalized: $p" ;; esac
  [ -f "$root/$p" ] || missing="$missing $p"
done <<< "$paths"
[ -z "$missing" ] || fail "oracle file(s) missing:$missing"

if command -v sha256sum >/dev/null 2>&1; then sha() { sha256sum; }; else sha() { shasum -a 256; }; fi
key="$(while IFS= read -r p; do printf '%s\0%s\n' "$p" "$(git hash-object -- "$root/$p")"; done <<< "$paths" | sha | cut -d' ' -f1)"
line="oracle: sha256:$key"

# Rewrite the frontmatter only: replace the first oracle: line and drop any other, else insert after validated:.
tmp="$(mktemp)"
awk -v line="$line" '
  NR == 1 { print; fm = 1; next }
  fm && /^---[[:space:]]*$/ { if (!done) print line; done = 1; fm = 0; print; next }
  fm && /^oracle:/ { if (!done) { print line; done = 1 } next }
  fm && /^validated:/ { print; if (!done) { print line; done = 1 } next }
  { print }' "$plan" > "$tmp"
cat "$tmp" > "$plan"; rm -f "$tmp"
echo "dm-oracle: sealed $story — $line"
