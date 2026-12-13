import { existsSync, readFileSync, mkdtempSync, writeFileSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import assert from "node:assert/strict";

const required = [
  "dm-prd", "dm-init", "dm-stories", "dm-stories-review", "dm-architect",
  "dm-design-system", "dm-research", "dm-design", "dm-plan", "dm-docs",
  "dm-execute", "dm-review", "dm-ship", "dm-release", "dm-orchestrator",
  "dm-status", "dm-help", "dm-continue", "dm-feature",
];

test("all dv commands exist", () => {
  for (const n of required) {
    assert.ok(existsSync(`src/commands/${n}.md`), n);
  }
});

test("stories creates parent US only", () => {
  assert.match(readFileSync("src/commands/dm-stories.md", "utf8"), /issue-create-us/);
});

test("plan creates child tickets with size and person-day estimates", () => {
  const t = readFileSync("src/commands/dm-plan.md", "utf8");
  assert.match(t, /issue-create-ticket/);
  assert.match(t, /estimate/i);
  assert.match(t, /size/i);
  assert.match(t, /XS|S|M|L|XL/);
  assert.match(t, /0\.5/);
});

test("research does not require ready", () => {
  assert.doesNotMatch(readFileSync("src/commands/dm-research.md", "utf8"), /require-ready/);
});

test("execute requires child ready", () => {
  assert.match(readFileSync("src/commands/dm-execute.md", "utf8"), /require-ready/);
});

test("review and ship require child ready", () => {
  assert.match(readFileSync("src/commands/dm-review.md", "utf8"), /require-ready/);
  assert.match(readFileSync("src/commands/dm-ship.md", "utf8"), /require-ready/);
});

test("prd next step is dm-init", () => {
  const t = readFileSync("src/commands/dm-prd.md", "utf8");
  assert.match(t, /Next step: \/dm-init/);
  assert.doesNotMatch(t, /Next step: \/dm-stories/);
});

test("release tags main SHA, refuses double bump, documents squash-merge", () => {
  const t = readFileSync("src/commands/dm-release.md", "utf8");
  assert.match(t, /git fetch origin main/);
  assert.match(t, /git rev-parse origin\/main/);
  assert.match(t, /git tag "v\$\{ver\}" "\$main_sha"/);
  assert.match(t, /already in flight/);
  assert.match(t, /squash-merge|pr merge --squash/i);
});

test("ship sets test status", () => {
  assert.match(readFileSync("src/commands/dm-ship.md", "utf8"), /status-set .*test/);
});

test("release bumps version and wiki", () => {
  const t = readFileSync("src/commands/dm-release.md", "utf8");
  assert.match(t, /dm-version\.sh bump/);
  assert.match(t, /dm-wiki\.sh publish/);
});

test("continue is read-only on the board and writes onboarding.md", () => {
  const t = readFileSync("src/commands/dm-continue.md", "utf8");
  assert.match(t, /docs\/onboarding\.md/);
  assert.doesNotMatch(t, /require-ready/);
  assert.doesNotMatch(t, /issue-create-us|issue-create-ticket|status-set/);
});

test("continue is fail-closed on an empty repo and on an already-framed project", () => {
  const t = readFileSync("src/commands/dm-continue.md", "utf8");
  assert.match(t, /STOP/);
  assert.match(t, /docs\/prd\.md/);
});

test("continue hands off to dm-prd", () => {
  assert.match(readFileSync("src/commands/dm-continue.md", "utf8"), /Next step: \/dm-prd/);
});

test("prd offers a brownfield mode fed by onboarding.md", () => {
  const t = readFileSync("src/commands/dm-prd.md", "utf8");
  assert.match(t, /brownfield/i);
  assert.match(t, /docs\/onboarding\.md/);
});

test("stories adopts an issue mapped by onboarding.md, with confirmation", () => {
  const t = readFileSync("src/commands/dm-stories.md", "utf8");
  assert.match(t, /docs\/onboarding\.md/);
  assert.match(t, /issue-create-us/);
  assert.match(t, /issue-adopt/);
  assert.match(t, /confirm/i);
});

test("status and help route an existing project to dm-continue", () => {
  assert.match(readFileSync("src/commands/dm-status.md", "utf8"), /\/dm-continue/);
  assert.match(readFileSync("src/commands/dm-help.md", "utf8"), /\/dm-continue/);
});

test("design offers the native /design canvas path and keeps the file gate", () => {
  const t = readFileSync("src/commands/dm-design.md", "utf8");
  // Claude Code ships /design; on Claude the canvas is drafted in session instead
  // of the manual brief round-trip.
  assert.match(t, /\/design\b/);
  assert.match(t, /\.dc\.html/);
  // The published Artifact is never the deliverable: the pipeline gate reads files.
  assert.match(t, /docs\/designs\/<id>\.md/);
  assert.match(t, /Artifact/);
  // Tokens are injected, never guessed, on every path.
  assert.match(t, /docs\/design-system\.md/);
  // Codex and Grok have no /design: they keep the brief.
  assert.match(t, /Codex|Grok/);
});

test("doc records that the native design canvas is Claude-only", () => {
  const t = readFileSync("DOC.md", "utf8");
  assert.match(t, /\/design/);
  assert.match(t, /canvas/i);
});

test("orchestrator routes a project that predates driven to dm-continue", () => {
  const t = readFileSync("src/commands/dm-orchestrator.md", "utf8");
  assert.match(t, /\/dm-continue/);
  assert.match(t, /\/dm-prd/);
});

test("stories-review judges a feature against the shipped product", () => {
  const t = readFileSync("src/skills/stories-review/SKILL.md", "utf8");
  assert.match(t, /shipped/i);
  assert.match(t, /duplicat/i);
  // the closing contract lives in the agent, not the skill — it must not move
  assert.match(readFileSync("src/agents/stories-reviewer.md", "utf8"), /Stories ready/);
});

test("feature amends the PRD and appends stories without rewriting them", () => {
  const t = readFileSync("src/commands/dm-feature.md", "utf8");
  assert.match(t, /## Amendements/);
  assert.match(t, /append/i);
  assert.doesNotMatch(t, /rewrite docs\/stories\.md/i);
  assert.match(t, /issue-create-us/);
});

test("feature gates architecture on an explicit enumeration", () => {
  const t = readFileSync("src/commands/dm-feature.md", "utf8");
  for (const trigger of [/runtime dependency/i, /provider/i, /migration/i, /authorization/i, /queue/i]) {
    assert.match(t, trigger);
  }
  assert.match(t, /\/dm-architect/);
  assert.match(t, /\/dm-research/);
});

test("feature review does not clobber the framing review signal", () => {
  const t = readFileSync("src/commands/dm-feature.md", "utf8");
  assert.match(t, /docs\/reviews\/features\//);
  assert.match(t, /stories-reviewer/);
  assert.doesNotMatch(t, /write .*docs\/reviews\/stories\.md/i);
});

test("feature is fail-closed without a PRD or a breakdown", () => {
  const t = readFileSync("src/commands/dm-feature.md", "utf8");
  assert.match(t, /STOP/);
  assert.match(t, /docs\/prd\.md/);
  assert.match(t, /docs\/stories\.md/);
});

test("status and help route a fully shipped product to dm-feature", () => {
  assert.match(readFileSync("src/commands/dm-status.md", "utf8"), /\/dm-feature/);
  assert.match(readFileSync("src/commands/dm-help.md", "utf8"), /\/dm-feature/);
});

test("release bumps through a PR into protected next, never a direct push", () => {
  const t = readFileSync("src/commands/dm-release.md", "utf8");
  assert.match(t, /HEAD:refs\/heads\/release\/v\$\{ver\}/);
  assert.match(t, /gh pr create --base next --head "release\/v\$\{ver\}"/);
  assert.match(t, /no checks reported/);
  // checks register after the PR opens: "no checks reported" is retried, not taken as "none" at once
  assert.match(t, /for _ in \$\(seq \d+\)[\s\S]*no checks reported[\s\S]*sleep/);
  assert.doesNotMatch(t, /git push origin next\b(?!:)/);
  assert.doesNotMatch(t, /Push `next`/);
  assert.doesNotMatch(t, /reset --hard/);
});

test("ship rebases a conflicting ticket and waits for checks before an auto merge", () => {
  const t = readFileSync("src/commands/dm-ship.md", "utf8");
  assert.match(t, /git merge-tree --write-tree --quiet origin\/next HEAD/);
  assert.match(t, /git rebase origin\/next/);
  assert.match(t, /git rebase --abort/);
  assert.match(t, /--force-with-lease/);
  const auto = t.slice(t.indexOf("- **auto**"));
  assert.ok(auto.indexOf("gh pr checks") >= 0 && auto.indexOf("gh pr checks") < auto.indexOf("gh pr merge"), "checks before merge");
  assert.match(auto, /no checks reported[\s\S]*sleep/);
});

test("git merge-tree --quiet tells a conflicting branch from one merely behind", () => {
  const d = mkdtempSync(join(tmpdir(), "mt-"));
  const git = (...a) => spawnSync("git", a, { cwd: d, encoding: "utf8" });
  git("init", "-q", "-b", "next");
  git("config", "user.email", "t@t"); git("config", "user.name", "t");
  writeFileSync(join(d, "journal.json"), "[1]\n"); writeFileSync(join(d, "other.ts"), "a\n");
  git("add", "-A"); git("commit", "-qm", "base");
  git("branch", "ticket");
  writeFileSync(join(d, "journal.json"), "[1,2]\n"); git("commit", "-qam", "other ticket: migration 2");
  git("switch", "-q", "ticket");
  writeFileSync(join(d, "other.ts"), "b\n"); git("commit", "-qam", "disjoint");
  assert.equal(git("merge-tree", "--write-tree", "--quiet", "next", "HEAD").status, 0);
  writeFileSync(join(d, "journal.json"), "[1,3]\n"); git("commit", "-qam", "my migration");
  assert.equal(git("merge-tree", "--write-tree", "--quiet", "next", "HEAD").status, 1);
});

test("ship closes the ticket Issue after test; release closes the story", () => {
  const ship = readFileSync("src/commands/dm-ship.md", "utf8");
  const cleanup = ship.slice(ship.indexOf("## Final step — Cleanup"));
  assert.ok(cleanup.indexOf("status-set <story-id>/<ticket-id> test") < cleanup.indexOf("issue-close <story-id>/<ticket-id>"));
  assert.match(readFileSync("src/commands/dm-release.md", "utf8"), /issue-close <story-id>\n/);
});

// ---------------------------------------------------------------- bounded fix loop (s04)

const FLOW_TEXTS = [
  "src/commands/dm-execute.md", "src/agents/reviewer.md",
  "src/agents/implementer.md", "src/skills/tdd-skill/SKILL.md",
];

test("flow texts cite the gate's MAX_FIX_ROUNDS", () => {
  const max = readFileSync("src/hooks/dm-gate.sh", "utf8").match(/^MAX_FIX_ROUNDS=(\d+)$/m)[1];
  for (const p of FLOW_TEXTS) {
    const cited = [...readFileSync(p, "utf8").matchAll(/(\d+) refused rounds/g)].map((m) => m[1]);
    assert.ok(cited.length > 0, p);
    assert.deepEqual([...new Set(cited)], [max], p);
  }
});

test("dm-execute checks rounds-ok before marking in progress, and stops without the implementer", () => {
  const t = readFileSync("src/commands/dm-execute.md", "utf8");
  assert.ok(t.indexOf("dm-gate.sh rounds-ok <story-id>/<ticket-id>") < t.indexOf('status-set <story-id>/<ticket-id> "in progress"'));
  const step = t.match(/^3\. Bounded fix loop.*$/m)[0];
  assert.match(step, /without invoking the implementer/);
  assert.match(step, /without touching the board/);
  assert.match(step, /Stop diagnosis/);
});

test("reviewer writes the stop diagnosis", () => {
  const t = readFileSync("src/agents/reviewer.md", "utf8");
  for (const s of ["### Stop diagnosis", "recurring findings", "blocking hypothesis", "decision expected"]) {
    assert.ok(t.includes(s), s);
  }
});

test("review template quotes the arbitration line without triggering the gate", () => {
  const t = readFileSync("src/templates/review-checklist.md", "utf8");
  assert.ok(t.includes("Arbitration: retry"));
  assert.doesNotMatch(t, /^Arbitration:\s*retry\s*$/m);
  assert.doesNotMatch(t, /^Ship allowed:\s*no\s*$/m);
});

test("orchestrator keeps its 2 per drive under the ticket-wide cap", () => {
  assert.match(readFileSync("src/commands/dm-orchestrator.md", "utf8"), /at most 2 per drive, under the ticket-wide cap of 5 refused rounds/);
});
