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

// ---------------------------------------------------------------- verify (s06)

const verify = (d, ...a) => spawnSync("bash", [ORACLE, "verify", ...a], { cwd: d, encoding: "utf8" });
const git = (d, ...a) => execFileSync("git", a, { cwd: d, stdio: "pipe" });
function sealedRepo() {
  const d = repo("- tests/a.test.js\n- tests/b.test.js\n");
  git(d, "config", "user.email", "t@t");
  git(d, "config", "user.name", "t");
  writeFileSync(join(d, "docs/plans/s01-x.md"), PLAN("- tests/a.test.js\n- tests/b.test.js\n", "yes"));
  seal(d);
  git(d, "add", "-A");
  git(d, "commit", "-qm", "sealed");
  return d;
}

test("verify passes on the sealed content, every sealed story when none is named", () => {
  const d = sealedRepo();
  assert.equal(verify(d, "s01-x").status, 0);
  assert.equal(verify(d).status, 0);
});

test("verify names a weakened test (assertion replaced by assert(true))", () => {
  const d = sealedRepo();
  writeFileSync(join(d, "tests/b.test.js"), "assert(true)\n");
  const r = verify(d);
  assert.equal(r.status, 1);
  assert.match(r.stderr, /oracle of s01-x changed since it was validated: tests\/b\.test\.js\./);
  assert.doesNotMatch(r.stderr, /tests\/a\.test\.js/);
  assert.match(r.stderr, /validated: no/);
});

test("verify --index reads the staged content", () => {
  const d = sealedRepo();
  writeFileSync(join(d, "tests/a.test.js"), "assert(true)\n");
  assert.equal(verify(d, "--index").status, 0, "unstaged edit: the commit records the sealed content");
  git(d, "add", "tests/a.test.js");
  assert.equal(verify(d, "--index").status, 1);
});

test("a plan set back to validated: no is not verified (revalidation in progress)", () => {
  const d = sealedRepo();
  writeFileSync(join(d, "docs/plans/s01-x.md"), plan(d).replace("validated: yes", "validated: no"));
  writeFileSync(join(d, "tests/a.test.js"), "changed on purpose\n");
  assert.equal(verify(d, "s01-x").status, 0);
});

test("pre-commit refuses a staged weakened oracle, accepts an untouched one", () => {
  const d = sealedRepo();
  const preCommit = () => spawnSync("bash", [GATE, "pre-commit"], { cwd: d, encoding: "utf8" });
  writeFileSync(join(d, "README"), "x");
  git(d, "add", "README");
  assert.equal(preCommit().status, 0);
  writeFileSync(join(d, "tests/a.test.js"), "assert(true)\n");
  git(d, "add", "tests/a.test.js");
  const r = preCommit();
  assert.equal(r.status, 1);
  assert.match(r.stderr, /tests\/a\.test\.js/);
});

test("pre-push refuses a ticket branch that reseals a plan", () => {
  const d = sealedRepo();
  git(d, "branch", "next");
  git(d, "checkout", "-q", "-b", "feature/s01-x/t01-y");
  mkdirSync(join(d, "docs/product"), { recursive: true });
  writeFileSync(join(d, "docs/product/s01-x.md"), "p");
  writeFileSync(join(d, "tests/a.test.js"), "assert(true)\n");
  seal(d);
  git(d, "add", "-A");
  git(d, "commit", "-qm", "weaken and reseal");
  const sha = (r) => execFileSync("git", ["rev-parse", r], { cwd: d, encoding: "utf8" }).trim();
  const input = `refs/heads/feature/s01-x/t01-y ${sha("HEAD")} refs/heads/next ${sha("next")}\n`;
  const r = spawnSync("bash", [GATE, "pre-push"], { cwd: d, encoding: "utf8", input });
  assert.equal(r.status, 1);
  assert.match(r.stderr, /sealed plan changed outside its story framing branch: docs\/plans\/s01-x\.md/);
});

function pushInput(d, branch) {
  const sha = (r) => execFileSync("git", ["rev-parse", r], { cwd: d, encoding: "utf8" }).trim();
  return `refs/heads/${branch} ${sha("HEAD")} refs/heads/next ${sha("next")}\n`;
}
const prePush = (d, branch) =>
  spawnSync("bash", [GATE, "pre-push"], { cwd: d, encoding: "utf8", input: pushInput(d, branch) });

