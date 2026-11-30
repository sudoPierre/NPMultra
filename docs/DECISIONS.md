# Technical decisions

Where a choice was debatable, the safest option was taken. Each entry gives the reason.

## Upstream sync

- **D1. Base = `develop` after merging the v2.17.1 release.** The fork's `develop` was already identical
  to `upstream/develop`, which holds v2.17.1 plus 7 later commits (translations, one DNS plugin entry).
  Merging the tag changes no file and makes the release visible in the history. Going back to a strict
  v2.17.1 would have removed those 7 commits for no security benefit.
- **D2. Tag `pre-mcp-20261129`** on `develop` before any merge (commit `ed29cccd`), pushed to `origin`.

## Access to the NPMplus server

- **D3. SSH user `root`**, confirmed by the owner (the brief had a `<ssh-user>` placeholder), with
  `ssh -o BatchMode=yes` so that no password prompt is ever possible.
- **D4. The LXC is read through `/proc/<pid>/root`** from the Proxmox host, without `pct enter` or
  `pct mount` (a mount would change the host's state).
- **D5. SQLite backup with the NPMplus container's `better-sqlite3`.** The host's `sqlite3` resolves
  symbolic links, and `/proc/<pid>/root` is a magic link: it opened a file on the host, not the
  database. The `sqlite3` command-line tool exists neither in the LXC nor in the image. As the brief
  allowed ("use the container's tool… docker exec limited to the export command"), the backup goes
  through `docker exec -i npmplus node -` with the image's SQLite library: the database is opened
  `readonly` and copied with SQLite's backup API (the same as `.backup`). The copy is written to
  `/tmp/npm-export-<date>` in the container (700), taken out through `/proc`, then that folder is
  deleted.
- **D6. `tls/certbot/accounts` is part of the export.** Without the ACME account referenced by
  `renewal/*.conf`, certbot cannot renew. It is one more private key, under the same rules as the TLS
  keys.

## API tokens

- **D7. Built into `lib/access.js`** rather than as a parallel check: every existing rule applies
  without duplication.
- **D8. A token never has the `admin` role,** even when an admin creates it: the admin routes and
  `advanced_config` stay out of reach by construction.
- **D9. Route allowlist** for tokens rather than a denylist: a new upstream route is closed to tokens
  by default.
- **D10. SHA-256, not bcrypt,** for the secret: 256 random bits leave no room for a dictionary attack,
  and there is no bcrypt cost on every request. Constant-time comparison.
- **D11. Mandatory expiry,** 365 days at most, 90 by default, and at most 25 active tokens per user.
- **D12. Token dates in epoch seconds (`bigInteger`).** `better-sqlite3`, `mysql2` and `pg` do not
  read `dateTime` back in the same time zone, and expiry is a security check. It is the same format as
  `auth.meta.password_changed_at`.
- **D13. A password change invalidates API tokens issued before it,** like JWTs: taking an account
  back must cut every access.
- **D14. `NPM_KEYS_FILE`** (`/data/keys.json` by default): the only non-intrusive way to run the tests
  with a database outside the container, since `lib/config.js` calls `process.exit(1)` when it cannot
  write `/data/keys.json`. No effect in production.
- **D15. `yarn test` → `node --test "test/**/*.test.js"`.** `node --test test/` fails on Node 22
  ("Cannot find module"). The glob works on Node 22 and on the image's Node 26.
- **D16. Test helpers in `backend/testing/`,** because Node runs every `.js` file under `test/` as a
  test.
- **D17. Translations:** `en` and `fr`, plus `pt`, `pt-br`, `et` and `vi`, which the Vitest tests
  require to be complete. Other languages fall back to English, as for other recent upstream additions
  (`check-locales.cjs` already reported missing `fa` keys before this work).

## MCP server

- **D18. Stateless mode** (`sessionIdGenerator: undefined`, JSON responses): one server and one
  transport per request, no state shared between tokens, nothing to expire, and `GET`/`DELETE` → `405`.
- **D19. `MCP_ENABLED` is read on every request,** and a disabled route falls through to the generic
  404: a disabled MCP route cannot be told apart from a route that does not exist.
- **D20. An empty `MCP_FORWARD_ALLOWLIST` means no MCP write can set a target.** It is the only
  structural defence against a prompt injection that would publish an internal service. Loopback,
  link-local, unspecified and multicast addresses stay forbidden even when listed, and
  `enable_proxy_host` checks the target of the host and its locations again.
- **D21. Only allowed tools are registered** for a given client (effective permission and
  `MCP_READ_ONLY`). The business logic checks every call with `Access` anyway.
- **D22. No DNS challenge over MCP in V1:** it would pass DNS credentials through the agent.
  `request_letsencrypt_certificate` only accepts the HTTP challenge, one request at a time per token.
- **D23. Custom locations and `advanced_config` are not exposed:** they carry raw nginx configuration
  (and `advanced_config` is refused to tokens anyway).
- **D24. Exact versions for the SDK and zod** (`@modelcontextprotocol/sdk` 1.32.2, `zod` 4.6.7), each
  published more than a month earlier.

## NPMplus import

- **D25. The certbot renewal file is rebuilt, never copied.** A `renewal/*.conf` can hold
  `pre_hook`/`post_hook`/`deploy_hook` entries that certbot runs as root: the fork's file is written
  from a closed list of checked values (account, Let's Encrypt server, key type, challenge); hooks are
  dropped and reported.
- **D26. The `shortlived` profile is dropped** on import, otherwise the fork's timer (renewal within
  30 days) would renew those certificates every hour. The next renewal gives a 90-day certificate,
  ECDSA secp384r1 kept.
- **D27. An imported host is disabled rather than less protected:** several access lists,
  `auth_request`, mTLS, raw location configuration, or an access list that cannot be imported. The fork
  cannot reproduce them; a host open to everyone would be worse than a stopped one.
- **D28. Access list hashes are kept as is** (`meta.hashed = true`) and written unchanged to htpasswd,
  by the import and by later rebuilds, after a format check (bcrypt, apr1, SHA-crypt). A password
  changed later in the UI becomes an ordinary password again.
- **D29. User hashes are inserted directly in the database:** the `auth` model would hash the hash a
  second time. Imported roles are limited to `admin`; the import is for admins only.
- **D30. Ids are never forced.** `npm-<id>` lineages are renamed after the id the fork assigns: no
  sequence to fix on Postgres, no collision with existing rows.
- **D31. nginx configs are rendered inside the transaction,** from rows read back inside the
  transaction, with relations preloaded (including a location's access list: a small addition to
  `renderLocations`). Otherwise SQLite (a single connection) would deadlock, and MySQL/Postgres would
  not see uncommitted rows.
- **D32. `tar` 7.5.23** (not 8.0, published the day before) to read the archive as a stream; the
  import does the extraction itself, never creating or following a link.
- **D33. Export script streamed over SSH:** the database and the file archive are read from standard
  output (`pct exec`/`docker exec`), without an intermediate copy on the host. The only write on the
  server is `/tmp/npm-export-<date>` (700) inside the container, for the SQLite backup, deleted right
  away (and by `trap` on error). SHA-256 sums are checked on both ends.
- **D34. The report is filtered twice:** built field by field, then refused if it contains a secret
  pattern (`-----BEGIN`, `$2y$`, `$apr1$`, `dns_provider_credentials`, `totp_secret`…).
- **D35. Import sessions live in memory for one hour,** in `/data/tmp/npmplus-import` (700); folders
  left by a restart are deleted on the next use.
- **D36. `express-fileupload` has no limit** (existing upstream behaviour): the import refuses more
  than 100 MB, but the body is already in memory. Left unchanged so other uploads keep working;
  reported as an open point.

## MCP settings in the UI

- **D37. The environment wins over the UI.** Each setting (enabled, read only, addresses, targets)
  comes from its variable when that is set, otherwise from the saved `mcp` setting, otherwise from the
  safe default (off, no target). An admin who sets `MCP_ENABLED=false` therefore keeps the guarantee
  that nobody can turn MCP on from the UI. Rate limits and `MCP_ALLOWED_ORIGINS` stay
  environment-only.
- **D38. The setting is checked on the server.** Addresses and targets are validated (host name, IP,
  CIDR, `*.domain`), de-duplicated and stored in full; a value from another setting is refused. Admin
  only (like the other settings), and every change is written to the audit log.
- **D39. "Connect a client" creates a token for the current account,** limited to the `read` and
  `mcp` scopes, plus write access to proxy hosts, redirections and certificates when asked for. The
  token is shown once, inside the command and config to copy, and stored nowhere else.

## The NPMultra name and following upstream

- **D40. "NPMultra" is the repository's name and the UI's, not the code's.** The GitHub repository,
  its description, its front page and, since the redesign (D43), the web UI carry the name. The Docker
  image, the `package.json` files and upstream's `README.md` keep theirs: renaming them would make
  every NPM update conflict. The front page is `.github/README.md`, which GitHub shows before the root
  `README.md` and which upstream does not have.
- **D41. Updates by merging published releases,** on an `upstream-sync/<version>` branch checked by
  `scripts/update-from-upstream`, then a PR to `develop` with a rollback tag. No rebase: the history of
  `develop` is published, and a merge records each release.
- **D42. Repository cleanup:** the branches copied from upstream when forking (`master`, `v3`,
  `openidc`, dependabot branches…) are deleted from the fork; they remain upstream, and updates read
  upstream directly. NPM release tags are kept (they are the update references), and so is
  `pre-mcp-20261129`. The `stale` workflow inherited from upstream is disabled on the fork from GitHub,
  without changing the file, to avoid a conflict.
- **D50. `main` is the release branch.** Installs (the Proxmox script in
  [homelab-scripts](https://github.com/sudoPierre/homelab-scripts)) build from `main`; work and
  upstream syncs still go to `develop`, which stays the default branch, and `main` is moved forward to
  a tested state of `develop`. Not `master`: upstream's `master` is stock NPM, and the fork's copy of
  it was deleted (D42) to avoid that confusion.

## Redesign (Figma "NPMultra")

- **D43. The redesign lives in `frontend/src/npmultra/`, not in upstream's components.** The theme is a
  stylesheet that overrides Tabler's variables and a few component styles (`theme.css`), so upstream's
  pages (lists, modals, forms) take the new look unchanged. The sidebar shell, the dashboard, the MCP
  Server page and the token modal are new files. Upstream files touched: `Router.tsx` (shell and
  routes), `main.tsx` (one import), `index.html` (title and icons), the login page (logo block),
  `EventFormatter.tsx` (one `export`) and the fork's Settings layout. The NPMultra icons are new
  files in `public/images/npmultra/`; upstream's `public/images/favicon/` is left as it is. Upstream's header, menu and footer are no longer rendered but stay
  in the tree, so their updates still merge cleanly.
- **D44. Only real data is shown.** The design has "Calls · 24h", a per-client view and per-tool
  switches; the backend tracks none of these. The dashboard shows the time of the last MCP call
  instead (the latest `last_used_on` among MCP tokens), "clients" are active tokens with the `mcp`
  scope, and the tool list shows which tools are exposed (write tools disappear in read-only mode)
  without switches that would do nothing.
- **D45. No web font is downloaded.** Inter and Roboto Mono are listed first in the font stacks and
  used when installed; otherwise the system font applies. Loading them from Google Fonts would make
  every admin page call a third party, and bundling them would add files and a dependency.
- **D46. A light theme is kept.** The design is dark only; the sun button already switched themes
  upstream, so the light theme uses the same warm palette, inverted, rather than removing the choice.
- **D47. Claude Desktop goes through `mcp-remote`.** Claude Desktop's config only starts local
  servers; the generated snippet runs `npx mcp-remote <url>` with the token in an environment variable
  (`--allow-http` when the page is served over HTTP).
- **D48. The section pages are NPMultra pages too.** Theming upstream's lists was not enough to match
  the design (title and count outside the card, one row per object with an icon, a kebab menu). Proxy
  hosts, redirections, streams, 404 hosts, access lists, certificates, users, audit logs, logs and
  settings are rewritten in `src/npmultra/pages/` on a shared list component, and `Router.tsx` points
  to them. They call the same hooks, API functions and modals as upstream's pages, which stay in the
  tree unchanged: upstream fixes to a modal or a hook still apply, and a change to one of upstream's
  list pages has to be carried over by hand (listed in `UPSTREAM.md`). Settings are a list of rows
  whose edit button opens upstream's panel in a modal.
- **D49. MCP settings live on the MCP Server page.** Read-only mode, allowed addresses and targets
  moved from Settings to an "Access and limits" card on that page, next to the switch and the tokens;
  the Settings tab is gone. Same setting, same rules (D37, D38): a value set in the environment is
  shown locked.
