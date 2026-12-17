#!/usr/bin/env bash
# dm-run-story — run every ticket of one story with dm-run, independent tickets in parallel.
# Reads `docs/plans/<story-id>.md` (`### tNN-…` headings and their `- **depends on:**` line) and runs, wave
# after wave, every ticket whose dependencies are delivered, at most DM_RUN_PARALLEL at a time (default 2).
# A ticket already in `test` or `shipped` on the board is delivered; one that fails stops its dependents.
# Between waves the local `next` is brought up to origin/next (fast-forward only): /dm-execute branches from it.
#
# Usage: bash .dm/lib/dm-run-story.sh <story-id>
# Env: DM_RUN_PARALLEL, plus everything dm-run.sh reads (DM_RUN_BUDGET_USD is per ticket).
# Output: one log per ticket in ~/.dm-runs/<repo>/<story-id>/ (DM_RUN_LOG_DIR), a summary line per ticket.
# Exit: 0 every ticket delivered · 1 a ticket failed or was skipped · 2 usage.
# ponytail: waves, not a job pool (macOS bash 3.2 has no `wait -n`); a slow ticket holds its wave.
set -euo pipefail
set -f  # ids are split unquoted: no pathname expansion of a `*` or `?` read from the plan
export LC_ALL=C

story="${1:-}"
case "$story" in ""|*[!A-Za-z0-9._-]*|.*) echo "usage: dm-run-story.sh <story-id>" >&2; exit 2 ;; esac
root="$(git rev-parse --show-toplevel)"; cd "$root"
plan="docs/plans/$story.md"
[ -f "$plan" ] || { echo "dm-run-story: $plan not found" >&2; exit 2; }
parallel="${DM_RUN_PARALLEL:-2}"
case "$parallel" in ""|*[!0-9]*|0) echo "dm-run-story: DM_RUN_PARALLEL must be a positive integer" >&2; exit 2 ;; esac
logdir="${DM_RUN_LOG_DIR:-$HOME/.dm-runs/$(basename "$root")}/$story"; mkdir -p "$logdir"

# "<ticket> <dep> <dep>…" per line, from the plan.
deps="$(awk '
  /^### t[0-9]+-/ { if (t != "") print t, d; t = $2; d = ""; next }
  t != "" && /^- \*\*depends on:\*\*/ { sub(/^- \*\*depends on:\*\*[ ]*/, ""); gsub(/[`,]/, " "); if ($0 !~ /^none/) d = $0 }
  END { if (t != "") print t, d }' "$plan")"
[ -n "$deps" ] || { echo "dm-run-story: no ### tNN- ticket in $plan" >&2; exit 2; }
# Ids come from a file the sessions can edit: each one names a log file, a board key and a dm-run argument.
for id in $deps; do
  case "$id" in t[0-9]*-*) ;; *) echo "dm-run-story: bad ticket id '$id' in $plan" >&2; exit 2 ;; esac
  case "$id" in *[!A-Za-z0-9._-]*|*..*) echo "dm-run-story: bad ticket id '$id' in $plan" >&2; exit 2 ;; esac
done

state="$logdir/.state"; : > "$state"           # "<ticket> <ok|failed|skipped>"
result() { awk -v t="$1" '$1 == t { print $2 }' "$state" | tail -n 1; }
delivered() {
  [ "$(result "$1")" = ok ] && return 0
  case "$(bash .dm/lib/dm-board.sh status-get "$story/$1" 2>/dev/null)" in test|shipped) return 0 ;; esac
  return 1
}
sync_next() {
  git fetch -q origin next 2>/dev/null || return 0
  if [ "$(git branch --show-current)" = next ]; then git merge -q --ff-only origin/next 2>/dev/null || true
  else git fetch -q origin next:next 2>/dev/null || true; fi
}

while :; do
  wave=""; pending=0
  while read -r t d; do
    [ -n "$(result "$t")" ] && continue
    delivered "$t" && { echo "$t ok" >> "$state"; echo "dm-run-story: $t already delivered" >&2; continue; }
    pending=1; blocked=""; ready=1
    for x in $d; do
      case "$(result "$x")" in failed|skipped) blocked="$x" ;; esac
      delivered "$x" || ready=0
    done
    if [ -n "$blocked" ]; then echo "$t skipped" >> "$state"; echo "dm-run-story: $t skipped ($blocked did not deliver)" >&2
    elif [ "$ready" = 1 ] && [ "$(echo "$wave" | wc -w)" -lt "$parallel" ]; then wave="$wave $t"; fi
  done <<< "$deps"
  [ "$pending" = 0 ] && break
  if [ -z "$wave" ]; then  # nothing runs and nothing can start: the rest never will
    [ -z "$(awk '$2 != "ok"' "$state")" ] && echo "dm-run-story: no ticket can start (dependency cycle or unknown id in $plan)" >&2
    while read -r t _; do if [ -z "$(result "$t")" ]; then echo "$t skipped" >> "$state"; fi; done <<< "$deps"
    break
  fi
  sync_next
  pids=""
  for t in $wave; do
    echo "dm-run-story: $(date +%H:%M) $t started" >&2
    ( if bash .dm/lib/dm-run.sh "$story/$t" > "$logdir/$t.log" 2>&1; then echo "$t ok"; else echo "$t failed"; fi ) >> "$state" &
    pids="$pids $!"
  done
  for p in $pids; do wait "$p" || true; done
  for t in $wave; do echo "dm-run-story: $(date +%H:%M) $t $(result "$t") (log: $logdir/$t.log)" >&2; done
done

echo "# dm-run-story $story"
while read -r t _; do echo "$t	$(result "$t")"; done <<< "$deps"
[ -z "$(awk '$2 != "ok"' "$state")" ]
