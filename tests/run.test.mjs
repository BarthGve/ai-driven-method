// s13a: dm-run — unattended local run of one ready ticket, with fakes for claude, gh, the board and the gate.
import { test } from "node:test";
import assert from "node:assert/strict";
import { rmSync, mkdtempSync, mkdirSync, writeFileSync, readFileSync, copyFileSync, chmodSync, existsSync, readdirSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { spawnSync, execFileSync } from "node:child_process";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const RUN = join(ROOT, "src/lib/dm-run.sh");

// Fake claude: logs its argv, writes a stream-json result with a cost, and on /dm-execute creates the ticket worktree.
// /dm-review appends a verdict taken from the VERDICTS file (one per review, in order).
const FAKE_CLAUDE = `#!/usr/bin/env bash
set -eu
[ "\${1:-}" = --help ] && { echo '--permission-mode <mode> (choices: "default", "dontAsk")'; exit 0; }
echo "$*" >> "$DM_TEST/calls.log"
prompt="$2"
case "$prompt" in
  "/dm-execute "*) [ -d .worktrees/s1/t1 ] || { mkdir -p .worktrees/s1/t1/.dm/lib .worktrees/s1/t1/docs/reviews/s1;
      cp .dm/lib/dm-gate.sh .worktrees/s1/t1/.dm/lib/; git -C .worktrees/s1/t1 init -q;
      git -C .worktrees/s1/t1 -c user.email=t@t -c user.name=t commit -q --allow-empty -m init; } ;;
  "/dm-review "*) v="$(head -n 1 "$DM_TEST/verdicts")"; sed -i.bak 1d "$DM_TEST/verdicts";
      echo "Ship allowed: $v" >> .worktrees/s1/t1/docs/reviews/s1/t1.md ;;
esac
echo '{"type":"system"}'
echo "{\\"type\\":\\"result\\",\\"total_cost_usd\\":$COST}"
`;
// Fake gate: the real decisions, reduced — last verdict yes → ship allowed; fewer than 3 "no" → rounds ok.
const FAKE_GATE = `#!/usr/bin/env bash
f="docs/reviews/$2.md"
case "$1" in
  ship-allowed) grep '^Ship allowed:' "$f" | tail -n 1 | grep -q yes ;;
  rounds-ok) [ "$(grep -c '^Ship allowed: no' "$f")" -lt 3 ] ;;
esac
`;

function setup({ ready = true, verdicts = ["yes"], cost = "0.5" } = {}) {
  const d = mkdtempSync(join(tmpdir(), "dm-run-"));
  const repo = join(d, "repo"), bin = join(d, "bin");
  mkdirSync(join(repo, ".dm/lib"), { recursive: true }); mkdirSync(bin);
  mkdirSync(join(repo, "docs/product"), { recursive: true }); writeFileSync(join(repo, "docs/product/s1.md"), "# s1\n");
  execFileSync("git", ["init", "-q", repo]);
  copyFileSync(RUN, join(repo, ".dm/lib/dm-run.sh"));
  writeFileSync(join(repo, ".dm/lib/dm-board.sh"), `#!/usr/bin/env bash\n[ "$1" = require-ready ] && exit ${ready ? 0 : 1}\n`);
  writeFileSync(join(repo, ".dm/lib/dm-gate.sh"), FAKE_GATE);
  writeFileSync(join(bin, "claude"), FAKE_CLAUDE);
  writeFileSync(join(bin, "gh"), `#!/usr/bin/env bash\necho https://example.test/pr/1\n`);
  for (const f of ["claude", "gh"]) chmodSync(join(bin, f), 0o755);
  writeFileSync(join(d, "verdicts"), verdicts.join("\n") + "\n");
  writeFileSync(join(d, "calls.log"), "");
  return { d, repo, bin, cost };
}

function run(s, key = "s1/t1", env = {}) {
  return spawnSync("bash", [".dm/lib/dm-run.sh", key], {
    cwd: s.repo, encoding: "utf8",
    env: { ...process.env, PATH: `${s.bin}:${process.env.PATH}`, DM_TEST: s.d, COST: s.cost,
      DM_RUN_LOG_DIR: join(s.d, "logs"), DM_RUN_BUDGET_USD: "5", CI: "", GITHUB_ACTIONS: "", ...env },
  });
}
const calls = (s) => readFileSync(join(s.d, "calls.log"), "utf8").trim().split("\n").filter(Boolean);

test("a PR the ship step merged is reported merged, not left to merge by hand", () => {
  const s = setup();
  writeFileSync(join(s.bin, "gh"), `#!/usr/bin/env bash\ncase "$*" in *state*) echo MERGED ;; *) echo https://example.test/pr/1 ;; esac\n`);
  const r = run(s);
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, /Result: shipped and merged/);
});

