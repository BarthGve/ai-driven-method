# Fixtures for src/lib/dm-semgrep.yml (Python rules).
import os
import subprocess


def sql(cur, uid):
    # ruleid: dm-py-sql-concat
    cur.execute("SELECT * FROM users WHERE id = " + uid)
    # ruleid: dm-py-sql-concat
    cur.execute(f"SELECT * FROM users WHERE id = {uid}")
    # ruleid: dm-py-sql-concat
    cur.execute("SELECT * FROM users WHERE id = %s" % uid)
    # ok: dm-py-sql-concat
    cur.execute("SELECT * FROM users WHERE id = %s", (uid,))


def shell(name, src):
    # ruleid: dm-py-shell
    subprocess.run("ls " + name, shell=True)
    # ruleid: dm-py-shell
    os.system(name)
    # ruleid: dm-py-shell
    eval(src)
    # ok: dm-py-shell
    subprocess.run(["ls", name])
    # ok: dm-py-shell
    subprocess.run("git status", shell=True)
