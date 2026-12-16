// s08: dm-deps against a fake registry (no network).
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync } from "node:fs";
import { execFileSync, spawn } from "node:child_process";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const DEPS = join(ROOT, "src/lib/dm-deps.sh");
const daysAgo = (n) => new Date(Date.now() - n * 86400000).toISOString();

// npm: /<name>; PyPI: /pypi/<name>/json. Unknown → 404.
const NPM = {
  "left-pad": { time: { created: daysAgo(3000) }, repository: { url: "git+https://github.com/left-pad/left-pad.git" } },
  "@scope/tool": { time: { created: daysAgo(400) }, repository: "https://gitlab.com/scope/tool" },
  "fresh-pkg": { time: { created: daysAgo(2) }, repository: { url: "https://github.com/x/fresh" } },
  "no-repo": { time: { created: daysAgo(900) } },
};
const PYPI = {
  requests: { info: { project_urls: { Source: "https://github.com/psf/requests" } }, releases: { "0.2": [{ upload_time_iso_8601: daysAgo(5000) }] } },
  "brand-new": { info: { project_urls: {} }, releases: { "0.1": [{ upload_time_iso_8601: daysAgo(1) }] } },
};
let server, url;
before(async () => {
  server = createServer((req, res) => {
    const p = decodeURIComponent(req.url.slice(1));
    const m = p.match(/^pypi\/([^/]+)\/json$/);
    const body = m ? PYPI[m[1]] : NPM[p];
    res.writeHead(body ? 200 : 404, { "content-type": "application/json" });
    res.end(JSON.stringify(body ?? { error: "not found" }));
  });
  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  url = `http://127.0.0.1:${server.address().port}`;
});
after(() => server.close());

function repo(files) {
  const d = mkdtempSync(join(tmpdir(), "dm-deps-"));
  const git = (...a) => execFileSync("git", a, { cwd: d, stdio: "pipe" });
  git("init", "-q", "-b", "next");
  git("config", "user.email", "t@t");
  git("config", "user.name", "t");
  writeFileSync(join(d, "package.json"), JSON.stringify({ dependencies: { "left-pad": "^1" } }));
  writeFileSync(join(d, "requirements.txt"), "requests==2.0\n");
  git("add", "-A");
  git("commit", "-qm", "base");
  git("checkout", "-q", "-b", "feature/s01-x/t01-y");
  for (const [f, c] of Object.entries(files)) { mkdirSync(dirname(join(d, f)), { recursive: true }); writeFileSync(join(d, f), c); }
  git("add", "-A");
  return d;
}
// Async run: the fake registry lives in this process, so the child must not block the event loop.
const run = (d, extraEnv = {}, ...a) => new Promise((resolve) => {
  const p = spawn("bash", [DEPS, ...a], { cwd: d, env: { ...process.env, CI: "", NPM_REGISTRY: url, PYPI_URL: url, ...extraEnv } });
  let out = "";
  p.stdout.on("data", (b) => (out += b));
  p.stderr.on("data", (b) => (out += b));
  p.on("close", (status) => resolve({ status, out }));
});

test("no dependency added → ok", async () => {
  const r = await run(repo({}));
  assert.equal(r.status, 0, r.out);
  assert.match(r.out, /no dependency added/);
});

test("an existing, old package with a source repository passes (npm alias and scoped name)", async () => {
  const d = repo({ "package.json": JSON.stringify({ dependencies: { "left-pad": "^1", "@scope/tool": "^2", pad: "npm:left-pad@^1" } }) });
  const r = await run(d);
  assert.equal(r.status, 0, r.out);
  assert.match(r.out, /ok {3}npm:@scope\/tool/);
});

test("an invented package fails", async () => {
  const r = await run(repo({ "package.json": JSON.stringify({ dependencies: { "left-pad": "^1", "lefft-pad": "^1" } }) }));
  assert.equal(r.status, 1);
  assert.match(r.out, /FAIL npm:lefft-pad \(package\.json\): no such package/);
});

test("a package first released less than N days ago fails; --min-age moves the line", async () => {
  const d = repo({ "package.json": JSON.stringify({ dependencies: { "left-pad": "^1", "fresh-pkg": "^1" } }) });
  const r = await run(d);
  assert.equal(r.status, 1);
  assert.match(r.out, /FAIL npm:fresh-pkg .*2 day\(s\) ago < 7/);
  assert.equal((await run(d, {}, "--min-age", "1")).status, 0);
  assert.equal((await run(d, { DEPS_MIN_AGE_DAYS: "1" })).status, 0);
});

test("no source repository is a warning, not a failure", async () => {
  const r = await run(repo({ "package.json": JSON.stringify({ dependencies: { "left-pad": "^1", "no-repo": "^1" } }) }));
  assert.equal(r.status, 0, r.out);
  assert.match(r.out, /WARN npm:no-repo .*no source repository/);
});

