# Log of SSH commands on the NPMplus server

Server: `192.168.1.172` (Proxmox host `pve-hydra`), user `root`, key authentication only
(`ssh -o BatchMode=yes`: the connection fails instead of asking for a password).

Rules applied: read only, no change outside `/tmp/npm-export-<date>` (mode 700), folder deleted at
the end of each export. No secret appears in the arguments below; output that could contain secrets
was filtered on the server before being shown.

Commands are reproduced as they were run (local display loops are left out).

## 2026-11-29 — Reconnaissance (read only)

| # | Command | Purpose |
|---|---|---|
| 1 | `hostname; uptime; uname -sr; command -v docker sqlite3 mysqldump; docker ps …` | Identify the host. Result: Proxmox host, no Docker on the host, `sqlite3` present. |
| 2 | `pct list; qm list; ss -ltnp \| grep -E ":(80\|443\|81)\b"` | List LXC containers and VMs. NPMplus = LXC `100` (`npmplus`). |
| 3 | `pct config 100 \| grep -vE "^(description\|#)"` | LXC configuration (Alpine, unprivileged, `nesting=1`). |
| 4 | `lxc-info -n 100 -p -H; ps -o etimes=,lstart= -p <pid>` | PID of the LXC's init and its start time (uptime reference: started 2026-11-04 14:58:26). |
| 5 | `ls /proc/<pid>/root/opt …` | Read the LXC's file system from the host, without running anything in it. |
| 6 | `sed -E "s/((PASS\|PWD\|SECRET\|TOKEN\|KEY\|API\|AUTH\|CRED)[A-Z_]*[:=] *).*/\1<masked>/I" /proc/<pid>/root/opt/compose.yaml` | Read `compose.yaml` with every sensitive value masked. Image `docker.io/zoeyvid/npmplus:latest`, volume `/opt/npmplus:/data`, `network_mode: host`. |
| 7 | `find /proc/<pid>/root/opt/npmplus -maxdepth 3 …` (names only) | Tree of `/data` (without reading the files). |
| 8 | `grep -m1 '"version"' /proc/<pid-node>/root/app/package.json; grep -E "^(NPM\|DB_)…" /proc/<pid-node>/environ` (sensitive values masked) | Exact version: `2026-10-22-r1-8409b1a-2.15.1`. No `DB_*` variable: SQLite. |
| 9 | `ls -la /proc/<pid>/root/opt/npmplus/npmplus /…/access`; `grep -cvE "^\s*(#\|$)"` on `custom_nginx/*.conf`, `crowdsec.conf`, `modsecurity-extra.conf`; `grep -iE "^\s*ENABLED" crowdsec.conf` | Database location (`/data/npmplus/database.sqlite`, WAL mode) and actual use of snippets (line counts only). |
| 10 | `ls -l /proc/<pid>/root/usr/bin/sqlite3 /proc/<pid-node>/root/usr/bin/sqlite3 …` | Check for `sqlite3` in the LXC and the image: missing from both. |
| 11 | `ls -d /proc/<pid-node>/root/app/node_modules/better-sqlite3 …; grep -m1 '"version"' …/better-sqlite3/package.json` | SQLite library available in the image: `better-sqlite3` 12.11.1. |

## 2026-11-29 — Export no. 1 (analysis)

| # | Command | Result |
|---|---|---|
| 12 | `P=$(lxc-info -n 100 -p -H); umask 077; mkdir -m 700 /tmp/npm-export-20261129; sqlite3 "file:…?mode=ro" ".backup …"` | Failed: the host's `sqlite3` resolves symbolic links, and `/proc/<pid>/root` is a "magic" link: it looked for the database on the host. The (empty) temporary folder was created. |
| 13 | Same with `sqlite3 -readonly …` | Same failure, nothing written. |
| 14 | `pct exec 100 -- docker exec npmplus sh -c "umask 077 && mkdir -m 700 /tmp/npm-export-20261129 && node -e …"` | Quoting error in the `node -e` script: only the container's temporary folder was created (empty). |
| 15 | `pct exec 100 -- docker exec -i npmplus node -` with, on standard input: `new Database("/data/npmplus/database.sqlite", {readonly: true, fileMustExist: true}).backup("/tmp/npm-export-20261129/database.sqlite")` | Consistent online backup (SQLite backup API, database opened read only). `backup ok`. |
| 16 | `cp /proc/<pid-node>/root/tmp/npm-export-20261129/database.sqlite /tmp/npm-export-20261129/` then `pct exec 100 -- docker exec npmplus rm -rf /tmp/npm-export-20261129`; `sqlite3 -readonly /tmp/npm-export-20261129/database.sqlite "PRAGMA integrity_check;"` | Copy taken out of the container; container's temporary folder deleted (checked); integrity `ok`. |
| 17 | `tar -C /proc/<pid>/root/opt/npmplus -cf /tmp/npm-export-20261129/files.tar tls/certbot/live tls/certbot/archive tls/certbot/renewal tls/custom access`; `sha256sum … > SHA256SUMS` | Read-only archive of the certificates and access list files. |
| 18 | `scp root@192.168.1.172:/tmp/npm-export-20261129/{database.sqlite,files.tar,SHA256SUMS} ~/npm-exports/20261129/` (local) | Transfer; checksums verified locally (`OK`). |
| 19 | `rm -rf /tmp/npm-export-20261129 && test ! -e /tmp/npm-export-20261129` | Server's temporary folder deleted (checked). |

