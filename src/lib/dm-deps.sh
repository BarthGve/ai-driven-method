#!/usr/bin/env bash
# dm-deps — check the dependencies a branch adds (exists, first release ≥ N days old, source repository).
# Usage: bash .dm/lib/dm-deps.sh [--base <rev>] [--min-age <days>] [--staged]   (details in dm-deps.mjs)
set -euo pipefail
exec node "$(CDPATH= cd -- "$(dirname "${BASH_SOURCE[0]}")" && pwd)/dm-deps.mjs" "$@"
