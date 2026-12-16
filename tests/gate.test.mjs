import { execFileSync, execSync } from "node:child_process";
import {
  mkdtempSync,
  writeFileSync,
  mkdirSync,
  chmodSync,
  readFileSync,
  cpSync,
  existsSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join, dirname } from "node:path";
import { test } from "node:test";
import assert from "node:assert/strict";
import { fileURLToPath } from "node:url";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const GATE = join(ROOT, "src/hooks/dm-gate.sh");
const AGENTS = join(ROOT, "src/AGENTS.md");
const GH_STUB = join(ROOT, "tests/fixtures/gh-stub.sh");
const LIB_SRC = join(ROOT, "src/lib");

const WITNESS = join(ROOT, "src/lib/dm-witness.sh");
// The content key a review records (`Tree reviewed:`), as /dm-review computes it.
const treeOf = (d, rev = "HEAD") =>
  execFileSync("bash", [WITNESS, "--tree", rev], { cwd: d, encoding: "utf8" }).trim();
const reviewed = (d, body) => `${body}Tree reviewed: ${treeOf(d)}\n`;

const BOARD_CONFIG = {
  owner: "acme",
  repo: "app",
  project_id: "PVT_test",
  project_number: 1,
  status_field_id: "FIELD_status",
  status_option_ids: {
    backlog: "opt1",
    ready: "opt2",
    "in progress": "opt3",
    test: "opt4",
    shipped: "opt5",
  },
};

function repo() {
  const d = mkdtempSync(join(tmpdir(), "dm-gate-"));
  execSync("git init -b main && git config user.email t@t && git config user.name t", {
    cwd: d,
    stdio: "pipe",
  });
  writeFileSync(join(d, "README"), "x");
  execSync("git add README && git commit -m i", { cwd: d, stdio: "pipe" });
  execSync("git branch next", { cwd: d, stdio: "pipe" });
  return d;
}

function withBoard(d, issues) {
  mkdirSync(join(d, ".dm/lib"), { recursive: true });
  writeFileSync(join(d, ".dm/config.json"), JSON.stringify(BOARD_CONFIG, null, 2));
  for (const name of ["dm-board.sh", "dm-config.sh"]) {
    cpSync(join(LIB_SRC, name), join(d, ".dm/lib", name));
    chmodSync(join(d, ".dm/lib", name), 0o755);
  }
  const statePath = join(d, "gh-state.json");
  writeFileSync(
    statePath,
    JSON.stringify(
      {
        issues,
        status_option_ids: BOARD_CONFIG.status_option_ids,
        edits: [],
      },
      null,
      2,
    ),
  );
  const bin = join(d, "bin");
  mkdirSync(bin, { recursive: true });
  writeFileSync(join(bin, "gh"), readFileSync(GH_STUB));
  chmodSync(join(bin, "gh"), 0o755);
  return { statePath, bin };
}

function childIssue(statusName, optionId) {
  return {
    title: "[s01-x/t01-y] Persist (M, 1.5d)",
    number: 2,
    projectItems: [{ id: "PVTI_2", status: { optionId, name: statusName } }],
  };
}

function writeValidatedPlan(d) {
  mkdirSync(join(d, "docs/plans"), { recursive: true });
  writeFileSync(join(d, "docs/plans/s01-x.md"), "---\nvalidated: yes\n---\n");
}

function stageCode(d) {
  writeFileSync(join(d, "code.js"), "1");
  execSync("git add code.js", { cwd: d, stdio: "pipe" });
}

function runGate(cwd, args, opts = {}) {
  chmodSync(GATE, 0o755);
  return execFileSync("bash", [GATE, ...args], {
    cwd,
    encoding: "utf8",
    stdio: ["pipe", "pipe", "pipe"],
    input: opts.input ?? "",
    env: {
      ...process.env,
      ...(opts.env || {}),
    },
  });
}