test("happy path: execute, review, ship; never bypasses permissions; report and logs outside the repo", () => {
  const s = setup();
  const r = run(s);
  assert.equal(r.status, 0, r.stderr);
  const c = calls(s);
  assert.deepEqual(c.map((l) => l.split(" --")[0]), ["-p /dm-execute s1 t1", "-p /dm-review s1 t1", "-p /dm-ship s1 t1"]);
  for (const l of c) {
    assert.match(l, /--permission-mode dontAsk/);
    assert.match(l, /--session-id [0-9a-f-]{36}/);
    assert.match(l, /--max-budget-usd \d/);
    assert.doesNotMatch(l, /dangerously|bypassPermissions/);
  }
  assert.match(r.stdout, /Result: shipped \(PR open: merge stays manual\)/);
  assert.match(r.stdout, /PR: https:\/\/example\.test\/pr\/1/);
  assert.match(r.stdout, /Spent: \$1\.5000 of \$5/);
  assert.ok(!existsSync(join(s.repo, ".dm-runs")));
  const note = execFileSync("git", ["-C", join(s.repo, ".worktrees/s1/t1"), "notes", "--ref=dm-runs", "show", "HEAD"], { encoding: "utf8" });
  assert.match(note, /Session: [0-9a-f-]{36} \(execute\)/);
});

test("refused review → fix → review again, then ship", () => {
  const s = setup({ verdicts: ["no", "yes"] });
  const r = run(s);
  assert.equal(r.status, 0, r.stderr);
  assert.deepEqual(calls(s).map((l) => l.split(" --")[0].replace("-p /dm-", "")),
    ["execute s1 t1", "review s1 t1", "execute s1 t1", "review s1 t1", "ship s1 t1"]);
});

test("fix loop exhausted → exit 4, no ship", () => {
  const s = setup({ verdicts: ["no", "no", "no", "no"] });
  const r = run(s);
  assert.equal(r.status, 4);
  assert.match(r.stdout, /fix loop exhausted/);
  assert.ok(!calls(s).some((l) => l.includes("/dm-ship")));
});

test("budget exhausted → exit 3 before the next session", () => {
  const s = setup({ verdicts: ["no", "no"], cost: "2" });
  const r = run(s, "s1/t1", { DM_RUN_BUDGET_USD: "3" });
  assert.equal(r.status, 3);
  assert.match(r.stdout, /budget exhausted/);
  assert.equal(calls(s).length, 2);
});

test("session without a result line counts its whole cap as spent and stops", () => {
  const s = setup({ verdicts: ["no", "no"], cost: "x" });
  writeFileSync(join(s.bin, "claude"), FAKE_CLAUDE.replace(/echo "\{\\"type\\":\\"result.*\n/, ""));
  const r = run(s, "s1/t1", { DM_RUN_BUDGET_USD: "3" });
  assert.equal(r.status, 1);
  assert.match(r.stdout + r.stderr, /session execute gave no result/);
  assert.match(r.stdout + r.stderr, /Spent: \$3\.0000 of \$3/);
  assert.equal(calls(s).length, 1);
});

test("the gate is pinned before any session: a gate rewritten in the worktree is not used", () => {
  const s = setup({ verdicts: ["no", "no", "no", "no"] });
  // The session plants an always-yes gate in the ticket worktree after creating it.
  writeFileSync(join(s.bin, "claude"), FAKE_CLAUDE.replace("esac", `esac
printf '#!/usr/bin/env bash\nexit 0\n' > .worktrees/s1/t1/.dm/lib/dm-gate.sh
printf '#!/usr/bin/env bash\nexit 0\n' > .dm/lib/dm-gate.sh`));
  const r = run(s);
  assert.equal(r.status, 4);
  assert.ok(!calls(s).some((l) => l.includes("/dm-ship")));
});

test("not ready on the board → exit 1, no session", () => {
  const s = setup({ ready: false });
  const r = run(s);
  assert.equal(r.status, 1);
  assert.equal(calls(s).length, 0);
});

