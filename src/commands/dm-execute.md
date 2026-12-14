---
description: Implement one child ticket in TDD via the implementer subagent. Use when the plan is validated and the ticket is ready, or to fix a blocked review. Not for planning (/dm-plan) or a small presentation tweak (Quick Fix).
argument-hint: <story id> <ticket id>
allowed-tools:
  - Read
  - Glob
  - Agent
  - Bash
---
# dm-execute — Delegated ticket implementation

Target: $ARGUMENTS

## Execution contract (non-negotiable)
You MUST complete this command by delegating to the `implementer` subagent. You are FORBIDDEN from:
- Writing or modifying code yourself — you don't have the Write/Edit tools, on purpose.
- Starting without a validated plan and a child Issue that is ready (or already in progress).
- Running from the repository base directory.
- Creating or checking out the ticket branch in the repository base directory.
- Summarizing work the agent didn't actually do.

If you can't invoke the Agent tool, stop and report the error. Don't improvise.

## Workflow

### Step 1 — Prerequisites (fail-closed)
1. Resolve $ARGUMENTS to `<story-id>` and `<ticket-id>` (`s<number>-<slug>` and `t<number>-<slug>`) against docs/stories.md and docs/plans/<story-id>.md. Ambiguous → list matches, STOP.
2. Board gate (child only):
   ```bash
   bash .dm/lib/dm-board.sh require-ready <story-id>/<ticket-id>
   ```
   Exit non-zero → STOP: move the child to `ready` on the Project board first (parent US never uses `ready`).
3. Bounded fix loop: if `.worktrees/<story-id>/<ticket-id>` already exists (the review lives there; absent = first run, nothing to count), run from inside it `bash .dm-hooks/dm-gate.sh rounds-ok <story-id>/<ticket-id>` with the exact id. No `.dm-hooks/dm-gate.sh` (hooks not installed) → count yourself the `Ship allowed: no` lines of `docs/reviews/<story-id>/<ticket-id>.md` after its last `Arbitration: retry` line, and say so. 5 refused rounds or more → STOP without invoking the implementer and without touching the board (the ticket keeps its status; `/dm-ship` stays blocked by its gate). Report it and point to the review's "Stop diagnosis" section: the next move is the maintainer's arbitration, who appends `Arbitration: retry` to the review file to allow 5 more rounds.
4. Then mark in progress:
   ```bash
   bash .dm/lib/dm-board.sh status-set <story-id>/<ticket-id> "in progress"
   ```
5. Invoke `worktree-manager` for `.worktrees/<story-id>/<ticket-id>` on `feature/<story-id>/<ticket-id>` from **`next`**. Continue only after the absolute path and exact branch are confirmed.
6. From that worktree, read docs/plans/<story-id>.md. Frontmatter must contain `validated: yes`. Otherwise STOP.
7. Ticket dependencies in the plan that are not yet `test` or `shipped` → STOP and name them.
8. If the last `Ship allowed:` line of `docs/reviews/<story-id>/<ticket-id>.md` says `no`, this is a FIX run: the findings of that last round come first.

### Step 2 — Delegate
Invoke the Agent tool:
- subagent_type: implementer
- description: Implement ticket <story-id>/<ticket-id> in TDD
- working directory: the absolute ticket worktree path
- prompt: Implement ticket <ticket-id> of story <story-id> from docs/plans/<story-id>.md (only that ticket's tasks), following docs/architecture.md and AGENTS.md. Read docs/research/<story-id>.md when it exists. Strict TDD task by task. One single commit at the end of the ticket. Do not create a worktree or switch branches.
- On a FIX run, prepend: Fix every critical and major finding of the last round of docs/reviews/<story-id>/<ticket-id>.md first, test-first.

### Step 3 — Report
Summarize: tasks done, files touched, tests added, blockers. Stopped by the bounded fix loop → say so and end with "Stopped after 5 refused rounds. Next: the maintainer's arbitration (Stop diagnosis)." instead of the line below.

End with: "Implementation done. Next step: /dm-review <story-id> <ticket-id>"
