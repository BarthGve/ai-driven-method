#!/usr/bin/env bash
# dm-gate — driven repo-level guardrails, enforced by git (tool-independent).
# Works the same whether the harness is Claude Code, Codex or Gemini CLI:
# the gates live in the repo, not in a tool's per-command permissions.
#
# Branches (app git flow):
#   main  = production (only updated from next, VERSION bumped; enforced by pre-push)
#   next  = integration (feature PRs land here)
#   feature/<story-id>              = story framing (docs only)
#   feature/<story-id>/<ticket-id>  = ticket implementation
#
# Subcommands:
#   dm-gate plan-validated <id>              exit 0 if docs/plans/<story>.md has `validated: yes` (and a sealed
#                                            `oracle:` when its `## Oracle` section lists files)
#   dm-gate ship-allowed  <id> [commit]      exit 0 if the last verdict is `Ship allowed: yes` for the content of <commit> (HEAD)
#   dm-gate rounds-ok <story/ticket>         exit 0 while fewer than MAX_FIX_ROUNDS rounds say `Ship allowed: no`
#                                            since the last `Arbitration: retry` line (no review = first run)
#   dm-gate ready-ok [story/ticket]          exit 0 if board child is ready|in progress (or no config)
#   dm-gate default-integration-branch       prints `next`
#   dm-gate pre-commit                       refuse staged oracle files that no longer match their seal;
#                                            block code without validated plan + ready child;
#                                            block app code on story framing branches (docs only)
#   dm-gate pre-push                         refuse non-next into main; require VERSION bump + changelog on release;
#                                            gate ticket merges into next (review + product doc), framing docs-only.
#                                            Also run by the CI workflow (dm-gate.yml) on each PR, fed the PR refs.
set -euo pipefail

repo_root() { git rev-parse --show-toplevel 2>/dev/null || pwd; }

integration_branch() { printf 'next'; }
production_branch() { printf 'main'; }

# Refused review rounds a ticket may pile up before the maintainer arbitrates. One value, no per-project override.
MAX_FIX_ROUNDS=5

# Prefer app install path (.dm/lib); fall back to method-repo sibling of this hook.
resolve_board() {
  local root script_dir
  root="$(repo_root)"
  script_dir="$(CDPATH= cd -- "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
  if [ -f "$root/.dm/lib/dm-board.sh" ]; then
    printf '%s' "$root/.dm/lib/dm-board.sh"
    return 0
  fi
  if [ -f "$script_dir/../lib/dm-board.sh" ]; then
    printf '%s' "$script_dir/../lib/dm-board.sh"
    return 0
  fi
  return 1
}

# dm-witness.sh computes the content key a review records; same lookup as dm-board.sh.
resolve_lib() {
  local name="$1" root script_dir
  root="$(repo_root)"
  script_dir="$(CDPATH= cd -- "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
  if [ -f "$root/.dm/lib/$name" ]; then
    printf '%s' "$root/.dm/lib/$name"
    return 0
  fi
  if [ -f "$script_dir/../lib/$name" ]; then
    printf '%s' "$script_dir/../lib/$name"
    return 0
  fi
  return 1
}
resolve_witness() { resolve_lib dm-witness.sh; }