test("pre-push refuses any non-framing branch that removes, moves or unvalidates a sealed plan", () => {
  for (const [what, act] of [
    ["removed", (d) => git(d, "rm", "-q", "docs/plans/s01-x.md")],
    ["moved", (d) => git(d, "mv", "docs/plans/s01-x.md", "docs/plans/s01-y.md")],
    ["unvalidated", (d) => writeFileSync(join(d, "docs/plans/s01-x.md"), plan(d).replace("validated: yes", "validated: no"))],
    ["frontmatter reordered", (d) => writeFileSync(join(d, "docs/plans/s01-x.md"), plan(d).replace("---\n", "---\nnote: x\n"))],
  ]) {
    const d = sealedRepo();
    git(d, "branch", "next");
    git(d, "checkout", "-q", "-b", "quickfix-1");
    act(d);
    git(d, "add", "-A");
    git(d, "commit", "-qm", what);
    const r = prePush(d, "quickfix-1");
    assert.equal(r.status, 1, what);
    assert.match(r.stderr, /sealed plan changed outside its story framing branch/, what);
  }
});

test("the story framing branch may revalidate: carry its oracle files and a new seal", () => {
  const d = sealedRepo();
  git(d, "branch", "next");
  git(d, "checkout", "-q", "-b", "feature/s01-x");
  writeFileSync(join(d, "tests/a.test.js"), "stricter\n");
  seal(d);
  git(d, "add", "-A");
  const commit = spawnSync("bash", [GATE, "pre-commit"], { cwd: d, encoding: "utf8" });
  assert.equal(commit.status, 0, commit.stderr);
  git(d, "commit", "-qm", "revalidate");
  const r = prePush(d, "feature/s01-x");
  assert.equal(r.status, 0, r.stderr);
  writeFileSync(join(d, "app.js"), "x");
  git(d, "add", "app.js");
  assert.equal(spawnSync("bash", [GATE, "pre-commit"], { cwd: d, encoding: "utf8" }).status, 1, "app code still refused");
});

test("a framing branch cannot smuggle code by listing it as oracle, nor revalidate another story", () => {
  const d = sealedRepo();
  git(d, "branch", "next");
  git(d, "checkout", "-q", "-b", "feature/s01-x");
  for (const f of ["src/app.js", ".dm/lib/dm-gate.sh", ".github/workflows/dm-gate.yml"]) {
    writeFileSync(join(d, "docs/plans/s01-x.md"), plan(d).replace("validated: yes", "validated: no").replace("- tests/b.test.js", `- tests/b.test.js\n- ${f}`));
    mkdirSync(join(d, f, ".."), { recursive: true });
    writeFileSync(join(d, f), "x");
    git(d, "add", "-A");
    const c = spawnSync("bash", [GATE, "pre-commit"], { cwd: d, encoding: "utf8" });
    assert.equal(c.status, 1, f);
    assert.match(c.stderr, /framing branches carry docs and their plan's oracle only/, f);
    git(d, "reset", "-q", "--hard");
    git(d, "clean", "-qfd");
  }
  // another story's sealed plan stays frozen on this framing branch
  writeFileSync(join(d, "docs/plans/s02-z.md"), PLAN("- tests/a.test.js\n", "yes"));
  execFileSync("bash", [ORACLE, "seal", "s02-z"], { cwd: d });
  git(d, "add", "-A");
  git(d, "commit", "-qm", "seal s02");
  git(d, "branch", "-f", "next", "HEAD");
  writeFileSync(join(d, "docs/plans/s02-z.md"), readFileSync(join(d, "docs/plans/s02-z.md"), "utf8").replace("validated: yes", "validated: no"));
  git(d, "commit", "-qam", "unvalidate another story");
  const r = prePush(d, "feature/s01-x");
  assert.equal(r.status, 1);
  assert.match(r.stderr, /docs\/plans\/s02-z\.md/);
});

test("verify --index reads the plan from the index, not the working tree", () => {
  const d = sealedRepo();
  writeFileSync(join(d, "tests/a.test.js"), "assert(true)\n");
  git(d, "add", "tests/a.test.js");
  writeFileSync(join(d, "docs/plans/s01-x.md"), plan(d).replace("validated: yes", "validated: no"));
  assert.equal(verify(d, "--index").status, 1, "unstaged unvalidation does not hide a staged weakened oracle");
});

test("texts: implementer never edits an oracle, dm-plan documents revalidation, CI verifies", () => {
  assert.match(readFileSync(join(ROOT, "src/agents/implementer.md"), "utf8"), /Never edit a file listed in the plan's `## Oracle` section/);
  assert.match(readFileSync(join(ROOT, "src/commands/dm-plan.md"), "utf8"), /set the plan back to `validated: no`[^\n]*validate again here \(new seal\)/);
  assert.match(readFileSync(join(ROOT, "src/workflows/dm-gate.yml"), "utf8"), /bash \.dm\/lib\/dm-oracle\.sh verify/);
});
