// s09: dm-mutation.sh — the CI mutation tier on a ticket's changed files.
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync } from "node:fs";
import { execFileSync, spawnSync } from "node:child_process";
import { tmpdir } from "node:os";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const MUT = join(ROOT, "src/lib/dm-mutation.sh");
const agents = (cmd) => `# x\n## Checks\n| Tier | When | Command |\n| --- | --- | --- |\n| full | x | \`true\` |\n${cmd === undefined ? "" : `| mutation | CI | \`${cmd}\` |\n`}`;

// Base commit with AGENTS.md, then a ticket commit changing a source file, a test and a doc.
function repo(baseCmd, headCmd = baseCmd) {
  const d = mkdtempSync(join(tmpdir(), "dm-mut-"));
  const git = (...a) => execFileSync("git", a, { cwd: d, stdio: "pipe" });
  git("init", "-q", "-b", "next");
  git("config", "user.email", "t@t");
  git("config", "user.name", "t");
  writeFileSync(join(d, "AGENTS.md"), agents(baseCmd));
  git("add", "-A");
  git("commit", "-qm", "base");
  const base = execFileSync("git", ["rev-parse", "HEAD"], { cwd: d, encoding: "utf8" }).trim();
  git("checkout", "-q", "-b", "feature/s01-x/t01-y");
  for (const f of ["src/rule.ts", "src/rule.test.ts", "tests/test_x.py", "docs/a.md", "app/core.py"]) {
    mkdirSync(join(d, dirname(f)), { recursive: true });
    writeFileSync(join(d, f), "x\n");
  }
  writeFileSync(join(d, "AGENTS.md"), agents(headCmd));
  git("add", "-A");
  git("commit", "-qm", "ticket");
  return { d, base };
}
const run = ({ d, base }, branch = "feature/s01-x/t01-y", env = {}) =>
  spawnSync("bash", [MUT, "--base", base, "--branch", branch], { cwd: d, encoding: "utf8", env: { ...process.env, ...env } });

test("runs the base branch's command on the changed source files only, with the minimum score", () => {
  const r = run(repo('echo "files=$DM_MUTATE_FILES min=$MUTATION_MIN_SCORE"', "none"), undefined, { MUTATION_MIN_SCORE: "70" });
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, /files=app\/core\.py,src\/rule\.ts min=70/, "PR set its own row to none: ignored");
});

test("the command's failure (score under the minimum) fails the step", () => {
  const r = run(repo('echo "Survived: src/rule.ts:3 ConditionalExpression"; exit 1'));
  assert.equal(r.status, 1);
  assert.match(r.stdout, /Survived: src\/rule\.ts:3/);
});

test("not a ticket branch, no source change, or `none`: no run, success", () => {
  assert.match(run(repo("exit 1"), "feature/s01-x").stdout, /not a ticket branch/);
  assert.match(run(repo("exit 1"), "fix-typo").stdout, /not a ticket branch/);
  assert.match(run(repo("none")).stdout, /no mutation tool \(Checks: none\)/);
});

test("no AGENTS.md on the base: warning, and the PR's own copy is not used", () => {
  const r = repo("exit 1");
  execFileSync("git", ["rm", "-q", "--cached", "AGENTS.md"], { cwd: r.d });
  execFileSync("git", ["commit", "-qm", "x"], { cwd: r.d });
  const base = execFileSync("git", ["rev-parse", "HEAD"], { cwd: r.d, encoding: "utf8" }).trim();
  const out = run({ d: r.d, base });
  assert.equal(out.status, 0);
  assert.match(out.stdout, /no AGENTS\.md on the base branch/);
});

test("no row warns and passes; a placeholder fails", () => {
  const none = run(repo(undefined));
  assert.equal(none.status, 0);
  assert.match(none.stdout, /no 'mutation' row/);
  const ph = run(repo("<< e.g. stryker >>"));
  assert.equal(ph.status, 1);
  assert.match(ph.stdout, /still a placeholder/);
});

test("wiring: workflow runs the base copy on ticket PRs; texts keep manual neutralization, survivors major", () => {
  const wf = readFileSync(join(ROOT, "src/workflows/dm-gate.yml"), "utf8");
  assert.match(wf, /git show "\$BASE_SHA:\.dm\/lib\/dm-mutation\.sh" > "\$RUNNER_TEMP\/dm-mutation\.sh"/);
  assert.match(wf, /bash "\$RUNNER_TEMP\/dm-mutation\.sh" --base "\$BASE_SHA" --branch "\$HEAD_REF"/);
  assert.match(wf, /MUTATION_MIN_SCORE: 60/);
  assert.match(readFileSync(join(ROOT, "src/AGENTS.md"), "utf8"), /^\| mutation \| CI only, ticket PRs, on the changed files \|/m);
  assert.match(readFileSync(join(ROOT, "src/skills/tdd-skill/SKILL.md"), "utf8"), /does not replace the neutralization below[\s\S]*surviving mutant on a business rule is a \*\*major\*\*/);
  assert.match(readFileSync(join(ROOT, "src/skills/quality-bar/SKILL.md"), "utf8"), /surviving mutant on a business rule[^\n]*\*\*major\*\*/);
  assert.match(readFileSync(join(ROOT, "src/commands/dm-architect.md"), "utf8"), /Fill the `mutation` row[^\n]*`none` when the stack has no such tool/);
});
