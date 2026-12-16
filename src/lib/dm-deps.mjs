// dm-deps — check every dependency a branch adds: it exists on its registry, its first release is at least
// N days old, and it points to a source repository (warning only). Closes the door to invented packages
// ("slopsquatting") and to packages registered yesterday.
// Usage: node dm-deps.mjs [--base <rev>] [--min-age <days>] [--staged]
//   --base     the revision to compare with (CI: the PR base). Default: merge-base of HEAD with next, origin/next,
//              main or origin/main, the first that exists.
//   --min-age  N days (default $DEPS_MIN_AGE_DAYS, else 7).
//   --staged   read the manifests from the index (before a commit) instead of the working tree.
// Manifests: every tracked package.json (outside node_modules), pyproject.toml, Pipfile, setup.cfg and
// requirements files (requirements*.txt|in, requirements/**), following -r/-c includes. A new dependency taken
// from git, a URL or another index fails: no registry vouches for it.
// Registries, read-only and without a token: $NPM_REGISTRY (https://registry.npmjs.org), $PYPI_URL (https://pypi.org).
// No network: a warning locally, a failure in CI ($CI set) — the CI is the gate.
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";

const args = process.argv.slice(2);
const opt = (name) => { const i = args.indexOf(name); return i >= 0 ? args[i + 1] : undefined; };
const minAge = Number(opt("--min-age") ?? process.env.DEPS_MIN_AGE_DAYS ?? 7);
if (!Number.isFinite(minAge) || minAge < 0) { console.error("dm-deps: --min-age must be a number of days"); process.exit(2); }
const NPM = (process.env.NPM_REGISTRY || "https://registry.npmjs.org").replace(/\/$/, "");
const PYPI = (process.env.PYPI_URL || "https://pypi.org").replace(/\/$/, "");
const inCI = !!process.env.CI;

const git = (...a) => execFileSync("git", a, { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] });
const tryGit = (...a) => { try { return git(...a); } catch { return null; } };

let base = opt("--base");
if (!base) {
  for (const ref of ["next", "origin/next", "main", "origin/main"]) {
    const mb = tryGit("merge-base", "HEAD", ref);
    if (mb) { base = mb.trim(); break; }
  }
}
if (!base || !tryGit("rev-parse", "--verify", "--quiet", `${base}^{commit}`)) {
  console.error("dm-deps: no base revision to compare with (pass --base <rev>)"); process.exit(2);
}

const MANIFEST = /(^|\/)(package\.json|pyproject\.toml|Pipfile|setup\.cfg|requirements[^/]*\.(txt|in))$|(^|\/)requirements\/.*\.(txt|in)$/;
const files = git("ls-files").split("\n").filter((f) => MANIFEST.test(f) && !f.includes("node_modules/"));
const show = (rev, f) => (rev ? tryGit("show", `${rev}:${f}`) : tryGit("show", `:${f}`)) ?? "";

