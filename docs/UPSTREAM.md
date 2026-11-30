# Updating NPMultra from Nginx Proxy Manager

NPMultra is a fork of [Nginx Proxy Manager](https://github.com/NginxProxyManager/nginx-proxy-manager)
(NPM). It follows upstream: every published NPM release can be merged into `develop`, then `main`
is moved forward to it once tested (D50).

## Why this stays possible

- **NPMultra's code lives mostly in its own files**. Of the 85 files changed compared to upstream, 56
  do not exist in NPM: API tokens, MCP server, NPMplus import, their tests and their documentation.
  Upstream cannot conflict with those files.
- **Upstream files are only touched in a few places**, with small insertions: route registration,
  the token check in `lib/access.js`, a few lines in `nginx.js` and `access-list.js`.
- **NPMultra's migrations are dated after upstream's** and are only ever added (never edited), so
  upstream's apply in order.

## What was measured (2026-11-30)

`develop` already contains all of upstream (v2.17.1 and upstream's `develop`): nothing to catch up
today.

To estimate future updates, `git merge-tree` simulated merging real stretches of NPM's history with
NPMultra's changes:

| Simulated gap | Upstream commits | Conflicting files |
|---|---|---|
| v2.17.0 → v2.17.1 (one minor release) | 27 | 2 |
| v2.16.0 → v2.17.1 (two months) | 149 | 7 |
| v2.15.0 → v2.17.1 (six months) | 299 | 9 |
| v2.13.6 → v2.17.1 (ten months) | 659 | 12 |

The conflicts always fall in the same files:

| File | Nature of the conflict | Resolution |
|---|---|---|
| `backend/package.json`, `backend/yarn.lock` | dependencies updated upstream | take upstream's version, add back `@modelcontextprotocol/sdk`, `tar`, `zod` and the `test` script, then `yarn install` to regenerate the lock |
| `frontend/src/locale/src/*.json` | keys added at the same place in alphabetical order | keep both sides |
| `backend/routes/main.js` | routes added at the same place | keep both sides |
| `backend/lib/config.js` | `NPM_KEYS_FILE` (tests) | keep NPMultra's line |
| `backend/lib/access.js` | API token branch in `load()` and `can()` | keep both; check that any new upstream permission also goes through `hasApiScope` |
| `frontend/src/Router.tsx`, `frontend/src/main.tsx`, `frontend/src/pages/Login/index.tsx` | NPMultra shell, theme import and login logo (D43) | keep NPMultra's layout; add any new upstream route inside `<Shell>` and, if it needs a menu entry, in `src/npmultra/Sidebar.tsx` |
| `frontend/index.html` | NPMultra title, description and icons (`public/images/npmultra/`) | keep NPMultra's `<title>` and icon links; take any other upstream change |
| `frontend/src/pages/Nginx/*`, `Access`, `Certificates`, `Users`, `AuditLog`, `Logs`, `Settings` | not rendered: replaced by `src/npmultra/pages/` (D48) | merge upstream's version as is; if it adds a column, an action or a filter, add it to the matching NPMultra page |
| `backend/internal/nginx.js`, `backend/internal/access-list.js`, `backend/lib/nginx-values.js` | preloaded access lists and kept htpasswd hashes (NPMplus import) | keep both; the import tests check the result |

## Procedure

```bash
scripts/update-from-upstream          # latest published vX.Y.Z release
scripts/update-from-upstream v2.18.0  # or a given release
```

The script:

1. fetches upstream and updates `develop` from `origin`;
2. creates the `upstream-sync/<release>` branch and merges the release into it;
3. runs lint, tests and the schema check on the backend, then lint, tests and build on the frontend.

It never pushes and never touches `develop`. On conflict it lists the files involved. Once they are
resolved (see the table above) and committed, `scripts/update-from-upstream --check` runs the checks
again.

Then:

1. build the image and test it (MCP on and off, a test import):
   ```bash
   cd frontend && yarn locale-compile && yarn build && cd ..
   docker build -f docker/Dockerfile -t npmultra:test .
   ```
2. push the branch and open a PR to `develop` on the fork;
3. create a rollback tag before merging, for example `pre-sync-v2.18.0`.

Rollback after a merge:

```bash
git push --force-with-lease origin pre-sync-<release>:develop
```

## Rules that keep it simple

- Put NPMultra code in **new files** rather than in upstream's. UI code goes in `frontend/src/npmultra/`,
  and styling changes go in `theme.css` rather than in upstream components.
- After an update, open the UI: a new upstream page or style may need a rule in `theme.css`, and a new
  menu entry in upstream's `SiteMenu.tsx` must be added to the NPMultra sidebar.
- Do not reformat or reorganise upstream files.
- Never edit an existing migration; date new ones after upstream's latest.
- Update dependencies through upstream (Dependabot), not in the fork.
