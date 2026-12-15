// s07: static security scan — the driven Semgrep rules, their fixtures and the CI wiring.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, mkdtempSync, mkdirSync, cpSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { tmpdir } from "node:os";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const WF = readFileSync(join(ROOT, "src/workflows/dm-gate.yml"), "utf8");
const RULES = readFileSync(join(ROOT, "src/lib/dm-semgrep.yml"), "utf8");

test("rules cover HTML sinks, eval, SQL and shell, in JS/TS and Python", () => {
  for (const id of ["dm-html-sink", "dm-code-eval", "dm-sql-concat", "dm-shell-concat", "dm-py-sql-concat", "dm-py-shell"]) {
    assert.match(RULES, new RegExp(`- id: ${id}\\n`), id);
    assert.ok(readFileSync(join(ROOT, "tests/semgrep/dm-semgrep.js"), "utf8").includes(`ruleid: ${id}`)
      || readFileSync(join(ROOT, "tests/semgrep/dm-semgrep.py"), "utf8").includes(`ruleid: ${id}`), `fixture for ${id}`);
  }
});

// Runs the fixtures when semgrep is installed (CI of this repo or a dev machine); skipped otherwise, no network.
const hasSemgrep = spawnSync("semgrep", ["--version"], { encoding: "utf8" }).status === 0;
test("fixtures: every ruleid line is reported and no ok line is", { skip: !hasSemgrep && "semgrep not installed" }, () => {
  const d = mkdtempSync(join(tmpdir(), "dm-semgrep-"));
  mkdirSync(join(d, "rules"));
  cpSync(join(ROOT, "src/lib/dm-semgrep.yml"), join(d, "rules/dm-semgrep.yml"));
  cpSync(join(ROOT, "tests/semgrep"), join(d, "tests"), { recursive: true });
  const r = spawnSync("semgrep", ["--test", "--metrics=off", "--config", "rules/", "tests/"], { cwd: d, encoding: "utf8" });
  assert.equal(r.status, 0, r.stdout + r.stderr);
  assert.match(r.stdout + r.stderr, /All tests passed/);
});

test("workflow: Semgrep pinned by digest, base-branch rules, PR findings only, then the audit", () => {
  assert.match(WF, /semgrep\/semgrep@sha256:[0-9a-f]{64}/);
  assert.match(WF, /git checkout "\$BASE_SHA" -- \.dm\/lib\/dm-semgrep\.yml/);
  assert.match(WF, /--config \.dm\/lib\/dm-semgrep\.yml --error --metrics=off/);
  assert.match(WF, /--baseline-commit "\$BASE_SHA"/);
  assert.match(WF, /rm -f \.semgrepignore\n\s+git checkout "\$BASE_SHA" -- \.semgrepignore/, "ignore file from the base");
  assert.match(WF, /--exclude \.dm\/lib \\/, "only the driven scripts are excluded");
  assert.match(WF, /AUDIT_LEVEL: high/);
  assert.match(WF, /pnpm audit --prod --audit-level "\$AUDIT_LEVEL"/);
  assert.match(WF, /npm audit --omit=dev --audit-level="\$AUDIT_LEVEL"/);
  const tests = WF.slice(WF.indexOf("\n  tests:"));
  assert.ok(tests.indexOf("Static security scan") < tests.indexOf("full check"), "scan before the suite");
  assert.match(tests, /fetch-depth: 0/, "baseline needs history");
});

test("texts: quality-bar makes a blocking tool finding critical, architect records local commands", () => {
  assert.match(readFileSync(join(ROOT, "src/skills/quality-bar/SKILL.md"), "utf8"),
    /blocking Semgrep finding or a failed audit is a \*\*critical\*\* finding/);
  assert.match(readFileSync(join(ROOT, "src/commands/dm-architect.md"), "utf8"),
    /semgrep scan --config \.dm\/lib\/dm-semgrep\.yml --error/);
  assert.match(readFileSync(join(ROOT, "src/templates/review-checklist.md"), "utf8"), /CI Semgrep and dependency audit read/);
});