test("Python: requirements and pyproject (project, optional, poetry), normalized names", async () => {
  const d = repo({
    "requirements.txt": "requests==2.0\nBrand_New>=0.1  # new\n",
    "pyproject.toml": '[project]\nname = "x"\ndependencies = [\n  "requests>=2",\n  "ghost-lib",\n]\n[tool.poetry.dependencies]\npython = "^3.11"\n',
  });
  const r = await run(d);
  assert.equal(r.status, 1);
  assert.match(r.out, /FAIL pypi:brand-new \(requirements\.txt\): first released/);
  assert.match(r.out, /FAIL pypi:ghost-lib \(pyproject\.toml\): no such package/);
  assert.doesNotMatch(r.out, /pypi:python|pypi:requests/);
});

test("local deps are skipped; --staged reads the index", async () => {
  const d = repo({ "package.json": JSON.stringify({ dependencies: { "left-pad": "^1", mine: "file:../mine", ws: "workspace:*" } }) });
  assert.equal((await run(d)).status, 0);
  writeFileSync(join(d, "package.json"), JSON.stringify({ dependencies: { "left-pad": "^1", "lefft-pad": "^1" } }));
  assert.equal((await run(d, {}, "--staged")).status, 0, "unstaged typo not in the commit");
  assert.equal((await run(d)).status, 1, "working tree has it");
});

