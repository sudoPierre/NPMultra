# NPMultra

NPMultra est un fork de [Nginx Proxy Manager](https://github.com/NginxProxyManager/nginx-proxy-manager)
qui suit ses versions et ajoute :

- **Jetons d'API** à portée limitée : secret affiché une seule fois, expiration obligatoire, jamais
  plus de droits que leur utilisateur, révocables, et inscrits au journal d'audit.
- **Serveur MCP** intégré, pour qu'un agent IA (Claude Code…) gère les hôtes avec un jeton. Il est
  **désactivé par défaut** et s'active dans Paramètres → Serveur MCP ou par variables d'environnement.
  Un agent ne peut publier que les cibles autorisées, et chaque écriture est inscrite au journal
  d'audit.
- **Import depuis NPMplus** : script d'export en lecture seule et simulation détaillée avant
  l'import. Les certificats Let's Encrypt, les access lists et les utilisateurs sont repris, avec une
  sauvegarde et un retour arrière complet en cas d'échec.

Tout le reste est Nginx Proxy Manager, inchangé : interface, configuration nginx, image Docker.

## Documentation

| Sujet | Document |
|---|---|
| Jetons d'API et serveur MCP | [docs/mcp/USAGE.md](../docs/mcp/USAGE.md) |
| Import depuis NPMplus | [docs/import/USAGE.md](../docs/import/USAGE.md) |
| Mise à jour avec Nginx Proxy Manager | [docs/UPSTREAM.md](../docs/UPSTREAM.md) |
| Choix de conception | [docs/DECISIONS.md](../docs/DECISIONS.md) |
| Documentation de Nginx Proxy Manager | [README d'origine](../README.md) · [nginxproxymanager.com](https://nginxproxymanager.com) |

## Construire l'image

```bash
cd frontend && yarn install --frozen-lockfile && yarn locale-compile && yarn build && cd ..
docker build -f docker/Dockerfile -t npmultra:latest .
```

L'image s'utilise comme celle de Nginx Proxy Manager. Elle a besoin des volumes `/data` et
`/etc/letsencrypt`, et expose les ports 80, 443 et 81.

## Licence

MIT, comme Nginx Proxy Manager. Voir [LICENSE](../LICENSE).
