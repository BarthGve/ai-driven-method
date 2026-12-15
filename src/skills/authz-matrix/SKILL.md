---
name: authz-matrix
description: Expected access rights as a declarative case file (authz-cases.json) played exhaustively against the real authorization layer. Use when a story or ticket touches permissions, roles, ownership or row/column access — planning, implementing or reviewing it. Not for authentication (login, sessions, tokens).
---
# Authorization matrix

A permission rule is judged by every case it must decide, not by a sample. The expected rights live in one
declarative file, `tests/authz-cases.json` (or `tests/authz-cases-<area>.json`), written at `/dm-plan` and
sealed as part of the story's oracle. The test suite plays **every** case against the **real** rule.

## The case file (format from the Grist projects' `cas_droits.json`)

JSON, no comments: this section is its notice. Starting point: `templates/authz-cases.json`.

- `base`: seed rows per resource (`{ "<table>": [ { …row } ] }`), loaded into the real store (test database,
  fixture document) before the cases run.
- `profils`: each test actor and what identifies it to the rule (`id`, `role`, email, group… — whatever the
  rule reads). Include an anonymous / unauthenticated profile when the app has one.
- `cas`: one object per decision.
  - `nom`: a sentence a reviewer reads (`"owner cannot read another owner's project (IDOR)"`).
  - `profil`: a key of `profils`.
  - `table`: the resource (table, collection, endpoint family).
  - `droits`: the actions, letters of `CRUD` (C create, R read, U update, D delete).
  - `attendu`: `true` = every listed action is allowed, `false` = every listed action is refused.
  - optional `ligne`: the id of the targeted row (its scope); without it the case is about the resource as a
    whole (list, create).
  - optional `colonne`: a column-level rule.
  - optional `apres.valeurs`: the values written (create or update), when the rule depends on them.

Rules of the file:
- **Every profile has at least one refusal case** (`attendu: false`), and every owned resource has a
  cross-owner case (the IDOR line). A profile with only `true` cases proves nothing about what it cannot do.
- The actors are enumerated **once, here** (tdd-skill: "enumerated once, at the rule"). Callers of the rule get a
  single refusal witness each, not a copy of the matrix.
- Never edit the file to make the suite pass: it is an oracle (`/dm-plan` seals it). A wrong case is a blocker for
  the maintainer, who revalidates the plan.

## The test that plays it

One parameterized test, generated from the file, against the real rule: the middleware, policy, service guard or
database policy (RLS) the app runs in production. **Never a double of the rule**: a mock that returns the
expected answer replays the file against itself.

For each case and each letter of `droits`:
1. Load `base` into a fresh store; act as `profil`.
2. Perform the action through the same entry point production uses (HTTP route, service call, SQL as that role).
3. `attendu: true` → the action succeeds and its effect is visible (row created, updated, deleted, or returned).
4. `attendu: false` → the action is refused **and nothing was written or read further down** (tdd-skill): the row
   is unchanged, no row was created, the response carries no data of the target. A refusal that still reaches the
   data layer is a leak, not a refusal.
5. Name each generated test after `nom` + the letter, so a red test reads as the broken right.

Shape (adapt to the stack; the loop is the point):

```js
import cases from "./authz-cases.json" with { type: "json" };
for (const c of cases.cas) for (const action of c.droits) {
  test(`${c.nom} [${action}]`, async () => {
    const store = await seed(cases.base);
    const before = await store.snapshot(c.table);
    const result = await act(store, cases.profils[c.profil], c.table, action, c);
    if (c.attendu) assert.ok(result.allowed);
    else {
      assert.equal(result.allowed, false);
      assert.deepEqual(await store.snapshot(c.table), before); // nothing written
      assert.equal(result.data, undefined);                    // nothing read
    }
  });
}
```

`seed`, `act` and `snapshot` are thin adapters to the project's real stack, written once per project (the
"executor"). They contain no permission logic: if one needs an `if` on a role, that `if` belongs in the rule.

## Planted faults: the matrix must catch them

A matrix that stays green on a broken rule is an empty proof. Plant four families of faults in the story's
rule, one at a time, run the matrix after each, and count the red cases:

| Family | Plant | Must turn red |
| --- | --- | --- |
| allow all | the rule returns "allowed" for everyone | every `attendu: false` case |
| deny all | the rule returns "refused" for everyone | every `attendu: true` case |
| inverted condition | negate the role or state test the rule turns on (`===` → `!==`, `if (x)` → `if (!x)`) | the cases that test distinguishes |
| ownership removed (IDOR) | drop the owner/tenant clause (`where owner = me`, `row.owner === user.id`) | every cross-owner case |

Procedure (reviewer, and the implementer before calling the ticket done):
1. Plant one fault in the real rule, nowhere else.
2. Run the matrix test only (`focused` check on its file). Count red cases.
3. Restore, then prove the tree is clean: `git diff --exit-code -- <rule file>`. Never write the report with a
   fault still planted.
4. Report a line per family: the plant, the number of red cases. Zero red → that family is undetected: a
   **critical** finding (the matrix lacks the case that would catch it; the fix is a new case, through the
   maintainer, since the file is sealed).

In CI (s09, the `mutation` check): the rule's files are among `$DM_MUTATE_FILES` whenever the ticket changes them,
and the usual mutators cover these families: Stryker's `BooleanLiteral` and `ConditionalExpression` (allow all,
deny all), `EqualityOperator` and `UnaryOperator` (inverted condition), `LogicalOperator` and
`ConditionalExpression` on a clause (ownership removed). Keep them enabled for the rule's files: a project that
excludes mutators in its Stryker config must not exclude these. mutmut's default operators cover the same ground.
The manual pass above still runs: the CI score says how many mutants survive, the families say which hole.

## In the flow

- `/dm-plan`: a story that touches authorization lists its case file in `## Oracle`. No case file → the plan is
  not ready.
- implementer: writes the executor and the parameterized test first (red), then the rule.
- reviewer (quality-bar): plays the four planted-fault families; an undetected family is **critical**. An authorization story without a played matrix is **critical**; so is a case file with a
  profile that has no refusal case, or a test that plays the file against a double.