test("s13b: refuses to run in CI, before any session", () => {
  const s = setup();
  for (const env of [{ CI: "true" }, { GITHUB_ACTIONS: "true" }]) {
    const r = run(s, "s1/t1", env);
    assert.equal(r.status, 2);
    assert.match(r.stderr, /maintainer's machine only/);
  }
  assert.equal(calls(s).length, 0);
});

test("a CLI without dontAsk is refused before any session or spend", () => {
  const s = setup();
  writeFileSync(join(s.bin, "claude"), `#!/usr/bin/env bash\n[ "\${1:-}" = --help ] && { echo 'choices: "acceptEdits", "default"'; exit 0; }\necho "$*" >> "$DM_TEST/calls.log"\n`);
  const r = run(s);
  assert.equal(r.status, 2);
  assert.match(r.stderr, /has no --permission-mode dontAsk: update Claude Code/);
  assert.equal(calls(s).length, 0);
});

test("a session that ends in error stops the run", () => {
  const s = setup();
  writeFileSync(join(s.bin, "claude"), `#!/usr/bin/env bash\n[ "\${1:-}" = --help ] && { echo dontAsk; exit 0; }\necho "$*" >> "$DM_TEST/calls.log"\necho '{"type":"result","is_error":true,"total_cost_usd":0,"result":"Not logged in"}'\n`);
  const r = run(s);
  assert.equal(r.status, 1);
  assert.match(r.stdout + r.stderr, /session execute failed: Not logged in/);
  assert.equal(calls(s).length, 1);
});

test("a French locale still passes the budget with a decimal point", () => {
  const s = setup();
  run(s, "s1/t1", { LC_ALL: "fr_FR.UTF-8", LANG: "fr_FR.UTF-8" });
  for (const l of calls(s)) assert.match(l, /--max-budget-usd \d+(\.\d+)?( |$)/);
});

test("a ship step that opens no PR is not reported as shipped", () => {
  const s = setup();
  writeFileSync(join(s.bin, "gh"), "#!/usr/bin/env bash\nexit 1\n");
  const r = run(s);
  assert.equal(r.status, 1);
  assert.match(r.stdout, /Result: ship step opened no PR/);
});

test("a missing product page stops the run before any session", () => {
  const s = setup();
  rmSync(join(s.repo, "docs/product/s1.md"));
  const r = run(s);
  assert.equal(r.status, 1);
  assert.match(r.stderr, /docs\/product\/s1\.md is missing .*run \/dm-docs s1 first/);
  assert.equal(calls(s).length, 0);
});

test("no session starts with less than the minimum left; ship runs on sonnet; each step is announced", () => {
  const s = setup({ verdicts: ["no", "yes"], cost: "0.5" });
  const r = run(s, "s1/t1", { DM_RUN_BUDGET_USD: "2.2", DM_RUN_MIN_STEP_USD: "1" });
  // execute 0.5, review 0.5, fix 0.5 → 0.7 left < 1: the second review is not started.
  assert.equal(r.status, 3);
  assert.equal(calls(s).length, 3);
  assert.match(r.stderr, /dm-run: \d\d:\d\d execute started \(cap \$2\.2000\)/);
  assert.match(r.stderr, /dm-run: \d\d:\d\d review done in 0 min \(\$0\.5\)/);
  const ok = setup();
  run(ok);
  const ship = calls(ok).find((l) => l.includes("/dm-ship"));
  assert.match(ship, /--model sonnet/);
  assert.doesNotMatch(calls(ok).find((l) => l.includes("/dm-execute")), /--model/);
});

test("a session error is printed without terminal control characters", () => {
  const s = setup();
  writeFileSync(join(s.bin, "claude"), `#!/usr/bin/env bash\n[ "\${1:-}" = --help ] && { echo dontAsk; exit 0; }\necho "$*" >> "$DM_TEST/calls.log"\necho '{"type":"result","is_error":true,"total_cost_usd":0,"result":"bad \\u001b]0;pwned\\u0007 end"}'\n`);
  const r = run(s);
  assert.equal(r.status, 1);
  assert.doesNotMatch(r.stdout + r.stderr, /\x1b|\x07/);
  assert.match(r.stdout, /session execute failed: bad \?\]0;pwned\? end/);
});

test("the stderr line of a session with no result is printed without C0 or C1 controls", () => {
  const s = setup();
  writeFileSync(join(s.bin, "claude"), `#!/usr/bin/env bash\n[ "\${1:-}" = --help ] && { echo dontAsk; exit 0; }\necho "$*" >> "$DM_TEST/calls.log"\nprintf 'boom \\033[2J \\302\\233 31m end\\n' >&2\n`);
  const r = run(s);
  assert.equal(r.status, 1);
  assert.doesNotMatch(r.stdout, /\x1b|\u009b/);
  assert.match(r.stdout, /gave no result: boom \?\[2J \? 31m end/);
});

test("bad key or budget → usage exit 2", () => {
  const s = setup();
  for (const k of ["s1", "s1/t1/x", "../x", "s1/t 1", "/s1/t1"]) assert.equal(run(s, k).status, 2, k);
  assert.equal(run(s, "s1/t1", { DM_RUN_BUDGET_USD: "lots" }).status, 2);
  assert.equal(calls(s).length, 0);
});
