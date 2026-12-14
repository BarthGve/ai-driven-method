---
description: Bootstrap the app repo — remote, next/main, Project board, wiki, VERSION. Use once, right after /dm-prd. Not for re-installing driven or onboarding existing code (/dm-continue).
allowed-tools:
  - Read
  - Bash
  - AskUserQuestion
---
# dm-init — Repo + board bootstrap

## Prerequisites (fail-closed)
- `docs/prd.md` must exist. Missing → STOP: "No PRD — run /dm-prd first."
- `gh` authenticated. Missing → STOP and ask the user to run `gh auth login`.

## Confirm with the user (AskUserQuestion, one at a time)
1. Create a GitHub remote? (yes / no — local-only with `--no-remote`)
2. Repository name (default: current directory basename)
3. Visibility: public / private (default private)
4. Owner: user or org login (default: authenticated `gh` user)
5. Project title (default: driven)

Nothing is created without confirmation.

## Actions
Run the mechanical bootstrap (post-install path):

```bash
bash .dm/lib/dm-init.sh run \
  --repo <name> \
  --owner <login> \
  --public|--private \
  --title <project-title> \
  [--no-remote] \
  --yes
```

If `.dm/lib/dm-init.sh` is missing, the method was not installed into this app — stop and point to `install.sh` (it must copy `src/lib` → `.dm/lib`).

The script is idempotent: existing remote / `next` / project / wiki / `VERSION` are detected and only gaps are filled. It also copies `.dm/lib/dm-gate.yml` to `.github/workflows/dm-gate.yml` (never over a local edit: it warns instead), turns GitHub Actions on, and makes the `gate` job a required status check on `main` and `next`, with `enforce_admins` on both. Commit the workflow file. The local hooks stay an early, free signal; the CI gate is the one that holds.

End with: what was created (remote URL, `next`, project, `.dm/config.json`, `VERSION`), then "Next: /dm-stories".
