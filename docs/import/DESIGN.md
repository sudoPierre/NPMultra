# Design: import from NPMplus

## Input format

Produced by `scripts/export-npmplus.sh` (see `USAGE.md`): a folder, or the same as a `.tar.gz` for
upload through the web UI.

```
npmplus-export/
  manifest.json          format, version, date, SHA-256 of the database
  database.sqlite        consistent online backup (SQLite backup API)
  tls/certbot/live/npm-<id>/{cert,chain,fullchain,privkey}.pem     (relative symbolic links)
  tls/certbot/archive/npm-<id>/{cert,chain,fullchain,privkey}<n>.pem
  tls/certbot/renewal/npm-<id>.conf
  tls/certbot/accounts/<ACME server>/directory/<account>/…
  tls/custom/npm-<id>/{fullchain,privkey}.pem
  access/<id>
```

## Architecture

`backend/internal/npmplus-import/`:

| File | Purpose |
|---|---|
| `archive.js` | Safe extraction of the `.tar.gz` and checks on a source folder |
| `source.js` | Reads `database.sqlite` read only (`better-sqlite3`, `readonly`, `trusted_schema=OFF`, `quick_check`) and the certificate files |
| `mapper.js` | Pure NPMplus → NPM functions, with the list of degradations for each object |
| `planner.js` | Simulation: compares with what exists and decides create / replace / skip / rename |
| `apply.js` | The real, transactional import |
| `report.js` | JSON and Markdown report, without secrets (with a final check that refuses any secret pattern) |
| `files.js` | Write paths and the file journal (exact restore) |
| `index.js` | Internal API used by the web route and the command line |

Entry points: `POST /api/import/npmplus` (upload + simulation), `POST /api/import/npmplus/:id/simulate`
(change strategy), `POST /api/import/npmplus/:id/apply` (`{"confirm": true, "strategy": …}`),
`DELETE /api/import/npmplus/:id`. All admin only (web session only: the allowlist refuses API tokens).
Command line: `/app/scripts/npmplus-import --source <folder|archive> [--strategy skip|replace|rename] [--apply]`.

## Object mapping

