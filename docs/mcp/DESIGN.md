# Design: API tokens and MCP server

Guiding principle: **an API token goes through exactly the same checks as a user**
(`lib/access.js`, `lib/access/*.json` rules, owner filtering, `assertAdvancedConfigAllowed`), with
rights **reduced** by its scopes. No code path gives it more than its user.

## A. API tokens

### Format

`npmat_<prefix>_<secret>`

- `prefix`: 12 random hex characters, unique, stored in clear and shown in the UI to recognise the
  token.
- `secret`: 32 random bytes (`crypto.randomBytes`), base64url (43 characters).
- Only `SHA-256(secret)` is stored. The secret has 256 bits of entropy, so a slow hash adds nothing
  (no dictionary attack is possible). Comparison uses `crypto.timingSafeEqual`. The full token is
  returned once, in the creation response.

### `api_token` table (migration `20261129120000_api_tokens.js`)

| Column | Type | Purpose |
|---|---|---|
| `id` | increments | |
| `created_on`, `modified_on` | dateTime | |
| `user_id` | integer, index | owner |
| `name` | string(100) | label chosen by the user |
| `prefix` | string(32), unique | visible part |
| `secret_hash` | string(64) | hex SHA-256 of the secret |
| `scopes` | json | list of scopes |
| `expires_on` | dateTime | mandatory (no everlasting token) |
| `last_used_on` | dateTime, nullable | updated at most once a minute |
| `revoked_on` | dateTime, nullable | revocation (the row is kept for the audit) |
| `meta` | json | |

Portable types (SQLite, MySQL/MariaDB, Postgres), `down` implemented.

### Scopes

| Scope | Effect |
|---|---|
| `read` | read (`view`) on every section |
| `<section>:read` | `view` on one section |
| `<section>:write` | `manage` on one section (implies read) |
| `mcp` | allows the token on `/api/mcp` |

Sections: `proxy_hosts`, `redirection_hosts`, `dead_hosts`, `streams`, `access_lists`, `certificates`.

### Effective permissions

For each section: `min(user's level, level given by the scopes)`, with `hidden < view < manage`. An
administrator counts as `manage` everywhere, with `all` visibility.

- The `admin` role is **never** passed to a token access: the effective roles are `["user"]`.
  Consequences: no access to admin-only routes (users, settings, audit log, logs, import), and no way
  to write an `advanced_config` (blocked by `assertAdvancedConfigAllowed`).
- Visibility (`all` / `user`) and `meta.proxy_host_ids` are the user's.
- Deleted or disabled user: token refused. Token created before the last password change: refused
  (same rule as JWTs, so that taking an account back cuts every access).

### Route allowlist

Middleware `lib/express/api-token-guard.js`, after `jwt()`. An `npmat_` token is only accepted on:

- `GET /` (health), `GET /schema`, `GET /users/me`;
- `/nginx/{proxy-hosts,redirection-hosts,dead-hosts,streams,access-lists,certificates}…`, **except**
  `GET /nginx/certificates/:id/download` (private key) and `POST /nginx/certificates/test-http`
  (outbound request);
- `GET /reports/hosts`;
- `/mcp` (with the `mcp` scope).

Everywhere else: `403`. In particular `GET /tokens` (which would mint a full JWT), `/users/*`
(password, 2FA), `/api-tokens` (a token cannot create a token) and `/settings`. `getFreshToken` also
refuses API tokens explicitly (defence in depth).

### Management routes (web session only, JWT)

| Method | Route | Effect |
|---|---|---|
| `GET` | `/api/api-tokens` | my tokens (an admin can add `?all=1`); never the hash |
| `POST` | `/api/api-tokens` | `{name, scopes, expires_in_days}`, with `expires_in_days` ∈ {7, 30, 90, 180, 365} (90 by default); returns the full token **once** |
| `DELETE` | `/api/api-tokens/:id` | revocation (owner or admin) |

At most 25 active tokens per user. The OpenAPI schema is updated (`schema/paths/api-tokens`).

### Audit log

- `object_type = "api-token"`, actions `created` and `revoked`, with
  `meta = {name, prefix, scopes, expires_on}` (never a secret).
- Every write made with a token (REST or MCP): `internalAuditLog.add` adds
  `meta.api_token = {id, name, prefix}` and, for MCP, `meta.mcp_tool`.

### Web UI

User menu (top right) → "API Tokens": list (name, prefix, scopes, expiry, last use, state),
creation (name, scopes, duration), one-time display of the secret with a copy button, revocation with
confirmation. Strings in `frontend/src/locale/src/en.json` (and `fr.json`).

## B. MCP server

### Route and transport

- `POST /api/mcp`, **Streamable HTTP** transport from the official `@modelcontextprotocol/sdk`, in
  **stateless** mode (`sessionIdGenerator: undefined`, JSON responses). One `McpServer` and one
  transport are created per request: no state shared between tokens. `GET` and `DELETE` return `405`.
- The route only answers when MCP is enabled. Otherwise the request falls through to the generic 404,
  like a route that does not exist.

