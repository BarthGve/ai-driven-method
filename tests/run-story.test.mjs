// dm-run-story: waves of independent tickets, dependencies, failures, board state. dm-run and the board are fakes.
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, copyFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { spawnSync, execFileSync } from "node:child_process";

const SCRIPT = join(dirname(fileURLToPath(import.meta.url)), "../src/lib/dm-run-story.sh");

// Fake dm-run: logs start/end, sleeps a little so parallel runs overlap, fails for tickets listed in $FAIL.
const FAKE_RUN = `#!/usr/bin/env bash
t="\${1#*/}"
echo "start $t" >> "$DM_TEST/events"
sleep 0.4
echo "end $t" >> "$DM_TEST/events"
case " $FAIL " in *" $t "*) exit 1 ;; esac
exit 0
`;

function setup(tickets, board = {}) {
  const d = mkdtempSync(join(tmpdir(), "dm-run-story-"));
  const repo = join(d, "repo");
  mkdirSync(join(repo, ".dm/lib"), { recursive: true }); mkdirSync(join(repo, "docs/plans"), { recursive: true });
  execFileSync("git", ["init", "-q", repo]);
  copyFileSync(SCRIPT, join(repo, ".dm/lib/dm-run-story.sh"));
  writeFileSync(join(repo, ".dm/lib/dm-run.sh"), FAKE_RUN);
  writeFileSync(join(repo, ".dm/lib/dm-board.sh"),
    `#!/usr/bin/env bash\n[ "$1" = status-get ] && grep "^$2 " "$DM_TEST/board" | cut -d' ' -f2\nexit 0\n`);
  writeFileSync(join(d, "board"), Object.entries(board).map(([k, v]) => `s1/${k} ${v}\n`).join(""));
  writeFileSync(join(repo, "docs/plans/s1.md"), "# s1\n## Tickets (ordered)\n" + Object.entries(tickets)
    .map(([t, dep]) => `### ${t}\n- **size:** S\n- **depends on:** ${dep}\n- **scope:** x\n\nTasks:\n1. [ ] x\n`).join("\n"));
  return { d, repo };
}
function run(s, env = {}) {
  return spawnSync("bash", [".dm/lib/dm-run-story.sh", "s1"], {
    cwd: s.repo, encoding: "utf8",
    env: { ...process.env, DM_TEST: s.d, DM_RUN_LOG_DIR: join(s.d, "logs"), FAIL: "", ...env },
  });
}
const events = (s) => readFileSync(join(s.d, "events"), "utf8").trim().split("\n");

test("independent tickets run in the same wave; a dependent one waits for its dependency", () => {
  const s = setup({ "t01-a": "none", "t02-b": "none", "t03-c": "t01-a, t02-b" });
  const r = run(s);
  assert.equal(r.status, 0, r.stderr);
  const e = events(s);
  assert.deepEqual(e.slice(0, 2).sort(), ["start t01-a", "start t02-b"]);   // both started before either ended
  assert.equal(e.indexOf("start t03-c"), 4);                                 // after both ended
  assert.match(r.stdout, /t01-a\tok\nt02-b\tok\nt03-c\tok/);
});

test("DM_RUN_PARALLEL=1 runs one ticket at a time", () => {
  const s = setup({ "t01-a": "none", "t02-b": "none" });
  assert.equal(run(s, { DM_RUN_PARALLEL: "1" }).status, 0);
  assert.deepEqual(events(s), ["start t01-a", "end t01-a", "start t02-b", "end t02-b"]);
});

test("a failed ticket skips its dependents, not the independent ones", () => {
  const s = setup({ "t01-a": "none", "t02-b": "t01-a", "t03-c": "none", "t04-d": "`t02-b`" });
  const r = run(s, { FAIL: "t01-a" });
  assert.equal(r.status, 1);
  assert.match(r.stdout, /t01-a\tfailed\nt02-b\tskipped\nt03-c\tok\nt04-d\tskipped/);
  assert.ok(!events(s).includes("start t02-b"));
});

test("a ticket already in test or shipped is not rerun and counts as delivered", () => {
  const s = setup({ "t01-a": "none", "t02-b": "t01-a" }, { "t01-a": "test" });
  const r = run(s);
  assert.equal(r.status, 0, r.stderr);
  assert.deepEqual(events(s), ["start t02-b", "end t02-b"]);
});

test("an unknown dependency stops without running anything it blocks", () => {
  const s = setup({ "t01-a": "t09-ghost" });
  const r = run(s);
  assert.equal(r.status, 1);
  assert.match(r.stderr, /no ticket can start/);
  assert.match(r.stdout, /t01-a\tskipped/);
});

test("a ticket or dependency id that is not a plain tNN-slug is refused before anything runs", () => {
  for (const [t, dep] of [["t01-../../evil", "none"], ["t01-a", "t02-b/../x"], ["t01-a", "x1-b"]]) {
    const s = setup({ [t]: dep });
    const r = run(s);
    assert.equal(r.status, 2, `${t} ${dep}`);
    assert.match(r.stderr, /bad ticket id/);
    assert.throws(() => events(s));
  }
});

test("a glob in an id is not expanded against the repository's files", () => {
  const s = setup({ "t01-a": "t0*" });
  writeFileSync(join(s.repo, "t01-file"), "");   // would make t0* expand to a valid-looking id
  const r = run(s);
  assert.equal(r.status, 2);
  assert.match(r.stderr, /bad ticket id 't0\*'/);
});

test("bad story id or parallel value → usage exit 2", () => {
  const s = setup({ "t01-a": "none" });
  assert.equal(spawnSync("bash", [".dm/lib/dm-run-story.sh", "../x"], { cwd: s.repo }).status, 2);
  assert.equal(run(s, { DM_RUN_PARALLEL: "0" }).status, 2);
});