// ---- parsers: a Set of "npm:<name>", "pypi:<name>", or "remote:<what>" for a dependency taken from outside
// the registries (git, URL, other index): those cannot be checked here, so a new one fails.
const remote = (what) => `remote:${what}`;
function npmDeps(text) {
  const out = new Set();
  let j; try { j = JSON.parse(text || "{}"); } catch { return out; }
  for (const k of ["dependencies", "devDependencies", "optionalDependencies", "peerDependencies"]) {
    for (const [name, spec] of Object.entries(j[k] || {})) {
      const s = String(spec).trim();
      const tarball = /\.(tgz|tar\.gz|tar)$/i.test(s);
      if (/^(file:|link:|workspace:|portal:)/.test(s) && !tarball) continue; // local code, reviewed in the diff
      const alias = s.match(/^npm:((?:@[^/@]+\/)?[^@]+)(@[\w.^~<>=*|\s-]*)?$/); // "npm:real-name@^1"
      // Allowlist: a semver range or a dist-tag (no "/", ":", path or archive). Anything else — git, URL,
      // GitHub shorthand, local path or tarball, unknown protocol — cannot be checked here: remote.
      if (!alias && (tarball || /^(\.|~\/)/.test(s) || !/^[\w.^~<>=*|\s-]*$/.test(s))) { out.add(remote(`npm ${name} → ${s}`)); continue; }
      out.add(`npm:${alias ? alias[1] : name}`);
    }
  }
  return out;
}
const norm = (n) => `pypi:${n.toLowerCase().replace(/[-_.]+/g, "-")}`; // PEP 503
// One PEP 508 requirement ("name[extra] >= 1 ; marker", "name @ url").
function pyReq(req, out) {
  const s = req.trim();
  if (!s) return;
  const m = s.match(/^([A-Za-z0-9][A-Za-z0-9._-]*)\s*(\[[^\]]*\])?\s*(@\s*(\S+))?/);
  if (!m) { out.add(remote(`pip ${s}`)); return; }
  if (m[4] && !/^file:/.test(m[4])) { out.add(remote(`pip ${s}`)); return; }
  if (!m[4]) out.add(norm(m[1]));
}
// requirements / constraints files, following -r and -c includes through `read(path)`.
function reqDeps(text, f, read, out = new Set(), seen = new Set([f])) {
  const dir = f.includes("/") ? f.slice(0, f.lastIndexOf("/") + 1) : "";
  for (const raw of (text || "").split("\n")) {
    const line = raw.replace(/(^|\s)#.*$/, "").trim();
    if (!line) continue;
    const inc = line.match(/^(-r|--requirement|-c|--constraint)[\s=]+(\S+)$/);
    if (inc) {
      const p = (dir + inc[2]).replace(/(^|\/)\.\//g, "$1");
      if (!seen.has(p)) { seen.add(p); reqDeps(read(p), p, read, out, seen); }
      continue;
    }
    const ed = line.match(/^(-e|--editable)[\s=]+(\S+)$/);
    if (ed && /^(\.|\/|file:)/.test(ed[2])) continue; // local package
    if (line.startsWith("-") || /^[a-z+]+:\/\//i.test(line)) { out.add(remote(`pip ${line}`)); continue; } // index, find-links, URL
    pyReq(line, out);
  }
  return out;
}
// TOML subset: [table] headers, `key = value` lines and string arrays (possibly multi-line).
function tomlArray(lines, i) {
  let chunk = lines[i].slice(lines[i].indexOf("[") + 1);
  const closed = (c) => c.replace(/"[^"]*"|'[^']*'/g, "").includes("]");
  while (!closed(chunk) && i + 1 < lines.length) chunk += "\n" + lines[++i].replace(/\s+#.*$/, "");
  return { items: [...chunk.matchAll(/"([^"]*)"|'([^']*)'/g)].map((m) => m[1] ?? m[2]), end: i };
}
const tableDep = (key, value, out) => { // poetry / Pipfile `name = "^1"` or `name = { git = … }`
  if (key.toLowerCase() === "python") return;
  if (/\b(git|url|source|index)\s*=/.test(value)) { out.add(remote(`${key} = ${value.trim()}`)); return; }
  if (/\bpath\s*=/.test(value)) return;
  out.add(norm(key));
};
const normKey = (k) => k.split(".").map((p) => p.trim().replace(/^["']|["']$/g, "")).join(".");
function tomlDeps(text) {
  const out = new Set();
  let table = "";
  const lines = (text || "").split("\n");
  const DEP_TABLE = /^(tool\.poetry(\.group\.[^.]+)?\.(dev-)?dependencies|packages|dev-packages)$/;
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i].replace(/\s+#.*$/, "");
    // Package indexes ([[source]], [[tool.poetry.source]], [[tool.uv.index]]): a new or changed URL is a new
    // place packages come from — remote. Unchanged ones exist at the base too and are not "added".
    const arr = line.match(/^\s*\[\[([^\]]+)\]\]\s*$/);
    if (arr) arr[1] = normKey(arr[1]);
    if (arr) {
      table = "";
      if (/^(source|tool\.poetry\.source|tool\.uv\.index)$/.test(arr[1].trim())) {
        let url = "";
        while (i + 1 < lines.length && !/^\s*\[/.test(lines[i + 1])) { const u = lines[++i].match(/^\s*url\s*=\s*["']([^"']+)["']/); if (u) url = u[1]; }
        out.add(remote(`index ${arr[1].trim()} ${url}`));
      }
      continue;
    }
    const t = line.match(/^\s*\[([^\]]+)\]\s*$/);
    if (t) {
      table = normKey(t[1]);
      const sub = table.match(/^tool\.poetry(?:\.group\.[^.]+)?\.(?:dev-)?dependencies\.([A-Za-z0-9._-]+)$/);
      if (sub) { // [tool.poetry.dependencies.foo] then its keys
        let body = "";
        while (i + 1 < lines.length && !/^\s*\[/.test(lines[i + 1])) body += lines[++i] + "\n";
        tableDep(sub[1], `{ ${body} }`, out);
      }
      continue;
    }
    // uv: every key of [tool.uv.sources] (bare or quoted) and of its subtables, and any index / source /
    // find-links key of [tool.uv], is a place packages come from. Only a local `path` source is skipped.
    if (table === "tool.uv.sources") {
      const k = line.match(/^\s*("[^"]+"|'[^']+'|[A-Za-z0-9][A-Za-z0-9._-]*)\s*=\s*(.*)$/);
      if (k && !/^\s*\{[^}]*\bpath\s*=[^}]*\}\s*$/.test(k[2])) out.add(remote(`uv source ${k[1]} = ${k[2].trim()}`));
      continue;
    }
    if (table.startsWith("tool.uv.sources.")) {
      if (/^\s*[\w-]+\s*=/.test(line) && !/^\s*path\s*=/.test(line)) out.add(remote(`uv source [${table}] ${line.trim()}`));
      continue;
    }
    if (table === "tool" || table === "tool.uv" || table.startsWith("tool.uv.")) {
      const k = line.match(/^\s*((?:"[^"]*"|'[^']*'|[\w-]+)(?:\s*\.\s*(?:"[^"]*"|'[^']*'|[\w-]+))*)\s*=\s*(.*)$/);
      if (k) {
        const path = `${table}.${normKey(k[1])}`;
        const isUv = /^tool\.uv\./.test(path);
        if (isUv && /index|source|find-links/.test(path) && !/^\s*\{[^}]*\bpath\s*=[^}]*\}\s*$/.test(k[2]) && !/\.path$/.test(path)) {
          out.add(remote(`uv ${path} = ${k[2].trim()}`));
        }
      }
      continue;
    }
    if (DEP_TABLE.test(table)) {
      const k = line.match(/^\s*([A-Za-z0-9][A-Za-z0-9._-]*)\s*=\s*(.*)$/);
      if (k) tableDep(k[1], k[2], out);
      continue;
    }
    const isList = (table === "project" && /^\s*dependencies\s*=\s*\[/.test(line))
      || ((table === "project.optional-dependencies" || table === "dependency-groups" || table === "build-system")
        && /^\s*[A-Za-z0-9._-]+\s*=\s*\[/.test(line));
    if (!isList) continue;
    const { items, end } = tomlArray(lines, i);
    i = end;
    for (const it of items) pyReq(it, out);
  }
  return out;
}
// setup.cfg: install_requires / setup_requires / extras_require values, one requirement per continuation line.
function setupCfgDeps(text) {
  const out = new Set();
  let section = "", inList = false;
  for (const raw of (text || "").split("\n")) {
    const line = raw.replace(/\s+#.*$/, "");
    const sec = line.match(/^\[([^\]]+)\]/);
    if (sec) { section = sec[1].trim(); inList = false; continue; }
    const kv = line.match(/^([A-Za-z0-9_.-]+)\s*=\s*(.*)$/);
    if (kv) {
      inList = (section === "options" && /^(install_requires|setup_requires|tests_require)$/.test(kv[1])) || section === "options.extras_require";
      if (inList && kv[2].trim()) pyReq(kv[2], out);
      continue;
    }
    if (inList && /^\s+\S/.test(line)) pyReq(line, out);
  }
  return out;
}
const parse = (f, text, read) =>
  f.endsWith("package.json") ? npmDeps(text)
  : f.endsWith("pyproject.toml") || f.endsWith("Pipfile") ? tomlDeps(text)
  : f.endsWith("setup.cfg") ? setupCfgDeps(text)
  : reqDeps(text, f, read);

// ---- added = in the working tree's manifests (the index with --staged), not at base
const staged = args.includes("--staged");
const root = git("rev-parse", "--show-toplevel").trim();
const current = (f) => { if (staged) return show(null, f); try { return readFileSync(`${root}/${f}`, "utf8"); } catch { return ""; } };
// A package already used by any manifest at base is not new, even when another manifest now lists it too.
const atBase = (f) => show(base, f);
const before = new Set(files.flatMap((f) => [...parse(f, atBase(f), atBase)]));
const added = new Map(); // dep -> manifest
for (const f of files) for (const d of parse(f, current(f), current)) if (!before.has(d) && !added.has(d)) added.set(d, f);

if (added.size === 0) { console.log(`dm-deps: no dependency added since ${base.slice(0, 12)}.`); process.exit(0); }

// ---- registry lookups
const DAY = 86400000;
async function getJson(url) {
  const r = await fetch(url, { headers: { accept: "application/json" }, signal: AbortSignal.timeout(15000) });
  if (r.status === 404) return null;
  if (!r.ok) throw new Error(`${url}: HTTP ${r.status}`);
  return r.json();
}
const SOURCE = /(github\.com|gitlab\.com|bitbucket\.org|codeberg\.org|sr\.ht|git\.)/i;
async function lookup(dep) {
  const [eco, name] = [dep.slice(0, dep.indexOf(":")), dep.slice(dep.indexOf(":") + 1)];
  if (eco === "remote") return { remote: true };
  if (eco === "npm") {
    const j = await getJson(`${NPM}/${name.replace("/", "%2f")}`);
    if (!j) return { missing: true };
    const latest = j["dist-tags"]?.latest;
    const repo = j.repository ?? j.versions?.[latest]?.repository;
    const url = typeof repo === "string" ? repo : repo?.url;
    return { created: j.time?.created, source: url && SOURCE.test(url) ? url : null };
  }
  const j = await getJson(`${PYPI}/pypi/${name}/json`);
  if (!j) return { missing: true };
  const uploads = Object.values(j.releases || {}).flat().map((f) => f.upload_time_iso_8601 || f.upload_time).filter(Boolean).sort();
  const urls = [j.info?.home_page, ...Object.values(j.info?.project_urls || {})].filter(Boolean);
  return { created: uploads[0], source: urls.find((u) => SOURCE.test(u)) ?? null };
}

let failed = 0, offline = 0;
for (const [dep, manifest] of added) {
  let r;
  try { r = await lookup(dep); } catch (e) {
    offline++;
    console.error(`dm-deps: ${inCI ? "FAIL" : "WARN"} ${dep} (${manifest}): registry unreachable — ${e.message}`);
    continue;
  }
  if (r.remote) { failed++; console.error(`dm-deps: FAIL ${dep} (${manifest}): taken from outside the npm/PyPI registries (git, URL, other index), so nothing here can vouch for it. Use a registry release, or vendor the code and review it.`); continue; }
  if (r.missing) { failed++; console.error(`dm-deps: FAIL ${dep} (${manifest}): no such package on the registry. Invented name? Check the spelling.`); continue; }
  const created = r.created ? new Date(r.created) : null;
  if (!created || Number.isNaN(created.getTime())) { failed++; console.error(`dm-deps: FAIL ${dep} (${manifest}): the registry gives no first-release date.`); continue; }
  const age = Math.floor((Date.now() - created.getTime()) / DAY);
  if (age < minAge) { failed++; console.error(`dm-deps: FAIL ${dep} (${manifest}): first released ${created.toISOString().slice(0, 10)}, ${age} day(s) ago < ${minAge}.`); continue; }
  if (!r.source) console.error(`dm-deps: WARN ${dep} (${manifest}): no source repository on the registry page — check who maintains it.`);
  else console.log(`dm-deps: ok   ${dep} (${manifest}): ${age} days old, source ${r.source}`);
}
if (offline && inCI) failed++;
if (offline && !inCI) console.error("dm-deps: registry unreachable from here — the CI gate checks it.");
process.exit(failed ? 1 : 0);
