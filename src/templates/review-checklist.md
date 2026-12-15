# Review — Ticket <story-id>/<ticket-id>

> Fresh-context review. Each issue classified: critical / major / minor.
> Report path: `docs/reviews/<story-id>/<ticket-id>.md` — one round appended per `/dm-review`,
> earlier rounds never edited. Only the last round's verdict counts.

## Round <n> — <yyyy-mm-dd>

Diff reviewed: `git diff next...feature/<story-id>/<ticket-id>` at `<short sha>`

### Plan compliance
- [ ] The code does what the plan specifies, nothing more
- [ ] Run interdicts respected — each one checked and named

### Anti-hallucination
- [ ] No invented API/function/import (each one opened and verified)
- [ ] No plausible-but-wrong value or logic
- [ ] The code matches what it claims to do

### Evaluator (behavior, blind to the code)
- [ ] `### Evaluator` block present in this round: oracle played in full, scenarios per UI criterion, everything it started stopped
- [ ] `Evaluator verdict: fail` → `Ship allowed: no`

### Security
- [ ] Authorization story: case file in the Oracle, every profile has a refusal case, all cases played against the real rule (authz-matrix)
- [ ] Authorization story: four planted fault families each turned cases red, tree restored (`git diff --exit-code`)
- [ ] CI Semgrep and dependency audit read (PR checks): no blocking finding, every `nosemgrep` justified on its line
- [ ] No injection (SQL/command/template/shell) from untrusted input
- [ ] Authz next to the rule; no authz bypass
- [ ] No secrets in source, logs, or client bundles
- [ ] No IDOR (object access scoped by ownership)
- [ ] No XSS from unescaped user content
- [ ] No sensitive data in logs

### Factorization
- [ ] One business rule, one place (no duplicated rule or copied flow)
- [ ] No speculative abstraction; no unevolvable module introduced in this diff

### Rules compliance
- [ ] Repo conventions followed (AGENTS.md)
- [ ] No accepted ADR contradicted (docs/decisions/)
- [ ] Design system respected — components/tokens from docs/design-system.md, screen matches the intent of docs/designs/<id>.md (UI stories)

### Tests
- [ ] `full` check run by the reviewer through the witness, passing (hit or fresh run — say which)
- [ ] Assertions pin the acceptance criteria (no assertion-free tests)
- [ ] Bite proven by neutralization: <what was neutralized> → <N> tests red, restored (`git diff --exit-code` clean)
- [ ] Tests the ticket made redundant are named and removed — or their absence justified

### Regressions
- [ ] No impact on existing code paths

### Previous findings
<round 1: omit. Later rounds: each critical/major finding of the previous round — fixed / not fixed, with where>

### Findings
<one line per issue: severity — file — what's wrong>

### Not verified
<what this review could NOT check, and why: no browser, no database, no real third-party call.
 Name the concrete gestures a human should make — the screen to open, the button to click, the
 device to test on. A review that lists nothing here is claiming it saw everything.>

### Verdict
> At most 5 refused rounds: the 5th adds "Stop diagnosis". To retry after arbitration, the maintainer appends
> the line `Arbitration: retry` at the end of the file, alone, without `>` or backticks (this quote does not count).

Max severity: <critical | major | minor | none>
Ship allowed: <yes | no>
Tree reviewed: <output of `bash .dm/lib/dm-witness.sh --tree HEAD` in the ticket worktree>

