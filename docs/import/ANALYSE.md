# NPMplus analysis and differences with the fork

Sources: export no. 1 of 2026-11-29 (see `EXPORT_LOG.md`) and NPMplus's code at the exact commit in
production. Only column names, counters and domain names appear here: no certificate, key,
credential or hash content.

NPMplus's code (AGPL-3.0) was only read, to understand its schema; none of it was copied into the fork
(MIT).

## Production instance

| Item | Value |
|---|---|
| Host | Proxmox VE `pve-hydra` (192.168.1.172), no Docker on the host |
| Container | LXC `100` "npmplus" (Alpine, unprivileged, `nesting=1`), started 2026-11-04 14:58:26 |
| Runtime | Docker inside the LXC, `compose.yaml` in `/opt`, container `npmplus`, `network_mode: host` |
| Image | `docker.io/zoeyvid/npmplus:latest` |
| Version | `2026-10-22-r1-8409b1a-2.15.1`, i.e. NPMplus commit **`8409b1a`** (based on NPM 2.15.1) |
| Volume | `/opt/npmplus` (LXC) → `/data` (container) |
| Database | **SQLite**, `/data/npmplus/database.sqlite`, **WAL** mode (no `DB_*` variable) |
| Tools | `sqlite3` on the Proxmox host, missing from the LXC and the image; `better-sqlite3` 12.11.1 in the image |

## Where the data lives

| Data | NPMplus | NPM fork |
|---|---|---|
| SQLite database | `/data/npmplus/database.sqlite` | `/data/database.sqlite` |
| JWT keys | `/data/npmplus/keys.json` | `/data/keys.json` (not imported: specific to each instance) |
| Let's Encrypt | `/data/tls/certbot/{live,archive,renewal,accounts}` | `/etc/letsencrypt/{live,archive,renewal,accounts}` |
| HTTP-01 challenge | `/data/tls/certbot/acme-challenge` | `/data/letsencrypt-acme-challenge` |
| Custom certificates | `/data/tls/custom/npm-<id>/{fullchain,privkey}.pem` + `certificate.meta` | `/data/custom_ssl/npm-<id>/…` + `certificate.meta` |
| Access list htpasswd | `/data/access/<id>` | `/data/access/<id>` |
| Generated nginx config | `/data/nginx/{proxy_host,…}/<id>.conf` | same (regenerated, never imported) |
| Custom snippets | `/data/custom_nginx/*.conf` | `/data/nginx/custom/*.conf` |
| mTLS, ECH | `/data/tls/mtls`, `/data/tls/ech` | no equivalent |

## Schema differences (shared tables)

Columns NPMplus has and the fork does not:

| Table | NPMplus-only columns |
|---|---|
| `proxy_host` | `npmplus_proxy_request_buffering`, `npmplus_proxy_response_buffering`, `npmplus_noindex`, `npmplus_x_frame_options`, `npmplus_auth_request`, `npmplus_auth_request_upstream`, `npmplus_http3_support`, `npmplus_crowdsec_appsec`, `npmplus_upstream_compression`, `npmplus_fancyindex`, `npmplus_location_config`, `npmplus_access_list_ids`, `npmplus_access_list_type`, `npmplus_disable_uri_sanitisation`, `npmplus_spoof_host_header` |
| `redirection_host`, `dead_host` | `npmplus_http3_support` |
| `stream` | `npmplus_proxy_protocol_forwarding`, `npmplus_proxy_tls`, `npmplus_description`, `npmplus_advanced_config`; `incoming_port` and `forwarding_port` are **strings** (integers in the fork) |
| `user_permission` | no `meta` column (the fork has one, for `proxy_host_ids`) |
| extra tables | `npmplus_proxy_host_access_list` (several access lists per host) |

Differences in values and meaning:

- **Access list passwords**: NPMplus stores a **bcrypt hash** in `access_list_auth.password` and
  writes it as is to htpasswd. The fork stores the password **in clear** and generates an `apr1` hash
  on every rebuild. Importing as is would produce a hash of a hash, so a "pre-hashed" mode, written
  unchanged, is needed.
- **Users**: `auth.secret` is a bcrypt hash in both: compatible as is.
- **Locations** (`proxy_host.locations`, JSON): NPMplus adds `npmplus_enabled` and per-location
  `npmplus_*` keys; the fork's API schemas do not accept extra keys.
- `forward_scheme`: NPMplus also accepts `path` (file server), `grpc` and `grpcs`; `forward_host` can
  contain a path; `forward_port` can be empty.
- **Toggles NPMplus ignores** (read in its templates and README): WebSockets *always* on
  (`allow_websocket_upgrade` has no effect), HTTP/2 on globally (`http2_support` has no effect),
  `block_exploits`, `caching_enabled` and `trust_forwarded_proto` unused by its templates.
- **URI**: the fork always sends the raw `$request_uri` (`conf.d/include/proxy.conf`), which equals
  `npmplus_disable_uri_sanitisation = 1`. With `0`, NPMplus sends the normalised URI.
