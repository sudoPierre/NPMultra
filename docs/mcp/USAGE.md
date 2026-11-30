# API tokens and MCP server: usage

## 1. Create an API token

Web UI → user menu → **API Tokens** → **Create API Token**:

- a name (to recognise it in the audit log);
- a duration (7, 30, 90, 180 or 365 days);
- the scopes: "Read everything I can see" (`read`), "Allow use with the MCP server" (`mcp`), and for
  each section no access, read, or read and write.

The token (`npmat_<prefix>_<secret>`) is shown **once**. Only its prefix stays visible. A token never
has more rights than its user, never has the administrator role, and only gives access to hosts,
streams, access lists and certificates.

Through the API (from a web session):

```bash
curl -s -X POST http://npm.lan:81/api/api-tokens \
  -H "Authorization: Bearer <session JWT>" -H "Content-Type: application/json" \
  -d '{"name":"Claude Code (read)","scopes":["read","mcp"],"expires_in_days":30}'
```

Revocation: the **Revoke** button, or `DELETE /api/api-tokens/<id>`. It is immediate. Changing your
password also invalidates all your existing tokens.

REST use:

```bash
curl -s http://npm.lan:81/api/nginx/proxy-hosts -H "Authorization: Bearer npmat_…"
```

## 2. Enable the MCP server

Off by default.

**From the UI** (administrators): Settings → **MCP Server**. It sets whether the server is on, read
only mode, the addresses the server answers on (`MCP_ALLOWED_HOSTS`) and the allowed targets
(`MCP_FORWARD_ALLOWLIST`). Changes apply without a restart and are written to the audit log.

**With environment variables**: a set variable wins over the UI, which then shows the field read only
with the variable's name. For example, `MCP_ENABLED: "false"` prevents turning MCP on from the UI. In
the fork's `compose.yaml`:

```yaml
environment:
  MCP_ENABLED: "true"
  # Names and IPs you reach NPMultra on (Host header, without the port)
  MCP_ALLOWED_HOSTS: "localhost,127.0.0.1,npm.lan,192.168.1.50"
  # Targets the agent may publish (empty = no write that sets a target)
  MCP_FORWARD_ALLOWLIST: "192.168.1.0/24,*.docker.lan"
  # Optional
  # MCP_READ_ONLY: "true"          # no write tool, whatever the token
  # MCP_ALLOWED_ORIGINS: ""        # accepted Origin headers (browsers); empty = refused
  # MCP_RATE_LIMIT: "60"           # requests per minute per token
  # MCP_WRITE_RATE_LIMIT: "10"     # writes per minute per token
```

Loopback, link-local addresses (including 169.254.169.254), `0.0.0.0` and multicast are always refused
as targets, even when listed.

## 3. Connect Claude Code

The simplest way: **MCP Server** page → **Create token**. Pick a name, an access level (read only,
or read and manage proxy hosts, redirections and certificates) and a duration. The UI creates the
token and shows it once, with the `claude mcp add` command; the page also gives the Claude Desktop and
JSON configs. It warns when the page's address is not one of the allowed addresses.

By hand: create a token with at least `mcp`, plus `read` and, if needed, `proxy_hosts:write`, then:

```bash
claude mcp add --transport http npm http://npm.lan:81/api/mcp \
  --header "Authorization: Bearer npmat_…"
claude mcp list
```

In Claude Code: "list my proxy hosts", "create a proxy host app.example.com to 192.168.1.20:8080".

## 4. Available tools

| Tool | Type | Permission needed |
|---|---|---|
| `list_proxy_hosts`, `get_proxy_host`, `get_host_counts` | read | proxy hosts: view |
| `list_redirection_hosts`, `get_redirection_host` | read | redirections: view |
| `list_dead_hosts` | read | 404 hosts: view |
| `list_streams` | read | streams: view |
| `list_access_lists` | read | access lists: view (names and counts, never a password) |
| `list_certificates`, `get_certificate` | read | certificates: view (never a key) |
| `create_proxy_host`, `update_proxy_host`, `enable_proxy_host`, `disable_proxy_host` | write | proxy hosts: manage + forward allowlist |
| `create_redirection_host`, `update_redirection_host`, `enable_redirection_host`, `disable_redirection_host` | write | redirections: manage |
| `request_letsencrypt_certificate` | write | certificates: manage (HTTP challenge only) |

The effective permission is the lower of the user's and the token's scope. A tool that is not allowed
does not appear in the list. There is no tool to delete anything, or to manage users, settings,
advanced config, logs or the import.

## 5. Monitoring

- **Audit log** (admin): every write made with a token carries `api_token` (id, name, prefix) and, for
  MCP, `mcp_tool`.
- **API tokens**: "Last used" and "State" columns. Admins can show every user's tokens.

## 6. `/api/mcp` response codes

| Code | Cause |
|---|---|
| 404 | MCP server off (MCP Server page, or `MCP_ENABLED`) |
| 401 | no API token, or a token that is invalid, expired, revoked or older than the last password change (a session JWT is refused) |
| 403 | token without the `mcp` scope, `Host` not among the allowed addresses, `Origin` not in `MCP_ALLOWED_ORIGINS` |
| 405 | `GET` or `DELETE` (stateless server, `POST` only) |
| 429 | rate limit reached |