| NPMplus | Fork | Rules |
|---|---|---|
| `user` + `auth` + `user_permission` | same | bcrypt hash copied as is; 2FA (`totp_*`, `backup_codes`) copied when present; permissions copied (empty `meta`). An e-mail that already exists is **never modified**, whatever the strategy: the existing user becomes the owner. |
| `access_list` (+ `auth`, `client`) | same | Hash copied unchanged, with `meta.hashed = true`; the fork's htpasswd generator writes it as is. The hash is validated (`$2a$`/`$2b$`/`$2y$`/`$apr1$`/`$5$`/`$6$`, no `:` or newline). |
| `certificate` letsencrypt | same + `/etc/letsencrypt` | `archive/` files copied, `live/` links recreated, `renewal/*.conf` rebuilt (paths, the fork's webroot), `required_profile = shortlived` dropped (hourly renewal otherwise), ACME account copied when missing. Certificate/key pair checked (`X509Certificate.checkPrivateKey`). DNS challenge: credentials copied to `meta` (never to the report); plugin missing from the fork = degraded. |
| `certificate` other | same + `/data/custom_ssl` | From `meta` (or the files), pair checked. |
| `proxy_host` | same | Validated with the fork's **OpenAPI POST schema**. WebSockets on (always on in NPMplus); HTTP/2 on when there is a certificate (global in NPMplus); `block_exploits`, `caching_enabled` and `trust_forwarded_proto` off (ignored by NPMplus). A single access list is kept; several access lists, `auth_request`, mTLS or a non-empty `npmplus_location_config`: **host imported disabled** (a protection would be lost). `forward_scheme` `path`/`grpc(s)`: skipped. Options without an equivalent: dropped and listed. |
| `redirection_host` | same | `forward_scheme` `$scheme` → `auto`. |
| `dead_host` | same | |
| `stream` | same | Ports converted to integers; range or non-numeric value: skipped; `npmplus_proxy_protocol_forwarding`, `npmplus_proxy_tls` and `npmplus_advanced_config`: stream disabled or skipped depending on the case, reported. |
| `setting`, `audit_log` | — | Ignored (global settings out of scope, history specific to the instance). |
| existing `advanced_config` | same | Imported as is (the import is admin only), flagged in the report, and checked by `nginx -t`. |

Options without an equivalent are **never** turned into `advanced_config`.

## Conflicts and strategies

An object is in conflict when:

- it was already imported: mapping table `npmplus_import_item` (type, source key = id + `created_on`,
  target id);
- one of its domains is already in use (hosts);
- same name (access list), same set of domains (certificate), same incoming port (stream), same
  e-mail (user).

A source id already taken in the fork by another object is reported (`id_conflict`). Ids are **never**
forced: the fork assigns its own, which works everywhere, Postgres included, without fixing a
sequence. Certificate `npm-<id>` lineages are renamed accordingly.

| Strategy | Effect |
|---|---|
| `skip` (default) | The conflicting object is not imported; objects that depend on it use the existing equivalent (same certificate, same access list) |
| `replace` | The existing object is updated with the imported data (its id is kept); for certificates, files are replaced |
| `rename` | Access lists and certificates are imported alongside, with the " (NPMplus)" suffix; impossible for hosts and streams (unique domain or port): skipped, with the reason |

**Idempotence**: thanks to `npmplus_import_item`, running the same import again finds every object
already imported and skips it (or replaces it, with `replace`), never creating a duplicate, even with
`rename`.

## Real import (transactional)

1. Lock: one import at a time.
2. The simulation is recomputed (the state may have changed): the applied plan is the one just
   recomputed.
3. **Backup** in `/data/backups/npmplus-import-<timestamp>/` (700): database (SQLite: `VACUUM INTO`;
   MySQL/Postgres: JSON export of the tables), and an archive of `/etc/letsencrypt`,
   `/data/custom_ssl`, `/data/access` and `/data/nginx`.
4. Knex transaction: every database write (objects, mappings, audit).
5. In the same transaction: files are written (certificates, htpasswd, nginx configs) through a
   journal that keeps the original of every replaced file and the list of created files.
6. `nginx -t`. On failure, or any other error: the transaction is rolled back, every replaced file is
   restored and created files are deleted. Nothing is applied.
7. Commit, then `nginx -s reload`.

## Report

For each object: type, source id, name or domains, action (`create`, `replace`, `skip`, `rename`,
`disable`), target id, reason, list of degradations (option, value, effect). Plus counters. Before
any output, `report.js` checks that no field contains a secret pattern (`-----BEGIN`, `$2y$`,
`$apr1$`, `dns_provider_credentials`, `totp_secret`…) and throws if one does.

## Risks

| Risk | Defences |
|---|---|
| Key leak during export | Read-only script; temporary folder in 700 with `umask 077`, deleted at the end (even on error, through `trap`); streamed over SSH; local destination in 700, outside any repository (checked); SHA-256 sums; no content printed. |
| Leak during import | Work folder in 700, deleted after the import or after one hour; payloads never logged; report filtered and checked; audit `meta` without keys or hashes; admin only; API tokens refused. |
| Malicious archive: path traversal | Absolute paths, `..`, paths outside the allowlist (`manifest.json`, `database.sqlite`, `tls/…`, `access/<n>`): rejected. |
| Zip bomb | `.tar.gz` only; streaming decompression with caps: 200 MB uncompressed, 20,000 entries, 50 MB per file, 100 MB upload at most; going over = stop and clean up. |
| Symbolic and hard links | Hard links, devices and FIFOs refused. Symbolic links accepted **only** under `tls/certbot/live/npm-<n>/`, with a relative target of exactly `../../archive/npm-<n>/<name><k>.pem` in the same lineage; never followed during extraction (recreated by the import). |
| Booby-trapped SQLite database | Opened read only, `trusted_schema=OFF`, `quick_check`, only the expected tables read, every value validated by the fork's OpenAPI schemas and by `assertHostRenderable` when rendering. |
| nginx injection | Same patterns as the API (`forward_host`, domains, locations, access list addresses); access list hash validated; `nginx -t` before any reload. |
| Overwriting accounts | An existing user is never modified. |