- **X-Frame-Options**: NPMplus adds `SAMEORIGIN` by default on every host; the fork adds nothing.
- **Let's Encrypt certificates**: NPMplus uses the **`shortlived`** profile by default (about
  6 days) and ECDSA secp384r1 keys. The fork renews any certificate expiring within 30 days, with
  `--force-renewal`, on every hourly timer run. Keeping the `shortlived` profile would cause one renewal
  per hour and hit Let's Encrypt's rate limit. The `renewal/*.conf` files hold absolute
  `/data/tls/certbot/...` paths to rewrite, and `[renewalparams] account` names an ACME account in
  `accounts/` that must be imported.

## NPMplus features without an equivalent in the fork, and actual use

| Feature | Fork equivalent | Used in this instance |
|---|---|---|
| HTTP/3 / QUIC (`npmplus_http3_support`) | no | no (0 of 19 hosts) |
| CrowdSec (bouncer, AppSec `npmplus_crowdsec_appsec`) | no | no: `crowdsec.conf` present but `ENABLED=false`, AppSec 0/19 |
| ModSecurity / CRS | no | no: default files only, `modsecurity-extra.conf` empty |
| openappsec, Anubis | no | no (services commented out in `compose.yaml`) |
| File server (`forward_scheme = path`), built-in PHP (PHP83/84/85) | no | no (schemes `http` ×18, `https` ×1) |
| fancyindex | no | no (0/19) |
| `auth_request` (Authelia/Authentik…) | no | no (`none` ×19) |
| Several access lists per host, `npmplus_access_list_type` | one access list per host | no: the link table only references deleted hosts; `public` ×19 |
| mTLS (`npmplus_mtls_certificate_id`) | no | no (0 certificates, 0 hosts) |
| `npmplus_location_config` (raw config per location) | location `advanced_config` | no (empty ×19) |
| noindex, buffering, upstream compression, spoofed Host | no | no (0/19 everywhere) |
| X-Frame-Options per host | no | **yes, implicitly**: `SAMEORIGIN` ×19 (the default) |
| Disable URI normalisation | the fork's native behaviour | **yes**: 7 hosts at `1` (same in the fork), 12 at `0` (less strict in the fork) |
| `reuse_key` (meta) | no (issuance option) | 1 host; the value is kept by `renewal/*.conf` |
| ECH, GoAccess, logrotate, GeoIP, LDAP/NTLM/VTS | no | not configured (`compose.yaml`) |
| `custom_nginx/*.conf` snippets | `/data/nginx/custom/*.conf` | no (all empty) |

## What the configuration contains (counters, deleted items excluded)

| Object | Count | Detail |
|---|---|---|
| Proxy hosts | 19 active (13 soft-deleted) | SSL forced ×17, HSTS ×16, HTTP/2 ×12, WebSocket ×12; non-empty `advanced_config` ×5 (`set_real_ip_from` ×4, `proxy_set_header` ×1); 1 host with 2 locations |
| Redirections, dead hosts, streams | 0 | — |
| Access lists | 2 (5 client rules, 1 user) | attached only to deleted hosts |
| Certificates | 17 (7 deleted) | Let's Encrypt ×15 (HTTP-01, no DNS challenge, so no DNS credentials), custom ×2; 12 used by hosts |
| Let's Encrypt files | 16 `live/` lineages, 16 `renewal/*.conf` | all webroot, ECDSA secp384r1, `shortlived` profile |
| Users | 1 (admin), `all`/`manage` permissions | — |
| Settings | `default-site` | outside the import's scope |

Domains of the active proxy hosts: devmates.fr, oukile.pierre-qui-roule.fr, pierre-qui-roule.fr,
glpi.devmates.fr, sms.pierre-qui-roule.fr, coolify.pierre-qui-roule.fr, app.devmates.fr, api.devmates.fr,
api.myval.pierre-qui-roule.fr, vault.myval.fr, jelly.pierre-qui-roule.fr, pierroflix.stream,
seer.pierroflix.stream, movomatic.pierroflix.stream, api-grossesse.pierre-qui-roule.fr, stage.myval.fr,
stage.api.myval.fr, stage.admin.myval.fr, stage.pro.myval.fr.

## Conclusion

The configuration uses almost none of NPMplus's own features. Points the import must handle:

1. Keep the effective behaviour: WebSockets on everywhere and HTTP/2 on whenever there is a
   certificate (what NPMplus did).
2. Report the degradations: `X-Frame-Options: SAMEORIGIN` is no longer added (19 hosts); the URI is
   no longer normalised for 12 hosts; HTTP/3 is not available.
3. Certificates: rewrite the `renewal/*.conf` paths, import the ACME account, leave the `shortlived`
   profile to avoid hourly renewals, keep ECDSA.
4. Access lists: import the bcrypt hashes unchanged.
5. The 5 `advanced_config` values are standard nginx directives: they can be imported as is (checked
   by `nginx -t`), and the report flags them.
