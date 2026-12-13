import { execFileSync, spawnSync } from "node:child_process";
import { mkdtempSync, writeFileSync, mkdirSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, dirname } from "node:path";
import { test } from "node:test";
import assert from "node:assert/strict";
import { fileURLToPath } from "node:url";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const ORACLE = join(ROOT, "src/lib/dm-oracle.sh");
const GATE = join(ROOT, "src/hooks/dm-gate.sh");

const PLAN = (items, validated = "no") =>
  `---\nvalidated: ${validated}\n---\n# Plan — Story s01-x\n\n## Oracle\nWritten by: maintainer\n${items}\n## Tickets (ordered)\n- not an oracle line\n`;

function repo(items = "- `tests/a.test.js`\n- tests/b.test.js\n") {
  const d = mkdtempSync(join(tmpdir(), "dm-oracle-"));
  execFileSync("git", ["init", "-q", "-b", "main"], { cwd: d });
  mkdirSync(join(d, "docs/plans"), { recursive: true });
  mkdirSync(join(d, "tests"));
  writeFileSync(join(d, "tests/a.test.js"), "a\n");
  writeFileSync(join(d, "tests/b.test.js"), "b\n");
  writeFileSync(join(d, "docs/plans/s01-x.md"), PLAN(items));
  return d;
}
const seal = (d, story = "s01-x") => spawnSync("bash", [ORACLE, "seal", story], { cwd: d, encoding: "utf8" });
const plan = (d) => readFileSync(join(d, "docs/plans/s01-x.md"), "utf8");
const keyOf = (d) => plan(d).match(/^oracle: sha256:([0-9a-f]{64})$/m)[1];

test("seal writes one oracle line in the frontmatter, after validated", () => {
  const d = repo();
  assert.equal(seal(d).status, 0);
  const t = plan(d);
  assert.match(t, /^---\nvalidated: no\noracle: sha256:[0-9a-f]{64}\n---\n/);
  assert.equal((t.match(/^oracle:/gm) || []).length, 1);
  assert.ok(t.endsWith("## Tickets (ordered)\n- not an oracle line\n"), "the body is untouched");
});

test("the key is stable, ignores line order, and changes with one byte or one path", () => {
  const d = repo();
  seal(d);
  const k = keyOf(d);
  seal(d);
  assert.equal(keyOf(d), k, "resealing replaces, never duplicates");
  assert.equal((plan(d).match(/^oracle:/gm) || []).length, 1);

  const swapped = repo("- tests/b.test.js\n- `tests/a.test.js`\n");
  seal(swapped);
  assert.equal(keyOf(swapped), k);

  writeFileSync(join(d, "tests/a.test.js"), "a!\n");
  seal(d);
  assert.notEqual(keyOf(d), k);

  const renamed = repo("- tests/a.test.js\n");
  seal(renamed);
  assert.notEqual(keyOf(renamed), k);
});

test("a declared file that is missing fails the seal and is named", () => {
  const d = repo("- tests/a.test.js\n- tests/gone.test.js\n");
  const r = seal(d);
  assert.equal(r.status, 1);
  assert.match(r.stderr, /tests\/gone\.test\.js/);
  assert.doesNotMatch(plan(d), /^oracle:/m);
});

test("paths outside the repo, no oracle section, or a bad story id are refused", () => {
  assert.equal(seal(repo("- ../secret\n")).status, 1);
  assert.equal(seal(repo("- /etc/passwd\n")).status, 1);
  assert.equal(seal(repo("")).status, 1);
  assert.equal(seal(repo(), "../x").status, 2);
});

const gate = (d) => spawnSync("bash", [GATE, "plan-validated", "s01-x"], { cwd: d, encoding: "utf8" });

test("plan-validated refuses a validated plan whose oracle is not sealed", () => {
  const d = repo();
  writeFileSync(join(d, "docs/plans/s01-x.md"), PLAN("- tests/a.test.js\n", "yes"));
  const r = gate(d);
  assert.equal(r.status, 1);
  assert.match(r.stderr, /dm-oracle\.sh seal s01-x/);
  seal(d);
  assert.equal(gate(d).status, 0);
});

test("plan-validated still accepts a validated plan without an Oracle section", () => {
  const d = repo();
  writeFileSync(join(d, "docs/plans/s01-x.md"), "---\nvalidated: yes\n---\n# Plan\n## Tickets (ordered)\n- x\n");
  assert.equal(gate(d).status, 0);
});

test("an oracle line outside the frontmatter does not count as a seal", () => {
  const d = repo();
  writeFileSync(join(d, "docs/plans/s01-x.md"), PLAN("- tests/a.test.js\n", "yes") + `oracle: sha256:${"0".repeat(64)}\n`);
  assert.equal(gate(d).status, 1);
});

test("dm-plan seals at validation, the template declares the oracle, the script is allowed", () => {
  assert.match(readFileSync(join(ROOT, "src/commands/dm-plan.md"), "utf8"), /On \*\*Validate\*\*:[^\n]*dm-oracle\.sh seal <id>[^\n]*Then set `validated: yes`/);
  const tpl = readFileSync(join(ROOT, "src/templates/plan.md"), "utf8");
  assert.match(tpl, /^## Oracle$/m);
  assert.match(tpl, /^Written by: /m);
  assert.ok(readFileSync(join(ROOT, "src/permissions.txt"), "utf8").split("\n").includes("Bash(bash .dm/lib/dm-oracle.sh:*)"));
});