# Sealed oracles must still match their seal. `--index` in pre-commit (what the commit records).
oracle_ok() {
  local oracle
  ls "$(repo_root)"/docs/plans/*.md >/dev/null 2>&1 || return 0
  if ! oracle="$(resolve_lib dm-oracle.sh)"; then
    grep -lqE '^oracle:' "$(repo_root)"/docs/plans/*.md 2>/dev/null || return 0
    echo "dm-gate: dm-oracle.sh missing — cannot verify the sealed oracles." >&2
    return 1
  fi
  bash "$oracle" verify "$@"
}

# Each plan sealed at <base> stays present, at the same path, with the same frontmatter (validated:, oracle:
# and the rest) at <head>. <own> (a framing branch's own plan) is the only one that may be revalidated.
seals_frozen() {
  local base="$1" head="$2" own="${3:-}" f fm bad=""
  while IFS= read -r f; do
    [ -n "$f" ] && [ "$f" != "$own" ] || continue
    fm="$(git cat-file blob "$base:$f" | awk 'NR == 1 && /^---/ { fm = 1; next } fm && /^---/ { exit } fm')"
    printf '%s\n' "$fm" | grep -qE '^oracle:' || continue
    if ! git cat-file -e "$head:$f" 2>/dev/null; then bad="$bad $f(removed)"; continue; fi
    [ "$fm" = "$(git cat-file blob "$head:$f" | awk 'NR == 1 && /^---/ { fm = 1; next } fm && /^---/ { exit } fm')" ] \
      || bad="$bad $f"
  done < <(git ls-tree --name-only "$base" -- docs/plans/ | grep '\.md$' || true)
  [ -z "$bad" ] && return 0
  echo "dm-gate: a sealed plan changed outside its story framing branch:$bad. Revalidate an oracle only on feature/<story> for that story (/dm-plan), never on a ticket, a fix or another story." >&2
  return 1
}

# Files a framing branch may carry besides docs/: the oracle its own plan lists (`--index` or `--rev <sha>`),
# kept to test files and never the gate's own files, whatever the plan under review claims.
framing_oracle_paths() {
  local oracle; oracle="$(resolve_lib dm-oracle.sh)" || return 0
  bash "$oracle" paths "$@" 2>/dev/null \
    | grep -E '(^|/)(tests?|spec|__tests__|e2e)/|\.(test|spec)\.[a-z0-9]+$' \
    | grep -vE '^(\.dm|\.dm-hooks|\.github|\.claude)/|(^|/)\.\.?(/|$)' || true
}

# feature/<story-id> or feature/<story-id>/<ticket-id> → id after feature/
story_id_from_branch() {
  local branch="$1"
  case "$branch" in
    feature/*) printf '%s' "${branch#feature/}" ;;
    *) printf '' ;;
  esac
}

# s01-x/t01-y → s01-x; s01-x → s01-x (plan lives at docs/plans/<story-id>.md)
plan_id_from_work_id() {
  local id="$1"
  case "$id" in
    */*) printf '%s' "${id%%/*}" ;;
    *) printf '%s' "$id" ;;
  esac
}

# feature/<story-id>/<ticket-id> → ticket-id; framing branch → empty
ticket_id_from_branch() {
  local id; id="$(story_id_from_branch "$1")"
  case "$id" in
    */*) printf '%s' "${id#*/}" ;;
    *) printf '' ;;
  esac
}

plan_validated() {
  local id="$1" root plan_id; root="$(repo_root)"
  plan_id="$(plan_id_from_work_id "$id")"
  local f="$root/docs/plans/$plan_id.md"
  [ -f "$f" ] || { echo "dm-gate: no plan for '$plan_id' (docs/plans/$plan_id.md missing). Run /dm-plan $plan_id." >&2; return 1; }
  if grep -qE '^validated:[[:space:]]*yes[[:space:]]*$' "$f"; then
    # A declared oracle (at least one `- <path>` under `## Oracle`) must be sealed in the frontmatter.
    # No such section (plans written before the oracle) → nothing to require.
    if awk '/^## / { inside = ($0 ~ /^## Oracle[[:space:]]*$/); next } inside && /^-[[:space:]]+[^[:space:]]/ { n++ } END { exit !n }' "$f" \
      && ! awk 'NR == 1 && /^---/ { fm = 1; next } fm && /^---/ { exit } fm' "$f" | grep -qE '^oracle:[[:space:]]*sha256:[0-9a-f]{64}[[:space:]]*$'; then
      echo "dm-gate: plan '$plan_id' declares an oracle but is not sealed (no 'oracle: sha256:…' in the frontmatter of docs/plans/$plan_id.md). Run: bash .dm/lib/dm-oracle.sh seal $plan_id" >&2
      return 1
    fi
    return 0
  fi
  echo "dm-gate: plan '$plan_id' not validated (docs/plans/$plan_id.md lacks 'validated: yes'). Validate it via /dm-plan $plan_id." >&2
  return 1
}

