#!/usr/bin/env bash
# dm-oracle — seal a story's acceptance tests (its oracle) into its plan, and verify them against the seal.
# Usage:
#   dm-oracle.sh seal <story-id>                     write `oracle: sha256:<key>` in the plan's frontmatter
#   dm-oracle.sh verify [--index] [<story-id>…]      recompute and compare; no story = every validated, sealed plan
# Reads the `## Oracle` section of docs/plans/<story-id>.md (one `- <path>` line per file, relative to the repo
# root). Key = SHA-256 over the sorted, deduplicated paths, each as `<path>\0<git blob id>\n`, so it depends on the
# path and bytes of each file, not on the order of the lines. `--index` reads the staged content (pre-commit).
# The only legitimate way to change an oracle: set the plan back to `validated: no`, edit, revalidate (/dm-plan).
set -euo pipefail

usage() { echo "usage: dm-oracle.sh seal <story-id> | verify [--index] [<story-id>…]" >&2; exit 2; }
fail() { echo "dm-oracle: $*" >&2; exit 1; }
valid_id() { case "$1" in ""|*[!a-z0-9-]*) usage ;; esac; }

root="$(git rev-parse --show-toplevel)"
if command -v sha256sum >/dev/null 2>&1; then sha() { sha256sum; }; else sha() { shasum -a 256; }; fi

plan_of() { printf '%s/docs/plans/%s.md' "$root" "$1"; }
oracle_paths() {
  awk '/^## / { inside = ($0 ~ /^## Oracle[[:space:]]*$/); next }
    inside && /^-[[:space:]]+[^[:space:]]/ { sub(/^-[[:space:]]+/, ""); gsub(/`/, ""); sub(/[[:space:]]+$/, ""); print }' "$1" \
    | LC_ALL=C sort -u
}
frontmatter() { awk 'NR == 1 && /^---/ { fm = 1; next } fm && /^---/ { exit } fm' "$1"; }
sealed_key() { frontmatter "$1" | sed -n -E 's/^oracle:[[:space:]]*sha256:([0-9a-f]{64})[[:space:]]*$/\1/p' | head -n 1; }

# Blob id of <path> as the check sees it: working tree, or index with --index. Empty when absent.
INDEX=0
blob() {
  if [ "$INDEX" = 1 ]; then git rev-parse --verify --quiet ":$1" 2>/dev/null || true
  elif [ -f "$root/$1" ]; then git hash-object -- "$root/$1"
  fi
}

# Key of the listed paths; fails naming missing or out-of-repo paths.
key_of() {
  local paths="$1" p missing=""
  while IFS= read -r p; do
    case "/$p/" in //*|*/../*|*/./*) fail "oracle path outside the repo or not normalized: $p" ;; esac
    [ -n "$(blob "$p")" ] || missing="$missing $p"
  done <<< "$paths"
  [ -z "$missing" ] || fail "oracle file(s) missing:$missing"
  while IFS= read -r p; do printf '%s\0%s\n' "$p" "$(blob "$p")"; done <<< "$paths" | sha | cut -d' ' -f1
}

seal() {
  local story="$1" plan paths line tmp
  plan="$(plan_of "$story")"
  [ -f "$plan" ] || fail "no plan docs/plans/$story.md"
  head -n 1 "$plan" | grep -qx -- '---' || fail "docs/plans/$story.md has no frontmatter (--- … ---)"
  paths="$(oracle_paths "$plan")"
  [ -n "$paths" ] || fail "docs/plans/$story.md has no '## Oracle' section listing '- <path>' lines"
  line="oracle: sha256:$(key_of "$paths")"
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
}

# One story: 0 if its oracle matches the seal (or it has none to check), 1 naming the changed files otherwise.
verify_one() {
  local story="$1" plan paths want got commit p changed=""
  plan="$(plan_of "$story")"
  [ -f "$plan" ] || { echo "dm-oracle: no plan docs/plans/$story.md" >&2; return 1; }
  frontmatter "$plan" | grep -qE '^validated:[[:space:]]*yes[[:space:]]*$' || return 0 # being revalidated
  want="$(sealed_key "$plan")"
  paths="$(oracle_paths "$plan")"
  if [ -z "$want" ]; then
    [ -z "$paths" ] && return 0
    echo "dm-oracle: $story declares an oracle but is not sealed. Seal it at validation (/dm-plan $story)." >&2
    return 1
  fi
  got="$( (key_of "$paths") )" || return 1
  [ "$got" = "$want" ] && return 0
  # Name the files that differ from the commit that wrote this seal; without that commit, all of them.
  commit="$(git log -1 --format=%H -S "sha256:$want" -- "docs/plans/$story.md" 2>/dev/null || true)"
  while IFS= read -r p; do
    if [ -z "$commit" ] || [ "$(git rev-parse --verify --quiet "$commit:$p" 2>/dev/null || true)" != "$(blob "$p")" ]; then
      changed="$changed $p"
    fi
  done <<< "$paths"
  echo "dm-oracle: oracle of $story changed since it was validated:${changed:- (paths list changed)}." >&2
  echo "  Never edit an oracle to make code pass: stop and report it. To change it legitimately, set docs/plans/$story.md back to 'validated: no', edit, then revalidate with /dm-plan $story (new seal)." >&2
  return 1
}

cmd="${1:-}"; shift || true
case "$cmd" in
  seal) valid_id "${1:-}"; seal "$1" ;;
  verify)
    [ "${1:-}" = --index ] && { INDEX=1; shift; }
    stories=("$@")
    if [ ${#stories[@]} -eq 0 ]; then
      for f in "$root"/docs/plans/*.md; do
        [ -f "$f" ] && [ -n "$(sealed_key "$f")" ] && stories+=("$(basename "$f" .md)")
      done
    fi
    rc=0
    for s in ${stories[@]+"${stories[@]}"}; do valid_id "$s"; verify_one "$s" || rc=1; done
    exit "$rc"
    ;;
  *) usage ;;
esac