test("plan-validated fails without file", () => {
  const d = repo();
  assert.throws(() => runGate(d, ["plan-validated", "s01-x"]));
});

test("plan-validated passes with validated: yes", () => {
  const d = repo();
  mkdirSync(join(d, "docs/plans"), { recursive: true });
  writeFileSync(join(d, "docs/plans/s01-x.md"), "---\nvalidated: yes\n---\n");
  assert.equal(runGate(d, ["plan-validated", "s01-x"]), "");
});

test("ship-allowed fails without review", () => {
  const d = repo();
  assert.throws(() => runGate(d, ["ship-allowed", "s01-x"]));
});

test("ship-allowed fails when Ship allowed: no", () => {
  const d = repo();
  mkdirSync(join(d, "docs/reviews"), { recursive: true });
  writeFileSync(
    join(d, "docs/reviews/s01-x.md"),
    "Max severity: critical\nShip allowed: no\n",
  );
  assert.throws(() => runGate(d, ["ship-allowed", "s01-x"]));
});

test("ship-allowed passes with Ship allowed: yes", () => {
  const d = repo();
  mkdirSync(join(d, "docs/reviews"), { recursive: true });
  writeFileSync(
    join(d, "docs/reviews/s01-x.md"),
    reviewed(d, "Max severity: none\nShip allowed: yes\n"),
  );
  assert.equal(runGate(d, ["ship-allowed", "s01-x"]), "");
});

test("ship-allowed accepts ticket review path", () => {
  const d = repo();
  mkdirSync(join(d, "docs/reviews/s01-x"), { recursive: true });
  writeFileSync(
    join(d, "docs/reviews/s01-x/t01-y.md"),
    reviewed(d, "Max severity: none\nShip allowed: yes\n"),
  );
  assert.equal(runGate(d, ["ship-allowed", "s01-x/t01-y"]), "");
});

// Reviews append rounds: only the last verdict may open or close the gate.
const ROUNDS_NO_THEN_YES = "## Round 1\nShip allowed: no\n## Round 2\nShip allowed: yes\n";
const ROUNDS_YES_THEN_NO = "## Round 1\nShip allowed: yes\n## Round 2\nShip allowed: no\n";

function withReview(body) {
  const d = repo();
  mkdirSync(join(d, "docs/reviews/s01-x"), { recursive: true });
  writeFileSync(join(d, "docs/reviews/s01-x/t01-y.md"), reviewed(d, body));
  mkdirSync(join(d, ".dm/lib"), { recursive: true });
  cpSync(WITNESS, join(d, ".dm/lib/dm-witness.sh"));
  return d;
}

test("ship-allowed reads the last round's verdict", () => {
  assert.equal(runGate(withReview(ROUNDS_NO_THEN_YES), ["ship-allowed", "s01-x/t01-y"]), "");
  assert.throws(() => runGate(withReview(ROUNDS_YES_THEN_NO), ["ship-allowed", "s01-x/t01-y"]));
});

test("ship-allowed refuses a yes verdict without a Tree reviewed line", () => {
  const d = repo();
  mkdirSync(join(d, "docs/reviews/s01-x"), { recursive: true });
  writeFileSync(join(d, "docs/reviews/s01-x/t01-y.md"), "Max severity: none\nShip allowed: yes\n");
  assert.throws(() => runGate(d, ["ship-allowed", "s01-x/t01-y"]), (e) => /Tree reviewed/.test(e.stderr));
});

test("ship-allowed refuses a commit added after the green review", () => {
  const d = withReview("## Round 1\nShip allowed: yes\n");
  writeFileSync(join(d, "code.js"), "unreviewed");
  execSync("git add code.js && git commit -m late", { cwd: d, stdio: "pipe" });
  assert.throws(() => runGate(d, ["ship-allowed", "s01-x/t01-y"]), (e) => /content changed since the review/.test(e.stderr));
});