# id may be <story-id> or <story-id>/<ticket-id> → docs/reviews/<id>.md
# The last verdict must be yes AND the last `Tree reviewed:` must be the content of <commit>
# (default HEAD): a commit added after a green review does not ride on it.
ship_allowed() {
  local id="$1" commit="${2:-HEAD}" root witness reviewed actual; root="$(repo_root)"
  local f="$root/docs/reviews/$id.md"
  [ -f "$f" ] || { echo "dm-gate: no review for '$id' (docs/reviews/$id.md missing). Run /dm-review $id." >&2; return 1; }
  # Rounds are appended: only the last verdict counts.
  if ! grep -E '^Ship allowed:' "$f" | tail -n 1 | grep -qE '^Ship allowed:[[:space:]]*yes[[:space:]]*$'; then
    echo "dm-gate: ship blocked for '$id' (docs/reviews/$id.md is not 'Ship allowed: yes')." >&2
    return 1
  fi
  reviewed="$(grep -E '^Tree reviewed:' "$f" | tail -n 1 | sed -E 's/^Tree reviewed:[[:space:]]*//; s/[[:space:]]*$//' || true)"
  if [ -z "$reviewed" ]; then
    echo "dm-gate: ship blocked for '$id' — the review names no 'Tree reviewed:' line, so it cannot be tied to the content shipped. Rerun /dm-review $id." >&2
    return 1
  fi
  if ! witness="$(resolve_witness)"; then
    echo "dm-gate: dm-witness.sh missing — cannot check what '$id' review judged." >&2
    return 1
  fi
  actual="$(bash "$witness" --tree "$commit")" || return 1
  if [ "$reviewed" != "$actual" ]; then
    echo "dm-gate: ship blocked for '$id' — the content changed since the review (reviewed $reviewed, now $actual). Rerun /dm-review $id." >&2
    return 1
  fi
  return 0
}

# Refused rounds counted since the last `Arbitration: retry` line; no review file = first run.
rounds_ok() {
  local id="$1" f n
  f="$(repo_root)/docs/reviews/$id.md"
  [ -f "$f" ] || return 0
  n="$(awk '/^Arbitration:[[:space:]]*retry[[:space:]]*$/ { n = 0 } /^Ship allowed:[[:space:]]*no[[:space:]]*$/ { n++ } END { print n + 0 }' "$f")"
  [ "$n" -lt "$MAX_FIX_ROUNDS" ] && return 0
  echo "dm-gate: '$id' stopped — $n refused rounds, limit $MAX_FIX_ROUNDS. Read the 'Stop diagnosis' section of docs/reviews/$id.md; to retry after arbitration, append the line 'Arbitration: retry' to it." >&2
  return 1
}

# Ticket PRs require the story product doc (docs/product/<story-id>.md).
product_doc_ok() {
  local story="${1%%/*}" root; root="$(repo_root)"
  [ -f "$root/docs/product/$story.md" ] && return 0
  echo "dm-gate: missing docs/product/$story.md — ticket merges require the story product doc." >&2
  return 1
}

# Release next → main: VERSION must differ from <base-sha> (empty = first push) and CHANGELOG.md must mention it.
release_ok() {
  local head_sha="$1" base_sha="${2:-}" head_ver base_ver=""
  head_ver="$(git show "$head_sha:VERSION" 2>/dev/null | tr -d '[:space:]' || true)"
  [ -n "$base_sha" ] && base_ver="$(git show "$base_sha:VERSION" 2>/dev/null | tr -d '[:space:]' || true)"
  if [ -z "$head_ver" ]; then
    echo "dm-gate: VERSION missing on next." >&2; return 1
  fi
  if [ "$head_ver" = "$base_ver" ]; then
    echo "dm-gate: VERSION unchanged vs main ($head_ver) — bump before release." >&2; return 1
  fi
  if git cat-file -e "$head_sha:CHANGELOG.md" 2>/dev/null \
    && ! git show "$head_sha:CHANGELOG.md" | grep -Fq "$head_ver"; then
    echo "dm-gate: CHANGELOG.md exists but does not mention $head_ver." >&2; return 1
  fi
}

