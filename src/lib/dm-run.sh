#!/usr/bin/env bash
# dm-run — run one `ready` ticket unattended, on the maintainer's machine:
#   /dm-execute → /dm-review (→ /dm-execute fix mode → /dm-review, bounded by dm-gate rounds-ok) → /dm-ship.
# /dm-ship stays in the project's ship strategy: manual by default, so the run ends on an open PR, never a merge.
#
# Usage: bash .dm/lib/dm-run.sh <story-id>/<ticket-id>
# Env:
#   DM_RUN_BUDGET_USD  dollar cap for the whole ticket, all sessions together (default 15). It caps dollars, as
#                      `claude --max-budget-usd` does, not tokens. Exhausted → stop, like the bounded fix loop.
#                      On a Claude subscription nothing is billed: the amount is the pay-as-you-go estimate, and
#                      the cap keeps a looping session from eating the plan's usage limits.
#   DM_RUN_MIN_STEP_USD  a session is not started with less than this left (default 1): it would stop mid-step.
#   DM_RUN_LOG_DIR     where session logs go (default ~/.dm-runs/<repo>): outside the repo, never committed —
#                      a stream-json log can hold whatever the session read.
#   DM_RUN_MODEL       optional --model.   CLAUDE_BIN  the CLI to run (default claude; tests use a fake).
#   DM_RUN_SHIP_MODEL  --model of the mechanical /dm-ship step (default sonnet; empty = DM_RUN_MODEL).
# Each session's id is attached to the ticket's head commit as a local git note (ref dm-runs), so a commit
# leads back to its log: `git notes --ref=dm-runs show <commit>`.
# Exit: 0 PR opened · 1 not ready / gate refused · 2 usage · 3 budget exhausted · 4 fix loop exhausted.
set -euo pipefail
# Amounts are passed to claude as numbers: never a locale decimal comma (fr_FR prints 5,0000).
export LC_ALL=C
# Identity (s13b, decided 15/12/2026): the maintainer's own logged-in `claude` CLI, on the maintainer's machine.
# This script never reads, writes or passes a credential, and refuses to run in CI.
if [ -n "${CI:-}" ] || [ -n "${GITHUB_ACTIONS:-}" ]; then
  echo "dm-run: runs on the maintainer's machine only (s13b), not in CI" >&2; exit 2
fi

key="${1:-}"
case "$key" in
  ""|*[!A-Za-z0-9._/-]*|*..*|/*|*/|*/*/*) echo "usage: dm-run.sh <story-id>/<ticket-id>" >&2; exit 2 ;;
  */*) ;;
  *) echo "usage: dm-run.sh <story-id>/<ticket-id>" >&2; exit 2 ;;
esac
story="${key%%/*}"; ticket="${key#*/}"
CLAUDE="${CLAUDE_BIN:-claude}"
budget="${DM_RUN_BUDGET_USD:-15}"
min_step="${DM_RUN_MIN_STEP_USD:-1}"
case "$budget" in ""|*[!0-9.]*|*.*.*) echo "dm-run: DM_RUN_BUDGET_USD must be a positive number" >&2; exit 2 ;; esac

root="$(git rev-parse --show-toplevel)"; cd "$root"
wt="$root/.worktrees/$story/$ticket"
logdir="${DM_RUN_LOG_DIR:-$HOME/.dm-runs/$(basename "$root")}/$story/$ticket/$(date -u +%Y%m%dT%H%M%SZ)"
mkdir -p "$logdir"; chmod 700 "$logdir"
report="$logdir/report.md"
# Pin the gate before any session runs: a session could rewrite the copy in its worktree or in the repo.
# Limits: the review file and dm-witness.sh (which the gate resolves from the worktree) stay writable by the
# sessions. This local verdict only decides whether to call /dm-ship; the authority is the server gate (s01),
# which runs the base branch's copy, and the human merge.
gate="$logdir/dm-gate.sh"; cp "$root/.dm/lib/dm-gate.sh" "$gate"; chmod 500 "$gate"

# Preflight the CLI before any session: an old `claude` (no dontAsk mode) would fail every step, and each
# failed step would count its whole cap as spent.
if ! "$CLAUDE" --help 2>/dev/null | grep -q dontAsk; then
  echo "dm-run: '$CLAUDE' ($(command -v "$CLAUDE" || echo "not found")) has no --permission-mode dontAsk: update Claude Code (or set CLAUDE_BIN)" >&2
  exit 2
fi
# The product page gates /dm-ship: missing, the whole run would be spent before ship refuses.
if [ ! -f "docs/product/$story.md" ] && ! git cat-file -e "origin/next:docs/product/$story.md" 2>/dev/null; then
  echo "dm-run: docs/product/$story.md is missing (here and on origin/next): run /dm-docs $story first" >&2
  exit 1
fi
bash .dm/lib/dm-board.sh require-ready "$key" || { echo "dm-run: $key is not 'ready' on the board" >&2; exit 1; }

spent=0
left() { awk -v b="$budget" -v s="$spent" 'BEGIN { l = b - s; if (l <= 0) print 0; else printf "%.4f", l }'; }