test("committing the review and ticking the plan keep the reviewed tree", () => {
  const d = withReview("## Round 1\nShip allowed: yes\n");
  mkdirSync(join(d, "docs/plans"), { recursive: true });
  writeFileSync(join(d, "docs/plans/s01-x.md"), "- [x] done\n");
  execSync("git add docs && git commit -m review", { cwd: d, stdio: "pipe" });
  assert.equal(runGate(d, ["ship-allowed", "s01-x/t01-y"]), "");
});

test("installed hook (.dm-hooks) reads .dm/lib, and fails closed without it", () => {
  const d = withReview("## Round 1\nShip allowed: yes\n");
  mkdirSync(join(d, ".dm-hooks"));
  cpSync(GATE, join(d, ".dm-hooks/dm-gate.sh"));
  const run = () =>
    execFileSync("bash", [join(d, ".dm-hooks/dm-gate.sh"), "ship-allowed", "s01-x/t01-y"], { cwd: d, stdio: "pipe" });
  run();
  execSync("rm -rf .dm", { cwd: d });
  assert.throws(run, (e) => /dm-witness\.sh missing/.test(e.stderr));
});

test("ship-allowed checks the commit it is given, not only HEAD", () => {
  const d = withReview("## Round 1\nShip allowed: yes\n");
  const reviewedSha = execSync("git rev-parse HEAD", { cwd: d, encoding: "utf8" }).trim();
  writeFileSync(join(d, "code.js"), "later");
  execSync("git add code.js && git commit -m later", { cwd: d, stdio: "pipe" });
  assert.equal(runGate(d, ["ship-allowed", "s01-x/t01-y", reviewedSha]), "");
});

