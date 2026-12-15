// s10: authorization matrix — template, skill and wiring.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const read = (p) => readFileSync(join(ROOT, p), "utf8");
const T = JSON.parse(read("src/templates/authz-cases.json"));

test("template: base, profils, cas with the cas_droits fields", () => {
  assert.ok(T.base && T.profils && Array.isArray(T.cas) && T.cas.length > 0);
  for (const c of T.cas) {
    assert.equal(typeof c.nom, "string");
    assert.ok(c.profil in T.profils, `${c.nom}: unknown profil ${c.profil}`);
    assert.ok(c.table in T.base, `${c.nom}: unknown table ${c.table}`);
    assert.match(c.droits, /^C?R?U?D?$/, `${c.nom}: droits are CRUD letters`);
    assert.ok(c.droits.length > 0);
    assert.equal(typeof c.attendu, "boolean");
    if ("ligne" in c) assert.ok(T.base[c.table].some((r) => r.id === c.ligne), `${c.nom}: ligne exists`);
  }
});

test("template: every profile has at least one refusal case, and an IDOR case exists", () => {
  for (const p of Object.keys(T.profils)) {
    assert.ok(T.cas.some((c) => c.profil === p && c.attendu === false), `${p} has no refusal case`);
  }
  assert.ok(T.cas.some((c) => /IDOR/.test(c.nom) && c.attendu === false));
});

test("skill: format, real rule not a double, refusal asserts nothing written or read", () => {
  const s = read("src/skills/authz-matrix/SKILL.md");
  assert.match(s, /^name: authz-matrix$/m);
  for (const f of ["`base`", "`profils`", "`cas`", "`profil`", "`table`", "`droits`", "`attendu`", "`ligne`", "`colonne`", "`apres.valeurs`"]) assert.ok(s.includes(f), f);
  assert.match(s, /\*\*Never a double of the rule\*\*/);
  assert.match(s, /refused \*\*and nothing was written or read further down\*\*/);
  assert.match(s, /\*\*Every profile has at least one refusal case\*\*/);
});

test("wiring: dm-plan requires the case file as oracle, quality-bar makes its absence critical", () => {
  assert.match(read("src/commands/dm-plan.md"), /authorization case file \(`tests\/authz-cases\.json`[^\n]*in `## Oracle`[^\n]*No case file → the plan cannot be validated/);
  assert.match(read("src/skills/quality-bar/SKILL.md"), /without a played case matrix[^\n]*is \*\*critical\*\*/);
  assert.match(read("src/templates/plan.md"), /Authorization story → list its case file here/);
});

test("s11: four planted fault families, reviewer plays them, undetected is critical, CI mutators named", () => {
  const s = read("src/skills/authz-matrix/SKILL.md");
  for (const f of ["allow all", "deny all", "inverted condition", "ownership removed (IDOR)"]) assert.ok(s.includes(`| ${f} |`), f);
  assert.match(s, /git diff --exit-code -- <rule file>/);
  assert.match(s, /Zero red → that family is undetected: a\s+\*\*critical\*\* finding/);
  assert.match(s, /`BooleanLiteral`[\s\S]*`EqualityOperator`[\s\S]*`LogicalOperator`/);
  assert.match(read("src/agents/reviewer.md"), /^4\. Authorization ticket \(skill authz-matrix\): plant the four fault families/m);
  assert.match(read("src/skills/quality-bar/SKILL.md"), /planted fault family[^\n]*that the matrix does not detect/);
});
