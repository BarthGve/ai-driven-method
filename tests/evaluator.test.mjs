// s12: evaluator agent — blind behavior check wired into /dm-review.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const read = (p) => readFileSync(join(ROOT, p), "utf8");
const EV = read("src/agents/evaluator.md");

test("evaluator has no Write or Edit tool", () => {
  const tools = EV.match(/^tools: (.*)$/m)[1].split(",").map((t) => t.trim());
  assert.deepEqual(tools.sort(), ["Bash", "Glob", "Grep", "Read"]);
  assert.ok(!tools.includes("Write") && !tools.includes("Edit"));
});

test("evaluator: blind to the code, dm-port, full oracle, Playwright for UI, stops what it started", () => {
  assert.match(EV, /do \*\*not\*\* receive the diff, the\s+implementer's report or the reviewer's round/);
  assert.match(EV, /bash \.dm\/lib\/dm-port\.sh/);
  assert.match(EV, /all of them, not a sample/);
  assert.match(EV, /Playwright\s+scenario/);
  assert.match(EV, /Stop everything you started/);
  assert.match(EV, /^Evaluator verdict: pass \| fail$/m);
});

test("dm-review calls the evaluator after the reviewer; fail forces Ship allowed: no and counts as a round", () => {
  const r = read("src/commands/dm-review.md");
  assert.ok(r.indexOf("subagent_type: reviewer") < r.indexOf("subagent_type: evaluator"));
  assert.match(r, /Never the diff, the implementer's report or the reviewer's round/);
  assert.match(r, /`Evaluator verdict: fail` forces `Ship allowed: no`[^\n]*counts toward the bounded fix loop/);
  assert.match(r, /No block or no verdict line → treat it as `fail`/);
});
