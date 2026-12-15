// Fixtures for src/lib/dm-semgrep.yml: `semgrep --test --config src/lib/dm-semgrep.yml tests/semgrep/`.
const { exec, execSync, execFile } = require("child_process");
const cp = require("child_process");

function html(el, input) {
  // ruleid: dm-html-sink
  el.innerHTML = input;
  // ruleid: dm-html-sink
  el.insertAdjacentHTML("beforeend", "<b>" + input + "</b>");
  // ruleid: dm-html-sink
  document.write(input);
  // ok: dm-html-sink
  el.innerHTML = "<p>static</p>";
  // ok: dm-html-sink
  el.textContent = input;
}

function code(input, fn) {
  // ruleid: dm-code-eval
  eval(input);
  // ruleid: dm-code-eval
  const f = new Function("a", input);
  // ruleid: dm-code-eval
  setTimeout("run(" + input + ")", 10);
  // ok: dm-code-eval
  setTimeout(() => fn(input), 10);
  // ok: dm-code-eval
  setTimeout(fn, 10);
}

async function sql(db, id) {
  // ruleid: dm-sql-concat
  await db.query("SELECT * FROM users WHERE id = " + id);
  // ruleid: dm-sql-concat
  await db.query(`SELECT * FROM users WHERE id = ${id}`);
  // ruleid: dm-sql-concat
  await prisma.$queryRawUnsafe(`DELETE FROM t WHERE id = ${id}`);
  // ok: dm-sql-concat
  await db.query("SELECT * FROM users WHERE id = $1", [id]);
}

function shell(name) {
  // ruleid: dm-shell-concat
  exec("ls " + name);
  // ruleid: dm-shell-concat
  cp.execSync(`git log ${name}`);
  // ruleid: dm-shell-concat
  cp.spawn("ls", [name], { shell: true });
  // ok: dm-shell-concat
  execFile("ls", [name]);
  // ok: dm-shell-concat
  execSync("git status");
}
