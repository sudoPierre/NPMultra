# Backend analysis (NPMultra fork)

Analysed base: `develop` synced with the upstream release **v2.17.1** (merge `66c055cc`).
`develop` also holds 7 upstream commits made after the release (translations and one DNS plugin entry).

## Entry point and routes

- `backend/index.js`: migrations (`migrate.js`), `setup.js` (JWT keys, initial user), OpenAPI schema
  compilation, timers (hourly certificate renewal, IP ranges), then `app.listen(3000)`. nginx
  (port 81) proxies `/api` to it.
- `backend/app.js`: Express 5. Middleware order: `express-fileupload`, `body-parser` (JSON and
  urlencoded), compression, CORS, security headers, **`lib/express/jwt.js`** (puts the Bearer token in
  `res.locals.token`), then `routes/main.js`. The error handler only returns the message when
  `err.public` is true.
- `backend/routes/main.js`: `/schema`, `/tokens`, `/users`, `/audit-log`, `/logs`, `/reports`,
  `/settings`, `/version`, `/nginx/{proxy-hosts,redirection-hosts,dead-hosts,streams,access-lists,certificates}`.
  Each route calls `jwtdecode()` (`lib/express/jwt-decode.js`), which creates
  `res.locals.access = new Access(token)`.
- Validation: `lib/validator/api.js` validates bodies against `schema/paths/**` (OpenAPI 3.1, ajv);
  `lib/validator/index.js` validates parameters.

## Authentication

- `models/token.js`: RS256 JWT signed with the key from `setup.js`, `scope: ["user"]`, `attrs.id` =
  user id, 1 day by default.
- `internal/token.js`: `getTokenFromEmail` (login + 2FA), **`getFreshToken`** (`GET /api/tokens`
  returns a new JWT for the bearer of the current token), `verify2FA`, `getTokenFromUser` (login-as).
- `lib/access.js`: loads the JWT, checks that the user exists, is neither deleted nor disabled, and
  that the token was issued **after** the last password change (`auth.meta.password_changed_at`).
- Rate limiting: `lib/express/rate-limit.js` (fixed in-memory window, bounded, key = the nginx admin
  IP from `X-NPM-Peer-Addr` + a startup secret), used on login.

## Permissions

- Roles: `admin` or nothing (`Access` adds the `user` role in memory).
- `user_permission` (one row per user): `visibility` (`all`, or `user` = "created items only"), and
  for each section `proxy_hosts`, `redirection_hosts`, `dead_hosts`, `streams`, `access_lists`,
  `certificates` a value of `hidden` / `view` / `manage`. `meta.proxy_host_ids` (added in 2.17) gives a
  `user` access to specific proxy hosts they did not create.
- `lib/access/*.json`: one JSON Schema rule per action (`proxy_hosts:list`, `:get`, `:create`, …).
  An admin always passes (`roles#/definitions/admin`); otherwise `view` is needed to read and `manage`
  to write, and for `get`/`update` the id must be among the visible objects (`loadObjects`).
- Owner filtering: in each `internal/*` module, `getAll` adds `owner_user_id = <user>` (or
  `scopeToOwnerOrAllowed` for proxy hosts) when `permission_visibility !== "all"`.
- `internal/host.js#assertAdvancedConfigAllowed`: only an admin can write an `advanced_config` (host
  or location). An important anchor: an access without the admin role cannot inject raw nginx
  configuration.

## Business logic modules (`backend/internal/`)

`proxy-host`, `redirection-host`, `dead-host`, `stream`, `access-list`, `certificate`, `user`,
`setting`, `audit-log`, `nginx` (writes files from the Liquid templates, `nginx -t`,
`nginx -s reload`, `.err` on failure), `host` (domain uniqueness, SSL/HSTS cleanup), `report`,
`log-viewer`, `2fa`, `token`, `ip_ranges`, `remote-version`.
Each host `create`/`update`/`enable`/`disable`: `access.can()`, domain checks, database write,
`internalNginx.configure()` (test, write, test, reload), audit entry.

## Audit log

`internal/audit-log.js#add(access, {action, object_type, object_id, meta})` → `audit_log` table
(`user_id`, `object_type`, `object_id`, `action`, JSON `meta`). `user_id` defaults to the token's
bearer. Admins only can read it (`auditlog:list`). The frontend shows events through
`EventFormatter` (object type + action).

## Sensitive data exposed by the API

- Certificates: `meta.certificate_key` and `meta.dns_provider_credentials` are removed from
  responses; **but** `GET /api/nginx/certificates/:id/download` returns an archive that contains the
  private key.
- Access lists: passwords are replaced by a `hint`, but they are **stored in clear** in
  `access_list_auth.password`; the htpasswd file is generated with `openssl passwd -apr1`.
- Users: `auth.secret` (bcrypt) is never returned.

## Migrations

Knex, `backend/migrations/YYYYMMDDHHMMSS_name.js`, `up`/`down`; the latest is
`20260906220000_user_permission_meta.js`. They must work on SQLite, MySQL/MariaDB and Postgres
(simple types, `json`, `integer`, `dateTime`).

## Tests

- Backend: `node --test test/` (built-in runner). A single file today (`test/nginx-values.test.js`,
  75 tests, no database). With Node 22 locally, `node --test test/` fails ("Cannot find module …
  backend/test"): the `test/*.test.js` glob is needed. The Docker image uses a newer Node that accepts
  the folder.
- Frontend: Vitest (60 tests).
- Cypress (`test/`): needs the Docker development stack.
- Lint: Biome in `backend/` and `frontend/`.

## Docker build

`docker/Dockerfile`, on the `nginxproxymanager/nginx-full:certbot-node` image. It copies `backend/`
and `frontend/dist` (the frontend must be built first), then runs `yarn install` in `/app`.
s6-overlay starts `prepare`, `nginx`, `backend`. There is no `.dockerignore`: build from a clean tree
(without `node_modules` compiled for macOS).

## Consequences for API tokens and the MCP server

1. The safest place for API tokens is **inside `lib/access.js`**: all the existing access control
   (JSON rules, owner filtering, `assertAdvancedConfigAllowed`) then applies without duplication.
2. An API token must never carry the `admin` role. Per-section permissions become
   `min(user's permission, token's scope)`, and visibility stays the user's. Effects: no access to
   admin-only routes (users, settings, audit) and no `advanced_config`.
3. Escalation paths to close explicitly: `GET /api/tokens` (would mint a full JWT from an API token),
   `/users/*` routes (password change, 2FA), certificate download (private key). A route allowlist for
   API tokens handles them.
4. MCP tools can call `internal/*` with the token's `Access` object: the same checks as the REST API.
