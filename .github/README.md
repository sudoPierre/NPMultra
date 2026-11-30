# NPMultra

NPMultra is a fork of [Nginx Proxy Manager](https://github.com/NginxProxyManager/nginx-proxy-manager)
that follows its releases and adds:

- **Scoped API tokens**: the secret is shown once, expiry is mandatory, a token never has more rights
  than its user, and tokens are revocable and recorded in the audit log.
- **A built-in MCP server**, so an AI agent (Claude Code…) can manage hosts with a token. It is **off
  by default** and is turned on from the MCP Server page or with environment variables. An agent can
  only publish allowed targets, and every write is recorded in the audit log.
- **Import from NPMplus**: a read-only export script and a detailed simulation before the import.
  Let's Encrypt certificates, access lists and users are carried over, with a backup and a full
  rollback on failure.

The web UI has its own look (dark theme, sidebar, dashboard, MCP Server page), drawn in Figma.

Everything else is Nginx Proxy Manager: nginx configuration, Docker image layout, API.

## Documentation

| Topic | Document |
|---|---|
| API tokens and MCP server | [docs/mcp/USAGE.md](../docs/mcp/USAGE.md) |
| Import from NPMplus | [docs/import/USAGE.md](../docs/import/USAGE.md) |
| Updating from Nginx Proxy Manager | [docs/UPSTREAM.md](../docs/UPSTREAM.md) |
| Design decisions | [docs/DECISIONS.md](../docs/DECISIONS.md) |
| Nginx Proxy Manager documentation | [Original README](../README.md) · [nginxproxymanager.com](https://nginxproxymanager.com) |

## Build the image

```bash
cd frontend && yarn install --frozen-lockfile && yarn locale-compile && yarn build && cd ..
docker build -f docker/Dockerfile -t npmultra:latest .
```

The image is used like Nginx Proxy Manager's. It needs the `/data` and `/etc/letsencrypt` volumes and
exposes ports 80, 443 and 81.

## Licence

MIT, like Nginx Proxy Manager. See [LICENSE](../LICENSE).