Note: export no. 1 did not include `tls/certbot/accounts`; `scripts/export-npmplus.sh` adds it,
because Let's Encrypt renewal needs it (see `docs/import/DESIGN.md`).

## 2026-11-29 — Baseline before export no. 2

| # | Command | Result |
|---|---|---|
| 20 | `pct status 100; ps -o lstart= -p $(lxc-info -n 100 -p -H); pct exec 100 -- docker inspect -f "{{.State.Status}} started={{.State.StartedAt}} restarts={{.RestartCount}}" npmplus; ls -d /tmp/npm-export-* \| wc -l` | LXC `running`, started 4 November at 14:58:26; container `running`, started 2026-11-04 at 13:58:32 UTC, 0 restarts; no `/tmp/npm-export-*` folder. |

## 2026-11-29 — Export no. 2 (`scripts/export-npmplus.sh --host root@192.168.1.172 --lxc 100`)

Commands printed by the script, in order. None contains a secret.

| # | Command | Result |
|---|---|---|
| 21 | `true` | Key-based connection (`BatchMode`). |
| 22 | `pct exec 100 -- docker exec npmplus sh -c 'if [ -f /data/npmplus/database.sqlite ] …'` | Database found: `/data/npmplus/database.sqlite`. |
| 23 | `pct exec 100 -- docker exec npmplus mkdir -m 700 /tmp/npm-export-20261129-175527` | Container's temporary folder (700). |
| 24 | `pct exec 100 -- docker exec -i npmplus node -` (on standard input: `new Database(…, {readonly: true, fileMustExist: true}).backup("/tmp/npm-export-20261129-175527/database.sqlite")`) | Online backup, database read only. |
| 25 | `pct exec 100 -- docker exec npmplus cat /tmp/npm-export-20261129-175527/database.sqlite` | Streamed copy to the workstation. |
| 26 | `pct exec 100 -- docker exec npmplus sha256sum /tmp/npm-export-20261129-175527/database.sqlite` | Same sum as the local copy. |
| 27 | `pct exec 100 -- docker exec npmplus rm -rf /tmp/npm-export-20261129-175527` | Temporary folder deleted. |
| 28 | `pct exec 100 -- docker exec npmplus test ! -e /tmp/npm-export-20261129-175527` | Deletion checked. |
| 29 | `for p in tls/certbot/live … access; do pct exec 100 -- test -e /opt/npmplus/$p && echo $p; done` | All six folders exist. |
| 30 | `pct exec 100 -- tar -C /opt/npmplus -cf - tls/certbot/live tls/certbot/archive tls/certbot/renewal tls/certbot/accounts tls/custom access` | Streamed archive, read only. |
| 31 | The same command, piped into `sha256sum` | Same sum as the local archive. |

Local result: `~/npm-exports/20261129-e2e/` (700, outside the repository) with
`npmplus-export.tar.gz` (600) and `SHA256SUMS` (verified). 299 files, 64 links. No write on the
Proxmox host or in the LXC.

## 2026-11-29 — Check after export no. 2 and the tests

| # | Command | Result |
|---|---|---|
| 32 | Same commands as no. 20, plus `pct exec 100 -- docker exec npmplus sh -c "ls -d /tmp/npm-export-* \| wc -l"` | Unchanged: LXC `running`, started 4 November at 14:58:26; container `running`, started 2026-11-04 at 13:58:32 UTC, 0 restarts. No `/tmp/npm-export-*` folder, on the host or in the container. |
