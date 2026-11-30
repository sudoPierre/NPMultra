# Jetons API et serveur MCP : utilisation

## 1. Créer un jeton API

Interface web → menu utilisateur (en haut à droite) → **Jetons API** → **Créer un jeton API** :

- un nom (pour le reconnaître dans le journal d'audit) ;
- une durée (7, 30, 90, 180 ou 365 jours) ;
- les scopes : « Lire tout ce que je peux voir » (`read`), « Autoriser l'usage avec le serveur MCP »
  (`mcp`), et pour chaque section aucun accès, lecture ou lecture et écriture.

Le jeton (`npmat_<préfixe>_<secret>`) n'est affiché **qu'une fois**. Seul son préfixe reste visible.
Un jeton n'a jamais plus de droits que son utilisateur, jamais le rôle administrateur, et ne donne
accès qu'aux hôtes, streams, access lists et certificats.

Par l'API (depuis une session web) :

```bash
curl -s -X POST http://npm.lan:81/api/api-tokens \
  -H "Authorization: Bearer <JWT de session>" -H "Content-Type: application/json" \
  -d '{"name":"Claude Code (lecture)","scopes":["read","mcp"],"expires_in_days":30}'
```

Révocation : bouton **Révoquer**, ou `DELETE /api/api-tokens/<id>`. Elle est immédiate. Changer son
mot de passe invalide aussi tous ses jetons existants.

Utilisation en REST :

```bash
curl -s http://npm.lan:81/api/nginx/proxy-hosts -H "Authorization: Bearer npmat_…"
```

## 2. Activer le serveur MCP

Désactivé par défaut.

**Depuis l'interface** (administrateurs) : Paramètres → **Serveur MCP**. On y règle l'activation, la
lecture seule, les adresses sur lesquelles le serveur répond (`MCP_ALLOWED_HOSTS`) et les cibles
autorisées (`MCP_FORWARD_ALLOWLIST`). Le changement s'applique sans redémarrage et il est inscrit au
journal d'audit.

**Par variables d'environnement** : une variable définie l'emporte sur l'interface, qui affiche alors
le champ en lecture seule avec le nom de la variable. Par exemple, `MCP_ENABLED: "false"` interdit
d'activer MCP depuis l'interface. Dans le `compose.yaml` du fork :

```yaml
environment:
  MCP_ENABLED: "true"
  # Noms et IP sous lesquels vous joignez NPM (en-tête Host, sans le port)
  MCP_ALLOWED_HOSTS: "localhost,127.0.0.1,npm.lan,192.168.1.50"
  # Cibles que l'agent a le droit de publier (vide = aucune écriture qui fixe une cible)
  MCP_FORWARD_ALLOWLIST: "192.168.1.0/24,*.docker.lan"
  # Optionnel
  # MCP_READ_ONLY: "true"          # aucun outil d'écriture, quel que soit le jeton
  # MCP_ALLOWED_ORIGINS: ""        # en-têtes Origin acceptés (navigateurs) ; vide = refusés
  # MCP_RATE_LIMIT: "60"           # requêtes par minute et par jeton
  # MCP_WRITE_RATE_LIMIT: "10"     # écritures par minute et par jeton
```

L'adresse de loopback, les adresses link-local (dont 169.254.169.254), `0.0.0.0` et le multicast sont
toujours refusés comme cible, même s'ils figurent dans la liste.

## 3. Brancher Claude Code

Le plus simple : Paramètres → Serveur MCP → **Connecter un client**. Choisissez un nom, un accès
(lecture seule, ou lecture et gestion des proxy hosts, redirections et certificats) et une durée.
L'interface crée le jeton et affiche, une seule fois, la commande `claude mcp add` et la configuration
JSON pour les autres clients. Elle prévient aussi si l'adresse de la page n'est pas dans la liste des
adresses autorisées.

À la main : créez un jeton avec au moins `mcp`, plus `read` et, si besoin, `proxy_hosts:write`, puis :

```bash
claude mcp add --transport http npm http://npm.lan:81/api/mcp \
  --header "Authorization: Bearer npmat_…"
claude mcp list
```

Dans Claude Code : « liste mes proxy hosts », « crée un proxy host app.example.com vers
192.168.1.20:8080 ».

## 4. Outils disponibles

| Outil | Type | Permission nécessaire |
|---|---|---|
| `list_proxy_hosts`, `get_proxy_host`, `get_host_counts` | lecture | proxy hosts : view |
| `list_redirection_hosts`, `get_redirection_host` | lecture | redirections : view |
| `list_dead_hosts` | lecture | 404 hosts : view |
| `list_streams` | lecture | streams : view |
| `list_access_lists` | lecture | access lists : view (noms et compteurs, jamais de mot de passe) |
| `list_certificates`, `get_certificate` | lecture | certificats : view (jamais de clé) |
| `create_proxy_host`, `update_proxy_host`, `enable_proxy_host`, `disable_proxy_host` | écriture | proxy hosts : manage + `MCP_FORWARD_ALLOWLIST` |
| `create_redirection_host`, `update_redirection_host`, `enable_redirection_host`, `disable_redirection_host` | écriture | redirections : manage |
| `request_letsencrypt_certificate` | écriture | certificats : manage (défi HTTP uniquement) |

La permission effective est le minimum entre celle de l'utilisateur et le scope du jeton. Un outil
non autorisé n'apparaît pas dans la liste. Il n'y a aucun outil de suppression, ni de gestion des
utilisateurs, des réglages, de l'advanced config, des logs ou de l'import.

## 5. Suivi

- **Journal d'audit** (admin) : chaque écriture faite par un jeton porte `api_token` (id, nom,
  préfixe) et, pour MCP, `mcp_tool`.
- **Jetons API** : colonnes « Dernière utilisation » et « État ». Les admins peuvent afficher les jetons
  de tous les utilisateurs.

## 6. Codes de réponse de `/api/mcp`

| Code | Cause |
|---|---|
| 404 | serveur MCP désactivé (Paramètres → Serveur MCP, ou `MCP_ENABLED`) |
| 401 | pas de jeton API, jeton invalide, expiré, révoqué ou antérieur au dernier changement de mot de passe (un JWT de session est refusé) |
| 403 | jeton sans scope `mcp`, `Host` absent des adresses autorisées, `Origin` absent de `MCP_ALLOWED_ORIGINS` |
| 405 | `GET` ou `DELETE` (serveur sans état, `POST` uniquement) |
| 429 | limite de débit atteinte |
