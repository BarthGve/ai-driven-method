---
name: tdd-skill
description: Test-first discipline for agentic implementation — focused tests per task, mutation as acceptance. Use when implementing a ticket. Not for reviewing someone else's diff (quality-bar).
---
# Agentic TDD

For each behavior-bearing task in the plan:
1. Write a failing test that describes the expected behavior.
2. Run it and watch it fail. Not optional: a test you never saw fail proves nothing.
3. Write the minimum code to make it pass.
4. Run the `focused` check (AGENTS.md, Checks) on the unit's test files — never the whole suite here. Refactor if needed, tests always green.
5. Tick the task's checkbox in the plan. No commit here.

Before the ticket commit, once: `bash .dm/lib/dm-witness.sh fast -- <fast command>`
then `bash .dm/lib/dm-witness.sh full -- <full command>`. Run it in the foreground with a
timeout long enough for the suite, never in the background followed by a fixed `sleep`: it
ends when it ends, not when a guessed delay runs out. Red → fix, rerun. No
`dm-witness.sh` in the worktree → run the commands directly and say so.
A `NOT stamped` warning means the check wrote files git sees: review and ship
would rerun it in full. Add the generated paths it names to `.gitignore` in
this ticket's commit, rerun until stamped, and declare it as a deviation. A
source file the check rewrote (formatter, snapshot) is a blocker to report.

A task that only changes copy, styling, spacing, responsive composition or
other presentation with no conditional behavior does not require a synthetic
unit test. Verify it with the focused lint/typecheck required by the project
and a browser or visual check at the affected viewport/theme. Record that
evidence before ticking the task.

Rules:
- No new business behavior, data contract, state transition, permission,
  validation or interaction without a test motivating it. Purely visual or
  copy-only production changes use visual verification instead of decorative
  component tests.
- Test behavior, not implementation: assert what the user gets, not which internal function got called.
- Minimal scope: YAGNI. Implement the task, nothing more.
- One commit per ticket, not per task, tests green at commit. It carries the code of that ticket's tasks and the plan file with those checkboxes ticked — the plan is the live progress tracker, never a commit trigger.

## Where the value is

Ranked, and the ranking is not negotiable:

1. **Business rules** — validation, permissions, the decisions that make the product refuse or accept. On every refusal assert BOTH that it was refused AND that nothing was written or read further down: a refusal that still reaches the data layer is a leak, not a refusal.
2. **Pure functions** — derivations, validators, orderings, parsers. Cheap, precise, they pin the invariants. Extract a rule into a pure function *so that* it can be tested this way.
3. **Persistence shape** — the queries actually emitted, and the constraints that carry a business rule.
4. **Screens** — conditional behavior and user interactions: what is refused,
   what changes state, where an action navigates, and whether a meaningful
   empty/error state replaces misleading data. Never test markup, CSS classes,
   breakpoint utility names or static inventory.

### Frontend test decision

Add a component or browser test only when at least one answer is yes:

- Does user interaction produce an outcome that can silently regress?
- Does conditional rendering distinguish materially different states?
- Does an accessible name, role or focus behavior enable the action?
- Does the component transform domain data into a decision the user relies on?

Otherwise use visual verification. A label deserves an assertion only when it
is itself a contract: an accessible control name, a status distinction, a
legal/safety warning or a refusal reason. Ordinary headings, helper copy and
translated wording do not each need their own component test.

## Where it is proven is not a free choice

**Anything shared is proven once at itself, and once at its callers that it is applied.**

- A rule is proven beside the rule. Tests at the edges routinely replace the layer underneath with a double: the real rule never runs, so the test proves the plumbing and nothing about the rule. Never accept "the endpoint is tested, therefore the rule is tested" — one edge test for the plumbing is enough.
- The actors a rule distinguishes are enumerated **once, at the rule**. For a permission rule that enumeration is the story's case file, played exhaustively (skill authz-matrix). Each caller gets a single refusal witness, proof that the rule is invoked at all — never a re-enumeration. A matrix repeated at N callers multiplies the suite by N and exercises the same decision through a different door.

## The cost the suite pays

Runtime is dominated by **per-file** cost — environment setup and module loading — not by the number of assertions. Measure it once on the project before optimising anything.

- **One test file per unit under test, never one per behavior.** Adding a case to an existing file is nearly free; creating a file is not. Caught yourself opening a second file for the same unit? Add a group inside the first.
- **Max two new test files per ticket.** Beyond that, fold the cases in. If a ticket genuinely needs more, say so in your report with the reason — it signals the ticket is too big, like a plan growing past ten tasks.
- **The heavy environment only where it is needed.** A file that never renders anything runs in the light one.

## The acceptance criterion is the mutation, not the count

On a ticket PR the CI also runs the `mutation` check (AGENTS.md) on the files you changed and fails under the project's minimum score, listing the survivors. That measures; it does not replace the neutralization below, which you still do and report. A surviving mutant on a business rule is a **major** review finding: write the test that kills it.

Once, after the ticket's last task and before the `full` check (not after each task: every
focused run costs, and the review's evaluator and the CI mutate again): for each
business rule the ticket protects, **neutralize the invariant and watch the right test go red.** Remove the guard, invert the
condition, return early — then run the `focused` check on the unit's test files
and on its callers' when a refusal witness lives there. Do not invent a mutation for a visual-only
task; record its browser/visual evidence instead.

- Nothing goes red → the test is decorative. Delete it and write the one that bites, or state in your report that this behavior is untested.
- The wrong test goes red → the coverage is accidental. Move the assertion to where the rule lives.

Restore the mutation immediately, and name in your summary which mutations you
ran and how many tests each turned red. A behavior-bearing ticket that cannot
name a single biting mutation has not been tested, whatever its test count
says. A presentation-only task reports visual evidence instead.

## Do not write these

- **Inventory tests** freezing a list against a literal copy of itself. Red on every legitimate addition, blind to every defect.
- **Mock echo**: asserting a double was called with what the test just handed it. That tests the double.
- **Snapshots of markup**, and any assertion on class names or structure.
- **Responsive-by-class tests** such as asserting `sm:hidden`, `md:flex` or a
  Tailwind token. Verify the rendered viewport in a browser instead.
- **Static-copy tests** whose only failure is a harmless wording change. Test
  copy only when the words carry an accessibility, status, refusal, legal or
  safety contract.
- **Prop echo tests** that prove a component prints the literal value the test
  just passed without any branching or transformation.
- **Substring coverage** of documentation or registries: a name contained in a longer one is "covered" by it, and the guarantee is an illusion.
- **A test written to raise a coverage number.** This method sets no coverage target, deliberately: that metric manufactures suites that are large, slow and blind.

## When it goes wrong

- No known test command → discover it from `package.json` scripts, `pyproject.toml` / `pytest.ini`, `Makefile` or CI config. Never invent a runner.
- The new test passes immediately → it doesn't test the new behavior. Rewrite the test, not the code.
- The tests can't run → stop and report. Never "skip testing just this once".
- A review finding keeps coming back → report it as a blocker. Fixes after review are bounded at 5 refused rounds per ticket (`dm-gate.sh rounds-ok`), then the maintainer arbitrates.
- The test is flaky → fix the flakiness first; a flaky test guards nothing.
- The behavior is only reachable through a replaced boundary → push the rule down into a unit you can test directly, and test it there.
