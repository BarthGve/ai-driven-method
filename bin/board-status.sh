#!/usr/bin/env bash
# board-status — move one issue of this repo on its GitHub board (BarthGve project 26).
# Maintainer tooling for the method repo itself, not shipped to projects (that is .dm/lib/dm-board.sh).
# Usage: bin/board-status.sh <issue number> <backlog|ready|in progress|review|done>
set -euo pipefail

OWNER=BarthGve
PROJECT=26
REPO=BarthGve/ai-driven-method

issue="${1:-}"; status="${2:-}"
case "$issue" in ''|*[!0-9]*) echo "usage: bin/board-status.sh <issue number> <status>" >&2; exit 2 ;; esac
case "$status" in backlog|ready|"in progress"|review|done) ;; *)
  echo "board-status: status must be one of: backlog, ready, in progress, review, done" >&2; exit 2 ;; esac

project_id="$(gh project view "$PROJECT" --owner "$OWNER" --format json --jq .id)"
read -r field_id option_id < <(gh project field-list "$PROJECT" --owner "$OWNER" --format json \
  --jq ".fields[] | select(.name == \"Status\") | \"\(.id) \(.options[] | select(.name == \"$status\") | .id)\"")
item_id="$(gh project item-list "$PROJECT" --owner "$OWNER" --limit 500 --format json \
  --jq ".items[] | select(.content.number == $issue and .content.repository == \"$REPO\") | .id")"

[ -n "$item_id" ] || { echo "board-status: issue #$issue is not on project $PROJECT" >&2; exit 1; }
[ -n "${option_id:-}" ] || { echo "board-status: no '$status' option on the Status field" >&2; exit 1; }

gh project item-edit --id "$item_id" --project-id "$project_id" --field-id "$field_id" --single-select-option-id "$option_id" >/dev/null
echo "board-status: #$issue → $status"
