// dm-deps — check every dependency a branch adds: it exists on its registry, its first release is at least
// N days old, and it points to a source repository (warning only). Closes the door to invented packages
// ("slopsquatting") and to packages registered yesterday.
// Usage: node dm-deps.mjs [--base <rev>] [--min-age <days>] [--staged]
//   --base     the revision to compare with (CI: the PR base). Default: merge-base of HEAD with next, origin/next,
//              main or origin/main, the first that exists.
//   --min-age  N days (default $DEPS_MIN_AGE_DAYS, else 7).
//   --staged   read the manifests from the index (before a commit) instead of the working tree.
// Manifests: every tracked package.json (outside node_modules), pyproject.toml and requirements*.txt.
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

const MANIFEST = /(^|\/)(package\.json|pyproject\.toml|requirements[^/]*\.txt)$/;
const files = git("ls-files").split("\n").filter((f) => MANIFEST.test(f) && !f.includes("node_modules/"));
const show = (rev, f) => (rev ? tryGit("show", `${rev}:${f}`) : tryGit("show", `:${f}`)) ?? "";

// ---- parsers: return a Set of "npm:<name>" / "pypi:<name>"
function npmDeps(text) {
  const out = new Set();
  let j; try { j = JSON.parse(text || "{}"); } catch { return out; }
  for (const k of ["dependencies", "devDependencies", "optionalDependencies", "peerDependencies"]) {
    for (const [name, spec] of Object.entries(j[k] || {})) {
      const s = String(spec);
      if (/^(file:|link:|workspace:|portal:|git\+|git:|github:|https?:)/.test(s) || /^[\w.-]+\/[\w.-]+(#.*)?$/.test(s)) continue;
      const alias = s.match(/^npm:((?:@[^/@]+\/)?[^@]+)/); // "npm:real-name@^1"
      out.add(`npm:${alias ? alias[1] : name}`);
    }
  }
  return out;
}
const pyName = (req) => {
  const s = req.trim();
  if (!s || s.startsWith("#") || s.startsWith("-") || /^[a-z+]+:\/\//i.test(s)) return null;
  const m = s.match(/^([A-Za-z0-9][A-Za-z0-9._-]*)/);
  return m ? `pypi:${m[1].toLowerCase().replace(/[-_.]+/g, "-")}` : null; // PEP 503 normalization
};
function reqDeps(text) {
  const out = new Set();
  for (const line of (text || "").split("\n")) { const n = pyName(line.split(" #")[0]); if (n) out.add(n); }
  return out;
}
function pyprojectDeps(text) {
  const out = new Set();
  let table = "";
  const lines = (text || "").split("\n");
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i].replace(/\s+#.*$/, "");
    const t = line.match(/^\s*\[([^\]]+)\]\s*$/);
    if (t) { table = t[1].trim(); continue; }
    if (/^tool\.poetry(\.group\.[^.]+)?\.dependencies$/.test(table)) {
      const k = line.match(/^\s*([A-Za-z0-9][A-Za-z0-9._-]*)\s*=/);
      if (k && k[1].toLowerCase() !== "python") out.add(pyName(k[1]));
      continue;
    }
    const isList = (table === "project" && /^\s*dependencies\s*=\s*\[/.test(line))
      || (table === "project.optional-dependencies" && /^\s*[A-Za-z0-9._-]+\s*=\s*\[/.test(line))
      || (table === "dependency-groups" && /^\s*[A-Za-z0-9._-]+\s*=\s*\[/.test(line));
    if (!isList) continue;
    let chunk = line.slice(line.indexOf("[") + 1);
    while (!chunk.includes("]") && i + 1 < lines.length) chunk += "\n" + lines[++i].replace(/\s+#.*$/, "");
    for (const m of chunk.matchAll(/["']([^"']+)["']/g)) { const n = pyName(m[1]); if (n) out.add(n); }
  }
  out.delete(null);
  return out;
}
const parse = (f, text) => f.endsWith("package.json") ? npmDeps(text) : f.endsWith(".toml") ? pyprojectDeps(text) : reqDeps(text);

// ---- added = in the working tree's manifests (the index with --staged), not at base
const staged = args.includes("--staged");
const root = git("rev-parse", "--show-toplevel").trim();
const current = (f) => { if (staged) return show(null, f); try { return readFileSync(`${root}/${f}`, "utf8"); } catch { return ""; } };
// A package already used by any manifest at base is not new, even when another manifest now lists it too.
const before = new Set(files.flatMap((f) => [...parse(f, show(base, f))]));
const added = new Map(); // dep -> manifest
for (const f of files) for (const d of parse(f, current(f))) if (!before.has(d) && !added.has(d)) added.set(d, f);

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
