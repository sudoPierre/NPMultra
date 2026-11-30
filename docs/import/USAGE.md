# Import from NPMplus: usage

## 1. Export NPMplus (without changing anything on the server)

From your workstation, with an SSH key the server already accepts:

```bash
# NPMplus in Docker, inside LXC 100 on a Proxmox host
scripts/export-npmplus.sh --host root@192.168.1.172 --lxc 100

# NPMplus in Docker directly on the host
scripts/export-npmplus.sh --host root@server --data /opt/npmplus
```

The script:

- connects in `BatchMode` (never a password) and prints every command it runs, without secrets;
- backs the SQLite database up with SQLite's online backup API, read only, using the NPMplus image's
  `better-sqlite3`. The copy goes through `/tmp/npm-export-<date>` inside the container (mode 700),
  which is deleted at the end, even on error;
- streams `tls/certbot/{live,archive,renewal,accounts}`, `tls/custom` and `access`, read only;
- checks SHA-256 sums on both ends;
- writes `~/npm-exports/<date>/` (700, outside any git repository): `npmplus-export.tar.gz`, the same
  content in `export/`, and `SHA256SUMS`.

The export holds private keys, ACME account keys and password hashes. Do not commit it, do not send it
anywhere, and delete it after the import.

## 2. Simulate

**Web UI** (administrators): Settings → **Import from NPMplus** → pick `npmplus-export.tar.gz` →
**Simulate**. The report lists each object with the planned action and its reason. Nothing is changed.

**Command line**, inside the fork's container:

```bash
docker cp ~/npm-exports/<date>/npmplus-export.tar.gz npm:/tmp/
docker exec npm /app/scripts/npmplus-import --source /tmp/npmplus-export.tar.gz
```

`--source` also accepts a folder. `--json` prints the report as JSON, and `--report <file>` also
writes it to a file.

## 3. Pick the strategy

| Strategy | Object already present (same domain, same name, same certificate domains, same port) |
|---|---|
| `skip` (default) | kept as is; what depends on it uses the existing one |
| `replace` | updated with the imported data (its id is kept) |
| `rename` | access lists and certificates imported alongside with " (NPMplus)"; impossible for hosts and streams |

An existing user (same e-mail) is **never** modified.

## 4. Import

**Web**: tick "I have read this report", then **Import**. **CLI**: add `--apply`.

What happens:

1. backup in `/data/backups/npmplus-import-<date>/` (700): the database, and an archive of
   `/etc/letsencrypt`, `/data/custom_ssl`, `/data/access` and `/data/nginx`;
2. every database write in a single transaction, and every file written through a journal;
3. `nginx -t`; on any failure the transaction is rolled back and every file is put back;
4. otherwise, commit then nginx reload.

Running the same import again creates no duplicate: objects already imported are recognised.

## 5. What changes compared to NPMplus

The report details it object by object. In short:

- NPMplus-only options (HTTP/3, CrowdSec, fancyindex, automatic `X-Frame-Options`, URI normalisation,
  buffering, upstream compression…) are **dropped and listed**, never turned into `advanced_config`;
- a host that would lose a protection (several access lists, `auth_request`, mTLS, raw location
  configuration, an access list or certificate that cannot be imported with HTTPS forced) is imported
  **disabled**;
- WebSockets are on, and HTTP/2 whenever there is a certificate, as NPMplus did;
- `block_exploits`, `caching_enabled` and `trust_forwarded_proto` stay off (NPMplus ignored them);
- existing `advanced_config` values are imported as is and flagged;
- Let's Encrypt certificates: files, `live/` links and ACME account copied; renewal file **rebuilt**
  for this fork. The `shortlived` profile and any hooks are dropped: the next renewal (within the
  hour, since these certificates expire within 30 days) gives a 90-day certificate;
- access lists: bcrypt hashes are kept as is (never decrypted) and written unchanged to htpasswd;
- streams with a port range, `grpc`/`path` schemes: skipped, with the reason.

## 6. Roll back

Stop the container, then restore from the backup folder named in the report:

```bash
B=/data/backups/npmplus-import-<date>
cp "$B/database.sqlite" /data/database.sqlite
tar -C / -xzf "$B/files.tar.gz"
```
