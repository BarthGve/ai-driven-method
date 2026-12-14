#!/usr/bin/env bash
# dm-oracle — seal a story's acceptance tests (its oracle) into its plan, and verify them against the seal.
# Usage:
#   dm-oracle.sh seal <story-id>                         write `oracle: sha256:<key>` in the plan's frontmatter
#   dm-oracle.sh verify [--index] [<story-id>…]          recompute and compare; no story = every sealed plan
#   dm-oracle.sh paths [--index|--rev <rev>] <story-id>  print the oracle paths the plan lists
# Reads the `## Oracle` section of docs/plans/<story-id>.md (one `- <path>` line per file, relative to the repo
# root). Key = SHA-256 over the sorted, deduplicated paths, each as `<path>\0<git blob id>\n`, so it depends on the
# path and bytes of each file, not on the order of the lines. `--index` reads plans and files from the index
# (pre-commit: what the commit records), `--rev` from a commit; default is the working tree.
# The only legitimate way to change an oracle: on the story framing branch, set the plan back to
# `validated: no`, edit, revalidate (/dm-plan).
set -euo pipefail

usage() { echo "usage: dm-oracle.sh seal <story-id> | verify [--index] [<story-id>…] | paths [--index|--rev <rev>] <story-id>" >&2; exit 2; }
fail() { echo "dm-oracle: $*" >&2; exit 1; }
valid_id() { case "$1" in ""|*[!a-z0-9-]*) usage ;; esac; }

root="$(git rev-parse --show-toplevel)"
if command -v sha256sum >/dev/null 2>&1; then sha() { sha256sum; }; else sha() { shasum -a 256; }; fi

# Where plans and oracle files are read: working tree (""), index (":") or a commit ("<rev>:").
SRC=""
read_file() { # <repo-relative path> → content on stdout, exit 1 when absent
  if [ -z "$SRC" ]; then [ -f "$root/$1" ] && cat -- "$root/$1"
  else git cat-file blob "$SRC$1" 2>/dev/null
  fi
}
blob() { # blob id of <path> as SRC sees it; empty when absent
  if [ -z "$SRC" ]; then [ -f "$root/$1" ] && git hash-object -- "$root/$1" || true
  else git rev-parse --verify --quiet "$SRC$1" 2>/dev/null || true
  fi
}
list_plans() {
  if [ -z "$SRC" ]; then (cd "$root" && ls docs/plans/*.md 2>/dev/null) || true
  elif [ "$SRC" = ":" ]; then git ls-files -- 'docs/plans/*.md'
  else git ls-tree --name-only "${SRC%:}" -- docs/plans/ | grep '\.md$' || true
  fi
}

oracle_paths() { # plan text on stdin
  awk '/^## / { inside = ($0 ~ /^## Oracle[[:space:]]*$/); next }
    inside && /^-[[:space:]]+[^[:space:]]/ { sub(/^-[[:space:]]+/, ""); gsub(/`/, ""); sub(/[[:space:]]+$/, ""); print }' \
    | LC_ALL=C sort -u
}
frontmatter() { awk 'NR == 1 && /^---/ { fm = 1; next } fm && /^---/ { exit } fm'; }
sealed_key() { frontmatter | sed -n -E 's/^oracle:[[:space:]]*sha256:([0-9a-f]{64})[[:space:]]*$/\1/p' | head -n 1; }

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
  plan="$root/docs/plans/$story.md"
  [ -f "$plan" ] || fail "no plan docs/plans/$story.md"
  head -n 1 "$plan" | grep -qx -- '---' || fail "docs/plans/$story.md has no frontmatter (--- … ---)"
  paths="$(oracle_paths < "$plan")"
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
  local story="$1" text paths want got commit p changed=""
  text="$(read_file "docs/plans/$story.md")" || { echo "dm-oracle: no plan docs/plans/$story.md" >&2; return 1; }
  printf '%s\n' "$text" | frontmatter | grep -qE '^validated:[[:space:]]*yes[[:space:]]*$' || return 0 # being revalidated
  want="$(printf '%s\n' "$text" | sealed_key)"
  paths="$(printf '%s\n' "$text" | oracle_paths)"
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
  echo "  Never edit an oracle to make code pass: stop and report it. To change it legitimately, on the story framing branch set docs/plans/$story.md back to 'validated: no', edit, then revalidate with /dm-plan $story (new seal)." >&2
  return 1
}

cmd="${1:-}"; shift || true
case "${1:-}" in
  --index) SRC=":"; shift ;;
  --rev) [ "$cmd" = paths ] || usage; git rev-parse --verify --quiet "${2:-}^{commit}" >/dev/null || usage; SRC="$2:"; shift 2 ;;
esac
case "$cmd" in
  seal) [ -z "$SRC" ] || usage; valid_id "${1:-}"; seal "$1" ;;
  paths) valid_id "${1:-}"; read_file "docs/plans/$1.md" | oracle_paths ;;
  verify)
    stories=("$@")
    if [ ${#stories[@]} -eq 0 ]; then
      while IFS= read -r f; do
        [ -n "$f" ] && [ -n "$(read_file "$f" | sealed_key)" ] && stories+=("$(basename "$f" .md)")
      done < <(list_plans)
    fi
    rc=0
    for s in ${stories[@]+"${stories[@]}"}; do valid_id "$s"; verify_one "$s" || rc=1; done
    exit "$rc"
    ;;
  *) usage ;;
esac
