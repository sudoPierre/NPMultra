#!/usr/bin/env bash
#
# Exports an NPMplus instance for "Import from NPMplus", without changing anything on the server.
#
# Run it from your workstation. It connects with SSH keys only (BatchMode), and:
#   - backs the SQLite database up with SQLite's online backup API, read only, using the
#     better-sqlite3 module of the NPMplus image, into /tmp/npm-export-<date> inside the container
#     (mode 700), streams it back and deletes that folder;
#   - streams a tar of the certificates, ACME accounts and htpasswd files, read only;
#   - checks SHA-256 sums on both ends, and writes everything to a local folder in mode 700.
#
# No content is printed. The export holds private keys, ACME account keys and password hashes:
# keep it out of git, and delete it once imported.
#
# Usage:
#   scripts/export-npmplus.sh --host root@pve.lan [--lxc 100] [--container npmplus] \
#                             [--data /opt/npmplus] [--out ~/npm-exports/<date>]
#
#   --host       SSH destination
#   --lxc        Proxmox LXC id, when NPMplus runs in Docker inside an LXC container
#   --container  Docker container name (default: npmplus)
#   --data       host folder mounted as /data in the container (default: /opt/npmplus)
#   --out        local destination, must not exist or be empty (default: ~/npm-exports/<date>)

set -euo pipefail
umask 077
export COPYFILE_DISABLE=1

HOST=""
LXC=""
CONTAINER="npmplus"
DATA="/opt/npmplus"
STAMP="$(date +%Y%m%d-%H%M%S)"
OUT="${HOME}/npm-exports/$(date +%Y%m%d)"

die() {
	echo "export-npmplus: $*" >&2
	exit 1
}

while [ $# -gt 0 ]; do
	case "$1" in
		--host) HOST="${2:-}"; shift 2 ;;
		--lxc) LXC="${2:-}"; shift 2 ;;
		--container) CONTAINER="${2:-}"; shift 2 ;;
		--data) DATA="${2:-}"; shift 2 ;;
		--out) OUT="${2:-}"; shift 2 ;;
		-h|--help) sed -n '2,25p' "$0"; exit 0 ;;
		*) die "unknown option $1" ;;
	esac
done

[ -n "$HOST" ] || die "--host is required"
[[ "$LXC" =~ ^[0-9]*$ ]] || die "--lxc must be a number"
[[ "$CONTAINER" =~ ^[A-Za-z0-9_.-]+$ ]] || die "invalid container name"
[[ "$DATA" =~ ^/[A-Za-z0-9_./-]+$ ]] || die "invalid data folder"

# Local destination: new or empty, mode 700, outside any git repository
mkdir -p "$OUT"
chmod 700 "$OUT"
OUT="$(cd "$OUT" && pwd -P)"
[ -z "$(ls -A "$OUT")" ] || die "$OUT is not empty"
if git -C "$OUT" rev-parse --is-inside-work-tree >/dev/null 2>&1; then
	die "$OUT is inside a git repository"
fi

SSH_OPTS=(-o BatchMode=yes -o ConnectTimeout=10)
X=""
if [ -n "$LXC" ]; then
	X="pct exec $LXC --"
fi
RTMP="/tmp/npm-export-${STAMP}"
DE="$X docker exec $CONTAINER"

remote() {
	# Printed for the export log: these commands never carry a secret
	echo "+ ssh $HOST '$*'" >&2
	ssh "${SSH_OPTS[@]}" "$HOST" "$@"
}

CLEAN_CONTAINER=0
cleanup() {
	if [ "$CLEAN_CONTAINER" = 1 ]; then
		remote "$DE rm -rf $RTMP" || echo "export-npmplus: could not remove $RTMP in the container, remove it by hand" >&2
	fi
}
trap cleanup EXIT

echo "Checking the connection (SSH keys only)..." >&2
remote "true" || die "SSH connection failed (no password is ever tried)"

state="$(remote "$DE true && echo ok" 2>/dev/null || true)"
[ "$state" = "ok" ] || die "container $CONTAINER is not reachable"