test("a new dependency from git, a URL or another index fails; an old one does not", async () => {
  const d = repo({
    "package.json": JSON.stringify({ dependencies: { "left-pad": "^1", gh: "user/repo#main", tar: "https://x.test/a.tgz" } }),
    "requirements.txt": "requests==2.0\n--extra-index-url https://evil.test/simple\nfoo @ https://evil.test/foo.whl\n-e git+https://x.test/r.git#egg=r\n-e ./local\n",
  });
  const r = await run(d);
  assert.equal(r.status, 1);
  for (const what of [/remote:npm gh → user\/repo#main/, /remote:npm tar → https/, /remote:pip --extra-index-url/, /remote:pip foo @ https/, /remote:pip -e git\+/]) {
    assert.match(r.out, what);
  }
  assert.doesNotMatch(r.out, /local/);
});

test("#49: only a registry range, dist-tag or npm: alias counts as registry; paths, tarballs, protocols are remote", async () => {
  const d = repo({ "package.json": JSON.stringify({ dependencies: {
    "left-pad": "^1", tagged: "latest", al: "npm:left-pad@^1",
    rel: "../vendor/x", abs: "/opt/x", home: "~/x", dot: ".", dots: "..", tilde: "~1.2", tgz: "./x-1.0.0.tgz", ftgz: "file:x.tgz", odd: "foo:bar",
  } }) });
  const r = await run(d);
  assert.equal(r.status, 1);
  for (const n of ["rel", "abs", "home", "dot", "dots", "tgz", "ftgz", "odd"]) assert.match(r.out, new RegExp(`remote:npm ${n} → `), n);
  for (const n of ["left-pad", "tagged", "al", "tilde"]) assert.doesNotMatch(r.out, new RegExp(`remote:npm ${n} `), n);
});

test("#49: Python index changes and uv / poetry sources are remote", async () => {
  const d = repo({
    "pyproject.toml": [
      "[project]", 'dependencies = ["requests"]',
      "[tool.uv]", 'extra-index-url = ["https://evil.test/extra"]',
      "[tool.uv.sources]", 'requests = { index = "private" }', '"quoted" = { git = "https://x.test/q.git" }', 'mine = { path = "../mine" }',
      "[tool.uv.sources.sub]", 'git = "https://x.test/sub.git"',
      "[[tool.uv.index]]", 'name = "private"', 'url = "https://evil.test/simple"',
      "[tool.poetry.dependencies]", 'requests = { version = "2", source = "private" }',
    ].join("\n") + "\n",
    "Pipfile": '[[source]]\nurl = "https://evil.test/pypi"\nname = "x"\n[packages]\nrequests = "*"\n',
  });
  const r = await run(d);
  assert.equal(r.status, 1);
  for (const what of [/remote:uv source requests = /, /remote:uv source quoted = /, /remote:uv source sub = /, /remote:uv extra-index-url = /, /remote:index tool\.uv\.index https:\/\/evil\.test\/simple/, /remote:requests = \{"version":"2","source"/, /remote:index source https:\/\/evil\.test\/pypi/]) {
    assert.match(r.out, what);
  }
  assert.doesNotMatch(r.out, /uv source mine/);
});

test("TOML is read by tomllib: dotted keys, quoted or spaced headers cannot hide a source", async () => {
  const dotted = repo({ "pyproject.toml": [
    "[project]", 'dependencies = ["requests"]',
    "[tool]", 'uv.sources.requests = { git = "https://x.test/a.git" }', 'uv.index-url = "https://evil.test/simple"',
  ].join("\n") + "\n" });
  const r1 = await run(dotted);
  assert.equal(r1.status, 1);
  for (const what of [/remote:uv source requests = /, /remote:uv index-url = /]) assert.match(r1.out, what);
  const quoted = repo({ "pyproject.toml": [
    "[project]", 'dependencies = ["requests"]',
    '[ tool . "uv" . sources ]', 'requests = { url = "https://x.test/b.whl" }', 'mine = { path = "../mine" }',
  ].join("\n") + "\n" });
  const r2 = await run(quoted);
  assert.equal(r2.status, 1);
  assert.match(r2.out, /remote:uv source requests = /);
  assert.doesNotMatch(r2.out, /mine/);
});

test("spec tables are deny by default: file, editable without path, unknown keys are remote", async () => {
  const d = repo({ "Pipfile": [
    "[packages]", 'requests = { version = "*", markers = "os_name == \'posix\'" }',
    'arch = { file = "https://x.test/arch.tar.gz" }', 'ed = { editable = true, ref = "main" }', 'odd = { mirror = "https://x.test" }',
    'mine = { path = ".", editable = true }',
  ].join("\n") + "\n" });
  const r = await run(d);
  assert.equal(r.status, 1);
  for (const n of ["arch", "ed", "odd"]) assert.match(r.out, new RegExp(`remote:${n} = `), n);
  assert.doesNotMatch(r.out, /remote:requests|remote:mine/);
});

test("TOML that python3 cannot read fails closed", async () => {
  const d = repo({ "pyproject.toml": "[project\ndependencies = [\n" });
  const r = await run(d);
  assert.equal(r.status, 1);
  assert.match(r.out, /cannot read pyproject\.toml: needs python3 ≥ 3\.11 \(tomllib\) and valid TOML/);
});

test("requirements includes are followed; poetry dev and subtables, Pipfile and setup.cfg are read", async () => {
  const d = repo({
    "requirements.txt": "requests==2.0\n-r requirements/extra.in\n",
    "requirements/extra.in": "ghost-a\n",
    "pyproject.toml": '[tool.poetry.dev-dependencies]\nghost-b = "^1"\n[tool.poetry.dependencies.ghost-c]\nversion = "^1"\n[project]\ndependencies = [\n  "requests[socks]>=2",\n  "ghost-d",\n]\n',
    Pipfile: '[packages]\nghost-e = "*"\nmine = { path = "." }\n',
    "setup.cfg": "[options]\ninstall_requires =\n    ghost-f>=1\n    requests\n",
  });
  const r = await run(d);
  assert.equal(r.status, 1);
  for (const n of ["a", "b", "c", "d", "e", "f"]) assert.match(r.out, new RegExp(`FAIL pypi:ghost-${n} `), n);
  assert.doesNotMatch(r.out, /pypi:mine|pypi:requests/);
});

test("registry unreachable: warning locally, failure in CI", async () => {
  const d = repo({ "package.json": JSON.stringify({ dependencies: { "left-pad": "^1", other: "^1" } }) });
  const off = { NPM_REGISTRY: "http://127.0.0.1:9", PYPI_URL: "http://127.0.0.1:9" };
  const local = await run(d, off);
  assert.equal(local.status, 0);
  assert.match(local.out, /WARN npm:other .*registry unreachable/);
  assert.equal((await run(d, { ...off, CI: "true" })).status, 1);
});

test("wiring: CI gate, implementer, quality-bar, plan template, permissions", () => {
  const wf = readFileSync(join(ROOT, "src/workflows/dm-gate.yml"), "utf8");
  assert.match(wf, /DEPS_MIN_AGE_DAYS: 7/);
  assert.match(wf, /bash \.dm\/lib\/dm-deps\.sh --base "\$BASE_SHA"/);
  assert.match(readFileSync(join(ROOT, "src/agents/implementer.md"), "utf8"), /bash \.dm\/lib\/dm-deps\.sh --staged/);
  const qb = readFileSync(join(ROOT, "src/skills/quality-bar/SKILL.md"), "utf8");
  assert.match(qb, /`dm-deps` failure is \*\*critical\*\*/);
  assert.match(qb, /dependency the plan does not name and justify is \*\*major\*\*/);
  assert.match(readFileSync(join(ROOT, "src/templates/plan.md"), "utf8"), /\*\*new dependencies:\*\*/);
  assert.match(readFileSync(join(ROOT, "src/permissions.txt"), "utf8"), /^Bash\(bash \.dm\/lib\/dm-deps\.sh:\*\)$/m);
});