# step <name> <prompt>: one non-interactive session, capped by what is left of the budget.
# One sanitizer for every session-made text printed to the terminal: C0, DEL and C1 (U+0080–U+009F) become "?".
clean() { node -e 'process.stdout.write(require("fs").readFileSync(0, "utf8").split("\n")[0].replace(/[\x00-\x1f\x7f-\x9f]/g, "?").slice(0, 200))'; }

step() {
  local name="$1" prompt="$2" id log cost cap model="${DM_RUN_MODEL:-}" t0
  cap="$(left)"
  awk -v c="$cap" -v m="$min_step" 'BEGIN { exit !(c < m) }' && finish 3 "budget exhausted (\$$spent of \$$budget spent, \$$cap left is under \$$min_step, before $name)"
  [ "$name" = ship ] && model="${DM_RUN_SHIP_MODEL-sonnet}"
  [ -z "$model" ] && model="${DM_RUN_MODEL:-}"
  t0=$SECONDS
  echo "dm-run: $(date +%H:%M) $name started (cap \$$cap)" >&2
  id="$(node -e 'console.log(crypto.randomUUID())')"
  log="$logdir/$name-$id.jsonl"
  # dontAsk: anything the project's permission rules do not allow is refused, never prompted.
  # Never bypassPermissions / --dangerously-skip-permissions.
  "$CLAUDE" -p "$prompt" --session-id "$id" --permission-mode dontAsk --max-budget-usd "$cap" \
    --output-format stream-json --verbose ${model:+--model "$model"} > "$log" 2>> "$logdir/stderr.log" || true
  cost="$(node -e '
    const lines = require("fs").readFileSync(process.argv[1], "utf8").trim().split("\n").reverse();
    for (const l of lines) { try { const e = JSON.parse(l); if (e.type === "result") { console.log(+e.total_cost_usd || 0); process.exit(0); } } catch {} }
    console.log("none");' "$log")"
  # No result line (crash, kill, refused option): fail closed, count the whole cap as spent, and stop.
  local nores=""
  [ "$cost" = none ] && { cost="$cap"; nores=1; }
  spent="$(awk -v s="$spent" -v c="$cost" 'BEGIN { printf "%.4f", s + c }')"
  printf '%s\t%s\t%s\n' "$name" "$id" "$cost" >> "$logdir/sessions.tsv"
  echo "dm-run: $(date +%H:%M) $name done in $(( (SECONDS - t0) / 60 )) min (\$$cost)" >&2
  if [ -d "$wt" ]; then
    git -C "$wt" notes --ref=dm-runs append -m "Session: $id ($name) log: $log" HEAD 2>/dev/null || true
  fi
  # A session that ended in error (not logged in, API error, budget cap) did not do its step: stop here.
  local err
  err="$(node -e '
    const lines = require("fs").readFileSync(process.argv[1], "utf8").trim().split("\n").reverse();
    for (const l of lines) { try { const e = JSON.parse(l); if (e.type === "result") { if (e.is_error) console.log(String(e.result || e.subtype).split("\n")[0].replace(/[\x00-\x1f\x7f-\x9f]/g, "?").slice(0, 200)); process.exit(0); } } catch {} }' "$log")"
  [ -n "$err" ] && finish 1 "session $name failed: $err"
  [ -n "$nores" ] && finish 1 "session $name gave no result: $(tail -n 1 "$logdir/stderr.log" 2>/dev/null | clean)"
  return 0
}

finish() {
  local code="$1" msg="$2" pr=""
  pr="$(gh pr view "feature/$story/$ticket" --json url --jq .url 2>/dev/null || true)"
  {
    echo "# dm-run $key"
    echo "Result: $msg"
    echo "Spent: \$$spent of \$$budget"
    echo "PR: ${pr:-none}"
    echo "Sessions (step, id, cost):"
    cat "$logdir/sessions.tsv" 2>/dev/null || true
  } > "$report"
  cat "$report"
  exit "$code"
}

step execute "/dm-execute $story $ticket"
while :; do
  step review "/dm-review $story $ticket"
  [ -d "$wt" ] || finish 1 "no ticket worktree after /dm-execute ($wt)"
  if (cd "$wt" && bash "$gate" ship-allowed "$key" >/dev/null 2>&1); then break; fi
  (cd "$wt" && bash "$gate" rounds-ok "$key") || finish 4 "fix loop exhausted: maintainer arbitration needed (docs/reviews/$key.md)"
  step fix "/dm-execute $story $ticket"
done
step ship "/dm-ship $story $ticket"
# /dm-ship can stop on its own gates (missing product page…) and still end "successfully": only a PR is shipped.
gh pr view "feature/$story/$ticket" --json url >/dev/null 2>&1 || finish 1 "ship step opened no PR: see its session log"
if [ "$(gh pr view "feature/$story/$ticket" --json state -q .state 2>/dev/null)" = MERGED ]; then finish 0 "shipped and merged"; fi
finish 0 "shipped (PR open: merge stays manual)"