# Child ticket must be ready or in progress when the board is initialized.
# No .dm/config.json → warn and allow (board not initialized yet).
ready_ok() {
  local id="${1:-}" root cfg board st
  root="$(repo_root)"
  cfg="$root/.dm/config.json"

  if [ ! -f "$cfg" ]; then
    echo "dm-gate: no .dm/config.json — board ready-gate skipped (run /dm-init)." >&2
    return 0
  fi

  if [ -z "$id" ]; then
    local branch; branch="$(git rev-parse --abbrev-ref HEAD 2>/dev/null || echo '')"
    id="$(story_id_from_branch "$branch")"
  fi

  case "$id" in
    */*) ;;
    *)
      # Parent / framing id — ready is child-only; callers enforce docs-only separately.
      return 0
      ;;
  esac

  if ! board="$(resolve_board)"; then
    echo "dm-gate: .dm/config.json present but dm-board.sh missing — cannot verify ready for '$id'." >&2
    return 1
  fi

  if ! st="$("$board" status-get "$id" 2>/dev/null | tr -d '\r' | head -n1)"; then
    echo "dm-gate: cannot read board status for '$id' (need ready or in progress)." >&2
    return 1
  fi
  st="${st%"${st##*[![:space:]]}"}"

  case "$st" in
    ready|"in progress") return 0 ;;
    *)
      echo "dm-gate: refusing — '$id' board status is '${st:-unknown}' (need ready or in progress)." >&2
      return 1
      ;;
  esac
}

pre_commit() {
  local branch id ticket; branch="$(git rev-parse --abbrev-ref HEAD 2>/dev/null || echo '')"
  oracle_ok --index || return 1
  id="$(story_id_from_branch "$branch")"
  # Not on a feature branch → nothing to enforce here (e.g. Quick Fix on next).
  [ -n "$id" ] || return 0

  local code_staged=0 path allowed=""
  ticket="$(ticket_id_from_branch "$branch")"
  [ -n "$ticket" ] || allowed="$(framing_oracle_paths --index "$id")"
  while IFS= read -r path; do
    [ -n "$path" ] || continue
    case "$path" in
      docs/*) : ;;
      *) printf '%s\n' "$allowed" | grep -qxF -- "$path" || code_staged=1 ;;
    esac
  done < <(git diff --cached --name-only)
  [ "$code_staged" = 1 ] || return 0

  if [ -z "$ticket" ]; then
    echo "dm-gate: refusing code commit on $branch — story framing branches carry docs and their plan's oracle only. App code goes on feature/<story-id>/<ticket-id>." >&2
    return 1
  fi

  if ! plan_validated "$id"; then
    echo "dm-gate: refusing code commit on $branch — no validated plan for child '$ticket'. (docs-only commits are always allowed.)" >&2
    return 1
  fi

  if ! ready_ok "$id"; then
    return 1
  fi
  return 0
}

pre_push() {
  local prod integ; prod="$(production_branch)"; integ="$(integration_branch)"
  local local_ref local_sha remote_ref remote_sha rc=0 zero="0000000000000000000000000000000000000000"
  while read -r local_ref local_sha remote_ref remote_sha; do
    [ -n "${local_ref:-}" ] || continue
    [ "$local_sha" != "$zero" ] || continue

    # Production: only next may update main, with a bumped VERSION + changelog.
    if [ "$remote_ref" = "refs/heads/$prod" ]; then
      if [ "$local_ref" != "refs/heads/$integ" ]; then
        echo "dm-gate: refusing push to $prod from ${local_ref#refs/heads/} — only $integ may update production." >&2
        rc=1
      else
        printf '%s' "$remote_sha" | grep -qE '^0+$' && remote_sha=""
        release_ok "$local_sha" "$remote_sha" || rc=1
      fi
      continue
    fi

    # Integration: ticket branches need a passed review before landing on next.
    if [ "$remote_ref" = "refs/heads/$integ" ]; then
      local range id
      if printf '%s' "$remote_sha" | grep -qE '^0+$'; then
        range="$local_sha"
      else
        range="$remote_sha..$local_sha"
      fi

      # Sealed plans are frozen; a story framing branch (feature/<story>, no ticket) may revalidate its own only.
      local head_branch="${local_ref#refs/heads/}" own=""
      if [ -n "$(story_id_from_branch "$head_branch")" ] && [ -z "$(ticket_id_from_branch "$head_branch")" ]; then
        own="docs/plans/$(story_id_from_branch "$head_branch").md"
      fi
      if [ "$range" != "$local_sha" ]; then
        seals_frozen "$(git merge-base "$remote_sha" "$local_sha")" "$local_sha" "$own" || rc=1
      fi

      case "$local_ref" in
        refs/heads/feature/*)
          # Ticket branches require Ship allowed; story framing (docs-only) does not.
          id="$(story_id_from_branch "${local_ref#refs/heads/}")"
          if [ -n "$(ticket_id_from_branch "${local_ref#refs/heads/}")" ] \
            && [ -n "$id" ]; then
            ship_allowed "$id" "$local_sha" || { echo "dm-gate: refusing to push $remote_ref — '$id' has no passed review." >&2; rc=1; }
            product_doc_ok "$id" || rc=1
          elif [ -n "$id" ] && [ "$range" != "$local_sha" ]; then
            # Story framing branch: docs only.
            local bad allowed
            allowed="$(framing_oracle_paths --rev "$local_sha" "$id")"
            bad="$(git diff --name-only "$remote_sha...$local_sha" | grep -v '^docs/' | grep -vxF -f <(printf '%s\n' "$allowed") || true)"
            if [ -n "$bad" ]; then
              echo "dm-gate: refusing to push $remote_ref — story framing branch ${local_ref#refs/heads/} must be docs-only; found: $(echo "$bad" | tr '\n' ' ')" >&2
              rc=1
            fi
          fi
          ;;
      esac

      local merge
      while IFS=' ' read -r merge id; do
        [ -n "$id" ] || continue
        case "$id" in
          */*) ;; # ticket work id
          *) continue ;; # story framing merge — no review file required
        esac
        # The merged branch tip is the merge's second parent: that is the content reviewed.
        if ! ship_allowed "$id" "$merge^2"; then
          echo "dm-gate: refusing to push $remote_ref — ticket '$id' was merged without a passed review." >&2
          rc=1
        fi
        product_doc_ok "$id" || rc=1
      done < <(git log --merges --format='%H %s' "$range" 2>/dev/null \
                | sed -n "s/^\\([0-9a-f]*\\) .*Merge branch 'feature\\/\\([^']*\\)'.*/\\1 \\2/p")
    fi
  done
  return "$rc"
}

cmd="${1:-}"
case "$cmd" in
  plan-validated)               plan_validated "${2:?story id required}" ;;
  ship-allowed)                 ship_allowed   "${2:?story or ticket id required}" "${3:-HEAD}" ;;
  rounds-ok)                    rounds_ok      "${2:?story/ticket id required}" ;;
  ready-ok)                     ready_ok       "${2:-}" ;;
  default-integration-branch)   integration_branch; printf '\n' ;;
  pre-commit)                   pre_commit ;;
  pre-push)                     pre_push ;;
  *)
    echo "usage: dm-gate {plan-validated <id>|ship-allowed <id> [commit]|rounds-ok <story/ticket>|ready-ok [story/ticket]|default-integration-branch|pre-commit|pre-push}" >&2
    exit 2
    ;;
esac