test("dm-ship's own gate command reads the last round's verdict", () => {
  const cmd = readFileSync(join(ROOT, "src/commands/dm-ship.md"), "utf8")
    .match(/Run: `(grep [^`]+)`/)[1]
    .replace(/<story-id>/g, "s01-x")
    .replace(/<ticket-id>/g, "t01-y");
  const gate = (d) => execSync(cmd, { cwd: d, shell: "/bin/bash", stdio: "pipe" });
  gate(withReview(ROUNDS_NO_THEN_YES));
  assert.throws(() => gate(withReview(ROUNDS_YES_THEN_NO)));
  const late = withReview(ROUNDS_NO_THEN_YES);
  writeFileSync(join(late, "code.js"), "unreviewed");
  execSync("git add code.js && git commit -m late", { cwd: late, stdio: "pipe" });
  assert.throws(() => gate(late));
});

test("default-integration-branch prints next", () => {
  const d = repo();
  const out = runGate(d, ["default-integration-branch"]).trim();
  assert.equal(out, "next");
});

test("pre-push refuses non-next push into main", () => {
  const d = repo();
  execSync("git checkout -b feature/s01-x/t01-y", { cwd: d, stdio: "pipe" });
  writeFileSync(join(d, "code.js"), "1");
  execSync("git add code.js && git commit -m feat", { cwd: d, stdio: "pipe" });
  const sha = execSync("git rev-parse HEAD", { cwd: d, encoding: "utf8" }).trim();
  const zero = "0000000000000000000000000000000000000000";
  const input = `refs/heads/feature/s01-x/t01-y ${sha} refs/heads/main ${zero}\n`;
  assert.throws(() => runGate(d, ["pre-push"], { input }));
});

test("pre-push allows next into main", () => {
  const d = repo();
  execSync("git checkout next", { cwd: d, stdio: "pipe" });
  writeFileSync(join(d, "VERSION"), "0.2.0\n");
  writeFileSync(join(d, "CHANGELOG.md"), "## 0.2.0\n");
  execSync("git add . && git commit -m release", { cwd: d, stdio: "pipe" });
  const sha = execSync("git rev-parse HEAD", { cwd: d, encoding: "utf8" }).trim();
  const zero = "0000000000000000000000000000000000000000";
  const input = `refs/heads/next ${sha} refs/heads/main ${zero}\n`;
  assert.equal(runGate(d, ["pre-push"], { input }), "");
});

test("pre-push allows framing feature branch into next without review", () => {
  const d = repo();
  execSync("git checkout -b feature/s01-x next", { cwd: d, stdio: "pipe" });
  mkdirSync(join(d, "docs/research"), { recursive: true });
  writeFileSync(join(d, "docs/research/s01-x.md"), "research");
  execSync("git add docs && git commit -m research", { cwd: d, stdio: "pipe" });
  const sha = execSync("git rev-parse HEAD", { cwd: d, encoding: "utf8" }).trim();
  const zero = "0000000000000000000000000000000000000000";
  const input = `refs/heads/feature/s01-x ${sha} refs/heads/next ${zero}\n`;
  assert.equal(runGate(d, ["pre-push"], { input }), "");
});

test("pre-push refuses ticket feature branch into next without Ship allowed", () => {
  const d = repo();
  execSync("git checkout -b feature/s01-x/t01-y next", { cwd: d, stdio: "pipe" });
  writeFileSync(join(d, "code.js"), "1");
  execSync("git add code.js && git commit -m feat", { cwd: d, stdio: "pipe" });
  const sha = execSync("git rev-parse HEAD", { cwd: d, encoding: "utf8" }).trim();
  const zero = "0000000000000000000000000000000000000000";
  const input = `refs/heads/feature/s01-x/t01-y ${sha} refs/heads/next ${zero}\n`;
  assert.throws(() => runGate(d, ["pre-push"], { input }));
});

test("pre-push allows ticket feature branch into next with Ship allowed", () => {
  const d = repo();
  mkdirSync(join(d, "docs/reviews/s01-x"), { recursive: true });
  writeFileSync(
    join(d, "docs/reviews/s01-x/t01-y.md"),
    "Max severity: none\nShip allowed: yes\n",
  );
  execSync("git checkout -b feature/s01-x/t01-y next", { cwd: d, stdio: "pipe" });
  writeFileSync(join(d, "code.js"), "1");
  mkdirSync(join(d, "docs/product"), { recursive: true });
  writeFileSync(join(d, "docs/product/s01-x.md"), "p");
  execSync("git add code.js docs && git commit -m feat", { cwd: d, stdio: "pipe" });
  const sha = execSync("git rev-parse HEAD", { cwd: d, encoding: "utf8" }).trim();
  writeFileSync(
    join(d, "docs/reviews/s01-x/t01-y.md"),
    reviewed(d, "Max severity: none\nShip allowed: yes\n"),
  );
  const zero = "0000000000000000000000000000000000000000";
  const input = `refs/heads/feature/s01-x/t01-y ${sha} refs/heads/next ${zero}\n`;
  assert.equal(runGate(d, ["pre-push"], { input }), "");
});

test("AGENTS.md names next as integration and Quick Fix on next", () => {
  const t = readFileSync(AGENTS, "utf8");
  assert.match(t, /\bnext\b[\s\S]*integration|integration[\s\S]*\bnext\b/i);
  assert.match(t, /Quick Fix[\s\S]*\bnext\b/i);
  assert.doesNotMatch(t, /Quick Fix work happens only[\s\S]*on branch\s*`dev`/);
  assert.match(t, /critical or major|critical\s*\*\*or\*\*\s*major/i);
});

test("AGENTS.md keeps the always-on rules; the phase map lives in /dm-help", () => {
  const t = readFileSync(AGENTS, "utf8");
  assert.match(t, /PRD → Init → Stories/);
  assert.match(t, /child-only/);
  assert.match(t, /<< IP Mike/);
  assert.match(t, /^Merge mode: manual/m);
  assert.ok(t.split(/\s+/).length < 900, "AGENTS.md is loaded every session: keep it short");
  const help = readFileSync(join(ROOT, "src/commands/dm-help.md"), "utf8");
  for (const c of ["/dm-init", "/dm-docs", "/dm-release", "greenfield", "/dm-orchestrator <story> <ticket>"]) assert.ok(help.includes(c), c);
  assert.match(readFileSync(join(ROOT, "src/commands/dm-status.md"), "utf8"), /remaining person-days/);
});

test("ready-ok passes when .dm/config.json is missing", () => {
  const d = repo();
  assert.equal(runGate(d, ["ready-ok", "s01-x/t01-y"]), "");
});

test("ready-ok fails for backlog when config exists", () => {
  const d = repo();
  const { statePath, bin } = withBoard(d, [childIssue("backlog", "opt1")]);
  assert.throws(() =>
    runGate(d, ["ready-ok", "s01-x/t01-y"], {
      env: { PATH: `${bin}:${process.env.PATH}`, DM_GH_STUB_STATE: statePath },
    }),
  );
});

test("ready-ok passes for ready and in progress", () => {
  for (const [name, opt] of [
    ["ready", "opt2"],
    ["in progress", "opt3"],
  ]) {
    const d = repo();
    const { statePath, bin } = withBoard(d, [childIssue(name, opt)]);
    assert.equal(
      runGate(d, ["ready-ok", "s01-x/t01-y"], {
        env: { PATH: `${bin}:${process.env.PATH}`, DM_GH_STUB_STATE: statePath },
      }),
      "",
    );
  }
});

test("pre-commit blocks code on ticket branch when board status is backlog", () => {
  const d = repo();
  const { statePath, bin } = withBoard(d, [childIssue("backlog", "opt1")]);
  writeValidatedPlan(d);
  execSync("git checkout -b feature/s01-x/t01-y next", { cwd: d, stdio: "pipe" });
  stageCode(d);
  assert.throws(() =>
    runGate(d, ["pre-commit"], {
      env: { PATH: `${bin}:${process.env.PATH}`, DM_GH_STUB_STATE: statePath },
    }),
  );
});

test("pre-commit allows code on ticket branch when board status is ready", () => {
  const d = repo();
  const { statePath, bin } = withBoard(d, [childIssue("ready", "opt2")]);
  writeValidatedPlan(d);
  execSync("git checkout -b feature/s01-x/t01-y next", { cwd: d, stdio: "pipe" });
  stageCode(d);
  assert.equal(
    runGate(d, ["pre-commit"], {
      env: { PATH: `${bin}:${process.env.PATH}`, DM_GH_STUB_STATE: statePath },
    }),
    "",
  );
});

test("pre-commit allows docs-only even when board status is backlog", () => {
  const d = repo();
  const { statePath, bin } = withBoard(d, [childIssue("backlog", "opt1")]);
  execSync("git checkout -b feature/s01-x/t01-y next", { cwd: d, stdio: "pipe" });
  mkdirSync(join(d, "docs/notes"), { recursive: true });
  writeFileSync(join(d, "docs/notes/x.md"), "note");
  execSync("git add docs", { cwd: d, stdio: "pipe" });
  assert.equal(
    runGate(d, ["pre-commit"], {
      env: { PATH: `${bin}:${process.env.PATH}`, DM_GH_STUB_STATE: statePath },
    }),
    "",
  );
});

test("pre-commit allows code without config (board not initialized) when plan validated", () => {
  const d = repo();
  writeValidatedPlan(d);
  execSync("git checkout -b feature/s01-x/t01-y next", { cwd: d, stdio: "pipe" });
  stageCode(d);
  assert.equal(runGate(d, ["pre-commit"]), "");
});

test("pre-commit refuses code on story framing branch", () => {
  const d = repo();
  writeValidatedPlan(d);
  execSync("git checkout -b feature/s01-x next", { cwd: d, stdio: "pipe" });
  stageCode(d);
  assert.throws(() => runGate(d, ["pre-commit"]));
});

test("dm-init poses the CI gate: Actions on, gate required, admins included, no Actions file in this repo", () => {
  assert.equal(existsSync(join(ROOT, ".github/workflows")), false, "the method repo itself burns no minutes");
  const init = readFileSync(join(LIB_SRC, "dm-init.sh"), "utf8");
  assert.match(init, /actions\/permissions" -F enabled=true/);
  assert.doesNotMatch(init, /enabled=false/);
  assert.match(init, /"required_status_checks": \{ "strict": false, "contexts": \["gate", "tests"\] \}/);
  assert.match(init, /"enforce_admins": true,/);
  assert.match(init, /cp "\$src" "\$dst"/);
});

// ---------------------------------------------------------------- CI workflow budget (s01)

const WF = readFileSync(join(ROOT, "src/workflows/dm-gate.yml"), "utf8");
const jobBlocks = () => WF.split(/^jobs:\n/m)[1].split(/^  (?=[a-z]+:\n)/m).filter(Boolean);

test("workflow: pull_request into next/main only, never push, one run per PR", () => {
  const on = WF.match(/^on:\n([\s\S]*?)\n\S/m)[1];
  assert.match(on, /pull_request:/);
  assert.match(on, /branches: \[next, main\]/);
  assert.doesNotMatch(WF, /^\s*push:/m);
  assert.doesNotMatch(WF, /pull_request_target|workflow_dispatch|schedule:/);
  assert.match(WF, /^concurrency:\n\s+group: .*pull_request\.number.*\n\s+cancel-in-progress: true/m);
});

test("workflow: at most two jobs, each with a short timeout, no matrix, read-only token", () => {
  const jobs = jobBlocks();
  assert.ok(jobs.length >= 1 && jobs.length <= 2, `jobs: ${jobs.length}`);
  for (const j of jobs) {
    const t = Number(j.match(/timeout-minutes: (\d+)/)[1]);
    assert.ok(t > 0 && t <= 10, j.split("\n")[0]);
  }
  assert.doesNotMatch(WF, /matrix:/);
  assert.match(WF, /^permissions:\n\s+contents: read\n\n/m);
  assert.doesNotMatch(WF, /secrets\./);
});

test("workflow: every action pinned by commit sha, gitleaks pinned by checksum", () => {
  const uses = [...WF.matchAll(/uses: (\S+)/g)].map((m) => m[1]);
  assert.ok(uses.length > 0);
  for (const u of uses) assert.match(u, /@[0-9a-f]{40}$/, u);
  assert.match(WF, /sha256sum -c -/);
  assert.match(WF, /gitleaks" git --no-banner --redact --log-opts="\$BASE_SHA\.\.\$HEAD_SHA"/);
});

test("workflow: the gate runs the base branch's scripts, tests skip docs-only PRs and wait for the gate", () => {
  assert.match(WF, /git checkout "\$BASE_SHA" -- \.dm\/lib/);
  assert.match(WF, /\[ "\$HEAD_REPO" != "\$GITHUB_REPOSITORY" \]/, "fork branches are refused");
  assert.match(WF, /bash \.dm\/lib\/dm-gate\.sh pre-push/);
  assert.match(WF, /needs: gate/);
  assert.match(WF, /if: needs\.gate\.outputs\.code == 'true'/);
  assert.doesNotMatch(WF, /^\s+paths:/m);
  assert.doesNotMatch(WF, /run: [^\n]*\$\{\{/, "no expression interpolated into a script");
});

// The gate job feeds pre-push the PR's refs on stdin: same check, same failures.
const prRefs = (d, head, base) => {
  const sha = (r) => execSync(`git rev-parse ${r}`, { cwd: d, encoding: "utf8" }).trim();
  return `refs/heads/${head} ${sha(head)} refs/heads/${base} ${sha(base)}\n`;
};

test("CI gate: a ticket PR whose last round says Ship allowed: no fails", () => {
  const d = repo();
  execSync("git checkout -q -b feature/s01-x/t01-y next", { cwd: d, stdio: "pipe" });
  mkdirSync(join(d, "docs/reviews/s01-x"), { recursive: true });
  mkdirSync(join(d, "docs/product"), { recursive: true });
  writeFileSync(join(d, "docs/product/s01-x.md"), "p");
  writeFileSync(join(d, "docs/reviews/s01-x/t01-y.md"), "## Round 1\nShip allowed: yes\n## Round 2\nShip allowed: no\n");
  writeFileSync(join(d, "code.js"), "1");
  execSync("git add -A && git commit -qm feat", { cwd: d, stdio: "pipe" });
  assert.throws(() => runGate(d, ["pre-push"], { input: prRefs(d, "feature/s01-x/t01-y", "next") }));
});

test("CI gate: a framing PR that carries app code fails, a docs-only one passes", () => {
  const d = repo();
  execSync("git checkout -q -b feature/s01-x next", { cwd: d, stdio: "pipe" });
  mkdirSync(join(d, "docs/plans"), { recursive: true });
  writeFileSync(join(d, "docs/plans/s01-x.md"), "plan");
  execSync("git add -A && git commit -qm plan", { cwd: d, stdio: "pipe" });
  assert.equal(runGate(d, ["pre-push"], { input: prRefs(d, "feature/s01-x", "next") }), "");
  writeFileSync(join(d, "app.js"), "1");
  execSync("git add -A && git commit -qm code", { cwd: d, stdio: "pipe" });
  assert.throws(() => runGate(d, ["pre-push"], { input: prRefs(d, "feature/s01-x", "next") }), (e) => /docs-only; found: app\.js/.test(e.stderr));
});

// Bounded fix loop (s04): refused rounds since the last `Arbitration: retry`.
const no = (n) => Array.from({ length: n }, (_, i) => `## Round ${i + 1}\nShip allowed: no\n`).join("");
const roundsOk = (body) => {
  const d = repo();
  if (body !== null) {
    mkdirSync(join(d, "docs/reviews/s01-x"), { recursive: true });
    writeFileSync(join(d, "docs/reviews/s01-x/t01-y.md"), body);
  }
  return () => runGate(d, ["rounds-ok", "s01-x/t01-y"]);
};

test("rounds-ok: 4 refused rounds pass, 5 stop with the diagnosis pointer", () => {
  assert.equal(roundsOk(no(4))(), "");
  assert.throws(roundsOk(no(5)), (e) => /5 refused rounds, limit 5/.test(e.stderr) && /Stop diagnosis/.test(e.stderr));
});

test("rounds-ok: a yes round in between does not count", () => {
  assert.equal(roundsOk(no(2) + "## Round 3\nShip allowed: yes\n" + no(2))(), "");
});

test("rounds-ok: Arbitration: retry resets the count", () => {
  assert.equal(roundsOk(no(5) + "Arbitration: retry\n" + no(4))(), "");
  assert.throws(roundsOk(no(5) + "Arbitration: retry\n" + no(5)));
});

test("rounds-ok: no review file passes", () => {
  assert.equal(roundsOk(null)(), "");
});

test("#49: the CI full check reads its command from the base branch's AGENTS.md", () => {
  const y = readFileSync(join(ROOT, "src/workflows/dm-gate.yml"), "utf8");
  const step = y.slice(y.indexOf("- name: full check"), y.indexOf("bash -c \"$full\""));
  assert.match(step, /git show "\$BASE_SHA:AGENTS\.md" > "\$RUNNER_TEMP\/AGENTS\.md"/);
  assert.match(step, /awk [^\n]*"\$RUNNER_TEMP\/AGENTS\.md"/);
  assert.doesNotMatch(step, /print \$4; exit \}' AGENTS\.md/);
});