DB_PATH="$(remote "$DE sh -c 'if [ -f /data/npmplus/database.sqlite ]; then echo /data/npmplus/database.sqlite; elif [ -f /data/database.sqlite ]; then echo /data/database.sqlite; fi'")"
[ -n "$DB_PATH" ] || die "no SQLite database found in the container (MariaDB setups are not supported by this script)"

STAGE="$OUT/export"
mkdir -m 700 "$STAGE"

echo "Backing the database up (online, read only)..." >&2
remote "$DE mkdir -m 700 $RTMP"
CLEAN_CONTAINER=1
# Sent on stdin: no quoting through ssh, pct and docker. Both paths are fixed or validated above.
remote "$X docker exec -i $CONTAINER node -" <<NODE
const Database = require("/app/node_modules/better-sqlite3");
new Database("$DB_PATH", { readonly: true, fileMustExist: true })
	.backup("$RTMP/database.sqlite")
	.then(() => process.exit(0), (e) => { console.error(e.message); process.exit(1); });
NODE
remote "$DE cat $RTMP/database.sqlite" >"$STAGE/database.sqlite"
REMOTE_SUM="$(remote "$DE sha256sum $RTMP/database.sqlite" | cut -d' ' -f1)"
LOCAL_SUM="$(shasum -a 256 "$STAGE/database.sqlite" | cut -d' ' -f1)"
[ "$REMOTE_SUM" = "$LOCAL_SUM" ] || die "database copy is damaged (checksum mismatch)"
remote "$DE rm -rf $RTMP"
CLEAN_CONTAINER=0
remote "$DE test ! -e $RTMP" || die "$RTMP is still present in the container"

echo "Copying certificates, ACME accounts and htpasswd files (read only)..." >&2
PATHS="$(remote "for p in tls/certbot/live tls/certbot/archive tls/certbot/renewal tls/certbot/accounts tls/custom access; do $X test -e $DATA/\$p && echo \$p; done" | tr '\n' ' ')"
[ -n "$PATHS" ] || die "nothing to export under $DATA"
remote "$X tar -C $DATA -cf - $PATHS" >"$OUT/files.tar"
REMOTE_TAR_SUM="$(remote "$X tar -C $DATA -cf - $PATHS | sha256sum" | cut -d' ' -f1)"
LOCAL_TAR_SUM="$(shasum -a 256 "$OUT/files.tar" | cut -d' ' -f1)"
[ "$REMOTE_TAR_SUM" = "$LOCAL_TAR_SUM" ] || die "file archive is damaged or changed during the copy (checksum mismatch), run again"
tar -xf "$OUT/files.tar" -C "$STAGE"
rm -f "$OUT/files.tar"

# Remove what certbot leaves around that the import does not need
find "$STAGE" -name '.DS_Store' -delete

{
	echo "{"
	echo "  \"format\": \"npmplus-export\","
	echo "  \"version\": 1,"
	echo "  \"created\": \"$(date -u +%Y-%m-%dT%H:%M:%SZ)\","
	echo "  \"database_sha256\": \"$LOCAL_SUM\""
	echo "}"
} >"$STAGE/manifest.json"

echo "Packing..." >&2
ENTRIES=(manifest.json database.sqlite)
for d in tls access; do
	[ -d "$STAGE/$d" ] && ENTRIES+=("$d")
done
(cd "$STAGE" && tar --no-xattrs -czf "$OUT/npmplus-export.tar.gz" "${ENTRIES[@]}")
(cd "$OUT" && shasum -a 256 npmplus-export.tar.gz >SHA256SUMS)
chmod -R go-rwx "$OUT"

echo "Done: $OUT/npmplus-export.tar.gz (and the same content in $STAGE)" >&2
echo "  database: $(du -h "$STAGE/database.sqlite" | cut -f1), files: $(find "$STAGE" -type f | wc -l | tr -d ' '), links: $(find "$STAGE" -type l | wc -l | tr -d ' ')" >&2
