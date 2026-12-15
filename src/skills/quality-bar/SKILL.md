---
name: quality-bar
description: Security, factorization, maintainability, anti-hallucination and severity thresholds; blocks ship on critical or major. Use when implementing or reviewing a ticket. Not for reviewing stories (stories-review).
---
# Quality bar

Quality is how the plan is implemented, not extra features. Preloaded in `implementer` and `reviewer`.

## Anti-hallucination (do it, don't skim)

An agent produces plausible code. Plausible ≠ correct. Hunt the gap:

1. Run the `full` check yourself through the witness (`bash .dm/lib/dm-witness.sh full -- <full command>`, AGENTS.md Checks). A summary claiming "tests pass" is a claim; a witness hit is the script's proof that this exact content already passed — report it as such. A `NOT stamped` warning is a minor finding naming the paths: every later phase pays the full suite again.
2. For every import, function call, API and config key in the diff: open the target and verify it exists — exact name, exact signature, exact location. Invented references are the #1 agent failure. Dependencies too: a `dm-deps` failure is **critical** (invented, too recent or unreachable package); a dependency the plan does not name and justify is **major** (drift), even if `dm-deps` passes.
3. Diff vs plan, task by task: every plan task present? anything in the diff the plan never asked for? Drift in either direction is a finding.
4. Read the tests like production code. Flag tests whose only contract is a CSS class, DOM structure, ordinary static label, prop echo or component inventory: they increase cost without protecting behavior. Then PROVE the valuable tests bite. Pick the one or two invariants the story turns on (a guard, predicate, state transition or query clause) and neutralize them: invert the condition, return the opposite constant, drop the clause. Run the `focused` check on the files that test that invariant (the full suite only when you cannot tell which files cover it), COUNT the red tests, then restore and prove the tree is clean (`git diff --exit-code` on the file) before writing a line of report. Report what you neutralized and how many tests went red. Zero red on a neutralized invariant means it is untested, whatever the suite's total says — that is a finding, not a detail. Presentation-only changes need browser evidence, not a forced mutation. An assertion-free test is a hallucinated safety net; an unrestored mutation is a worse defect than the one you were hunting.
5. Hunt plausible-but-wrong logic: values that look right (defaults, formats, status codes, edge conditions) but were never checked against reality.
6. Regressions: what else uses the touched code paths? Open it.
7. Mutation report (CI, ticket PRs): read the survivors the `mutation` check lists. A surviving mutant on a business rule (a guard, predicate, state transition, query clause) is **major**; a survivor in logging or formatting is at most minor. The manual neutralization of step 4 stays mandatory.

## Security (OWASP on the diff)

Tools first: on a PR, the CI gate runs Semgrep with the driven rules (`.dm/lib/dm-semgrep.yml`: HTML sinks, `eval`, SQL and shell built from values) on what the PR adds, and the dependency audit. Read their report in the PR checks instead of redoing that analysis by hand; a blocking Semgrep finding or a failed audit is a **critical** finding, and a `nosemgrep` without a convincing reason on its line is one too. Your own reading covers what the tools cannot see: authz, IDOR, secrets in logs, injection through paths they do not model.

On every behavior-bearing change, check:

- **Injection** — untrusted input reaching SQL/commands/templates/shell without validation or parameterization.
- **Authz** — permission checks next to the rule; no missing or bypassable authorization. A story that touches authorization without a played case matrix (skill authz-matrix: the plan's case file, every case played against the real rule, refusals asserting nothing written or read) is **critical**; so is a profile with no refusal case, the matrix played against a double of the rule, or a planted fault family (allow all, deny all, inverted condition, ownership removed) that the matrix does not detect.
- **Secrets** — no credentials, tokens, or keys in source, logs, or client bundles.
- **IDOR** — object access gated by ownership/scope, not by guessing an id.
- **XSS** — unescaped user content in HTML/attributes/URLs.
- **Sensitive logs** — no PII, secrets, or full payloads in logs.

## Factorization

- **One rule, one place** — a business rule lives once; callers invoke it, they do not re-encode it.
- Reuse research/plan anchor points; do not copy-paste an existing flow under a new name.
- Duplicate rule, duplicated flow, or rule in the wrong layer is a finding.

## Maintainability

- Small units, clear names, no dead code.
- **No speculative abstraction** — extract when the second real use arrives, not "just in case".
- Flag god functions, unjustified coupling, lying comments, and modules that cannot evolve without a rewrite.

## Tests (bite)

- Behavior-bearing work needs a test that bites (see anti-hallucination step 4).
- Decorative or duplicated tests are findings; prefer deleting them to keeping a fictional safety net.

## UI

- Design-system components and tokens only.
- Component/token/color outside the system is drift (major by default; critical if it breaks product visual coherence).

## Severity scale

Report lines (exact):

```
Max severity: <critical|major|minor|none>
Ship allowed: <yes|no>
```

- **critical** → `Ship allowed: no` — security hole, data leak, authz bypass, invented API, untested or duplicated business rule, behavior regression.
- **major** → `Ship allowed: no` — copy-paste of an existing flow, unevolvable module, plan ignored, design-system break of visual coherence (when the defect is in this diff).
- **minor** → ship allowed — style, naming, small cleanup.

**A single critical or major = `Ship allowed: no`.** Fix via `/dm-execute` (fix mode), then a new `/dm-review`.