### Environment variables

| Variable | Default | Effect |
|---|---|---|
| `MCP_ENABLED` | `false` | turns the route on |
| `MCP_READ_ONLY` | `false` | registers no write tool, whatever the token |
| `MCP_ALLOWED_HOSTS` | `localhost,127.0.0.1,[::1]` | accepted `Host` header values (without port), against DNS rebinding |
| `MCP_ALLOWED_ORIGINS` | empty | when an `Origin` header is present it must be listed here, otherwise `403` (native MCP clients send none) |
| `MCP_RATE_LIMIT` | `60` | requests per minute per token |
| `MCP_WRITE_RATE_LIMIT` | `10` | write tool calls per minute per token |
| `MCP_FORWARD_ALLOWLIST` | empty | targets (`forward_host`) allowed for MCP writes: IP, CIDR, exact name or `*.domain`. **Empty = every write that sets a target is refused.** |

All but the rate limits and `MCP_ALLOWED_ORIGINS` can also be set in Settings → MCP Server; a set
variable wins (see D37).

### Request check chain

1. Host and Origin (allowlist), otherwise `403`.
2. Failed authentication limit per IP (20 per minute).
3. `Authorization: Bearer npmat_…` required (a JWT is refused); the token must be valid, not expired,
   not revoked, with the `mcp` scope, otherwise `401` or `403`.
4. Per-token rate limit.
5. The MCP server is built with **only** the allowed tools: read tools if the effective permission is
   `view`, write tools if it is `manage` and read-only mode is off. A tool that is not allowed does
   not exist for that client.
6. Each tool calls `internal/*` with the token's `Access` object, which runs the permission and owner
   checks again.

### V1 tools

Read: `list_proxy_hosts`, `get_proxy_host`, `list_redirection_hosts`, `get_redirection_host`,
`list_dead_hosts`, `list_streams`, `list_access_lists`, `list_certificates`, `get_certificate`,
`get_host_counts`.

Write: `create_proxy_host`, `update_proxy_host`, `enable_proxy_host`, `disable_proxy_host`,
`create_redirection_host`, `update_redirection_host`, `enable_redirection_host`,
`disable_redirection_host`, `request_letsencrypt_certificate` (HTTP-01 challenge only).

Excluded (the tools do not exist): any deletion, users and permissions, settings, `advanced_config`
and custom locations, DNS challenge (it would pass DNS credentials through the agent), import, logs,
anything that runs commands.

Input schemas (zod) only hold simple fields. Each payload is validated again against the **real
OpenAPI schema** of the matching REST route before the business logic is called.

### Responses

Explicit field-by-field projection, without raw `meta` or `advanced_config`. For certificates: id,
name, domains, provider, expiry, no key or DNS credential. For access lists: name, number of rules,
number of users, no password or hint. Lists are capped at 500 items.

## D. Risk analysis

| Risk | Scenario | Defences |
|---|---|---|
| Token theft | Token copied from an MCP client's config or a log | Secret never stored (SHA-256) or logged; visible prefix to identify and revoke; mandatory expiry (365 days at most); immediate revocation; `last_used_on` visible; minimal scopes; separate `mcp` scope; taking an account back (password change) invalidates earlier tokens. |
| Prompt injection → exposing an internal service | A page read by the agent asks it to create `admin.example.com → 192.168.1.172:8006` | MCP writes limited to the forward allowlist (empty = refused); loopback, link-local (cloud metadata), `0.0.0.0` and multicast always refused; names resolved and every address checked; no deletion; no `advanced_config`; read-only mode; audit with token name and tool; read-only tokens by default in the UI. |
| Privilege escalation | A `view` user's token tries to write, or an admin's token is used to manage users | Permission intersection in `Access`; `admin` role removed; route allowlist; no token creation with a token; `GET /tokens` refused; tools filtered and checked again by `Access`. |
| SSRF through `forward_host` | Proxy host to `127.0.0.1:81` (admin), `169.254.169.254` or `localhost:3000` | Same deny list on the MCP side; OpenAPI pattern on `forward_host` (no nginx injection); `test-http` forbidden to tokens. REST keeps the original behaviour for users. |
| Denial of service | Call loops, large bodies, bursts of certificate requests | Per-token limit (60/min), writes 10/min, failed auth 20/min per IP, `express.json` limited to 100 kB, bounded lists, one certificate request at a time per token, MCP off by default. |
| Private key leak | An agent asks for a certificate or its download | Explicit response projection; download forbidden to tokens; automated test that looks for `PRIVATE KEY` and hashes in responses. |
| DNS rebinding | A malicious web page targets `http://npm.lan:81/api/mcp` from the browser | `Host` and `Origin` checks; Bearer required, never stored in a cookie. |
| Secret written to logs | Logging middleware, errors | `log-request` only records method and path; generic auth errors; a test checks that the secret is absent from the database and the log output. |

Risks specific to the import (malicious archive, key leak during export) are in
`docs/import/DESIGN.md`.
