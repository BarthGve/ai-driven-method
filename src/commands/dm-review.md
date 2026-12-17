---
description: Review one child ticket in a fresh-context subagent and append a review round — the gate before Ship. Use after /dm-execute. Not for reviewing the story breakdown (/dm-stories-review) or fixing code.
argument-hint: <story id> <ticket id>
allowed-tools:
  - Read
  - Grep
  - Agent
  - Write
  - Bash
---
# dm-review — Delegated ticket review + gate

Target: $ARGUMENTS

## Execution contract (non-negotiable)
You MUST complete this command by delegating to the `reviewer` subagent (fresh context), then to the `evaluator` subagent (behavior, blind to the code). You are FORBIDDEN from:
- Judging the code yourself: you are probably the context that produced it.
- Modifying source code. Your only write right is the report `docs/reviews/<story-id>/<ticket-id>.md`.
- Unblocking Ship if a critical or major issue is reported.

If you can't invoke the Agent tool, stop and report the error. Don't improvise.

## Workflow

### Step 1 — Delegate
Resolve $ARGUMENTS to `<story-id>` and `<ticket-id>`.
Board gate (child only), same as execute:
```bash
bash .dm/lib/dm-board.sh require-ready <story-id>/<ticket-id>
```
Exit non-zero → STOP: move the child to `ready` on the Project board first (parent US never uses `ready`).
Locate `.worktrees/<story-id>/<ticket-id>`, verify branch `feature/<story-id>/<ticket-id>`, and use that absolute worktree. Missing → STOP.
Invoke the Agent tool:
- subagent_type: reviewer
- description: Anti-hallucination review of <story-id>/<ticket-id>
- working directory: the absolute ticket worktree
- prompt: Review ticket <ticket-id> of story <story-id> (diff `git diff next...feature/<story-id>/<ticket-id>`). Fill templates/review-checklist.md; check design-system conformity when the ticket has UI and design docs exist.

### Step 1b — Evaluate (behavior, blind)
In the same message as the reviewer's call (both run in parallel: neither needs the other), invoke the Agent tool again:
- subagent_type: evaluator
- description: Behavior check of <story-id>/<ticket-id>
- working directory: the same absolute ticket worktree
- prompt: ONLY the story id and ticket id, the story's acceptance criteria (from the plan's `## Target story`), the file list of the plan's `## Oracle`, and the `## Checks` table of AGENTS.md. Never the diff, the implementer's report or the reviewer's round: the evaluator judges what the ticket does, not what you or the reviewer think of it.
It returns an `### Evaluator` block ending with `Evaluator verdict: pass` or `Evaluator verdict: fail`. No block or no verdict line → treat it as `fail`.

### Step 2 — Report
Append the reviewer's round to `docs/reviews/<story-id>/<ticket-id>.md`, after any earlier round, never rewriting one, with the evaluator's `### Evaluator` block inside that round, before its verdict lines. `Evaluator verdict: fail` forces `Ship allowed: no` (and at least `Max severity: major`) whatever the reviewer concluded: it is a refused round and counts toward the bounded fix loop like any other. The file MUST end with `Max severity: …`, `Ship allowed: yes` or `Ship allowed: no`, then `Tree reviewed: <key>` where `<key>` is the output of `bash .dm/lib/dm-witness.sh --tree HEAD` run in the ticket worktree: the gates read the last verdict and open only for the content it judged, so a commit added after this round needs a new review (review and plan files left aside). If `bash .dm/lib/dm-witness.sh --tree` differs from `--tree HEAD`, the worktree holds uncommitted code the verdict would not cover: write no verdict, STOP and have the ticket committed first.

### Step 3 — Gate (fail-closed)
- Evaluator fail → "Ship blocked by the evaluator: <the KO lines>." Fix via /dm-execute (fix mode), then rerun /dm-review.
- CRITICAL or MAJOR → "Ship blocked. Fix via /dm-execute <story-id> <ticket-id> (fix mode), then rerun /dm-review …"
- Otherwise → "Review passed. Next step: /dm-ship <story-id> <ticket-id>"
