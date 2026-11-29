# Conception : jetons API et serveur MCP

Principe directeur : **un jeton API passe par exactement les mêmes contrôles qu'un utilisateur**
(`lib/access.js`, règles `lib/access/*.json`, filtrage par propriétaire, `assertAdvancedConfigAllowed`),
avec des droits **réduits** par ses scopes. Aucun chemin de code ne lui donne plus que son utilisateur.

## A. Jetons API

### Format

`npmat_<préfixe>_<secret>`

- `préfixe` : 12 caractères hexadécimaux aléatoires, unique, stocké en clair et affiché dans l'interface
  pour reconnaître le jeton.
- `secret` : 32 octets aléatoires (`crypto.randomBytes`), en base64url (43 caractères).
- En base, seul `SHA-256(secret)` est stocké. Le secret a 256 bits d'entropie, donc un hachage lent
  n'apporte rien (pas d'attaque par dictionnaire possible). La comparaison se fait avec
  `crypto.timingSafeEqual`. Le jeton complet n'est renvoyé qu'une fois, dans la réponse de création.

### Table `api_token` (migration `20261129120000_api_tokens.js`)

| Colonne | Type | Rôle |
|---|---|---|
| `id` | increments | |
| `created_on`, `modified_on` | dateTime | |
| `user_id` | integer, index | propriétaire |
| `name` | string(100) | libellé choisi par l'utilisateur |
| `prefix` | string(32), unique | partie visible |
| `secret_hash` | string(64) | SHA-256 hexadécimal du secret |
| `scopes` | json | liste de scopes |
| `expires_on` | dateTime | obligatoire (pas de jeton éternel) |
| `last_used_on` | dateTime, nullable | mis à jour au plus une fois par minute |
| `revoked_on` | dateTime, nullable | révocation (la ligne est conservée pour l'audit) |
| `meta` | json | |

Types portables (SQLite, MySQL/MariaDB, Postgres), `down` implémenté.

### Scopes

| Scope | Effet |
|---|---|
| `read` | lecture (`view`) sur toutes les sections |
| `<section>:read` | `view` sur une section |
| `<section>:write` | `manage` sur une section (implique la lecture) |
| `mcp` | autorise l'usage du jeton sur `/api/mcp` |

Sections : `proxy_hosts`, `redirection_hosts`, `dead_hosts`, `streams`, `access_lists`, `certificates`.

### Permissions effectives

Pour chaque section : `min(niveau de l'utilisateur, niveau donné par les scopes)`, avec
`hidden < view < manage`. Un administrateur compte pour `manage` partout, avec la visibilité `all`.

- Le rôle `admin` n'est **jamais** transmis à un accès par jeton : les rôles effectifs sont `["user"]`.
  Conséquences : pas d'accès aux routes réservées aux admins (utilisateurs, réglages, journal d'audit,
  logs, import), et impossible d'écrire une `advanced_config` (bloqué par `assertAdvancedConfigAllowed`).
- La visibilité (`all` / `user`) et `meta.proxy_host_ids` sont ceux de l'utilisateur.
- Utilisateur supprimé ou désactivé : jeton refusé. Jeton créé avant le dernier changement de mot de
  passe : refusé (même règle que pour les JWT, pour qu'une reprise de compte coupe les accès).

### Liste blanche de routes

Middleware `lib/express/api-token-guard.js`, après `jwt()`. Un jeton `npmat_` n'est accepté que sur :

- `GET /` (santé), `GET /schema`, `GET /users/me` ;
- `/nginx/{proxy-hosts,redirection-hosts,dead-hosts,streams,access-lists,certificates}…`, **sauf**
  `GET /nginx/certificates/:id/download` (clé privée) et `POST /nginx/certificates/test-http` (requête
  sortante) ;
- `GET /reports/hosts` ;
- `/mcp` (avec le scope `mcp`).

Partout ailleurs : `403`. En particulier `GET /tokens` (qui fabriquerait un JWT complet), `/users/*`
(mot de passe, 2FA), `/api-tokens` (un jeton ne peut pas créer de jeton) et `/settings`.
`getFreshToken` refuse aussi explicitement les jetons API (défense en profondeur).

### Routes de gestion (session web uniquement, JWT)

| Méthode | Route | Effet |
|---|---|---|
| `GET` | `/api/api-tokens` | mes jetons (un admin peut ajouter `?all=1`) ; jamais le hash |
| `POST` | `/api/api-tokens` | `{name, scopes, expires_in_days}`, avec `expires_in_days` ∈ {7, 30, 90, 180, 365} (90 par défaut) ; renvoie le jeton complet **une seule fois** |
| `DELETE` | `/api/api-tokens/:id` | révocation (propriétaire ou admin) |

Au plus 25 jetons actifs par utilisateur. Le schéma OpenAPI est mis à jour (`schema/paths/api-tokens`).

### Journal d'audit

- `object_type = "api-token"`, actions `created` et `revoked`, avec `meta = {name, prefix, scopes, expires_on}`
  (jamais de secret).
- Toute écriture faite avec un jeton (REST ou MCP) : `internalAuditLog.add` ajoute
  `meta.api_token = {id, name, prefix}` et, pour MCP, `meta.mcp_tool`.

### Interface web

Menu utilisateur (en haut à droite) → « Jetons API » : liste (nom, préfixe, scopes, expiration,
dernière utilisation, état), création (nom, scopes, durée), affichage unique du secret avec bouton
copier, révocation avec confirmation. Chaînes dans `frontend/src/locale/src/en.json` (et `fr.json`).

## B. Serveur MCP

### Route et transport

- `POST /api/mcp`, transport **Streamable HTTP** du SDK officiel `@modelcontextprotocol/sdk`, en mode
  **sans état** (`sessionIdGenerator: undefined`, réponses JSON). Un `McpServer` et un transport
  sont créés par requête : pas d'état partagé entre jetons. `GET` et `DELETE` renvoient `405`.
- La route n'est montée que si `MCP_ENABLED=true`. Sinon, la requête tombe dans le 404 générique,
  comme une route inexistante.

### Variables d'environnement

| Variable | Défaut | Effet |
|---|---|---|
| `MCP_ENABLED` | `false` | active la route |
| `MCP_READ_ONLY` | `false` | n'enregistre aucun outil d'écriture, quel que soit le jeton |
| `MCP_ALLOWED_HOSTS` | `localhost,127.0.0.1,[::1]` | valeurs acceptées pour l'en-tête `Host` (sans le port), contre le DNS rebinding |
| `MCP_ALLOWED_ORIGINS` | vide | si un en-tête `Origin` est présent, il doit figurer ici, sinon `403` (les clients MCP natifs n'en envoient pas) |
| `MCP_RATE_LIMIT` | `60` | requêtes par minute et par jeton |
| `MCP_WRITE_RATE_LIMIT` | `10` | appels d'outils d'écriture par minute et par jeton |
| `MCP_FORWARD_ALLOWLIST` | vide | cibles (`forward_host`) autorisées pour les écritures MCP : IP, CIDR, nom exact ou `*.domaine`. **Vide = toute écriture qui fixe une cible est refusée.** |

### Chaîne de contrôle d'une requête

1. Host et Origin (liste blanche), sinon `403`.
2. Limite d'échecs d'authentification par IP (20 par minute).
3. `Authorization: Bearer npmat_…` obligatoire (un JWT est refusé), jeton valide, non expiré, non
   révoqué, avec le scope `mcp`, sinon `401` ou `403`.
4. Limite de débit par jeton.
5. Le serveur MCP est construit avec **uniquement** les outils autorisés : lecture si la permission
   effective est `view`, écriture si elle est `manage` et que `MCP_READ_ONLY` est désactivé. Un outil
   non autorisé n'existe pas pour ce client.
6. Chaque outil appelle `internal/*` avec l'objet `Access` du jeton, ce qui refait les vérifications de
   permission et de propriétaire.

### Outils V1

Lecture : `list_proxy_hosts`, `get_proxy_host`, `list_redirection_hosts`, `get_redirection_host`,
`list_dead_hosts`, `list_streams`, `list_access_lists`, `list_certificates`, `get_certificate`,
`get_host_counts`.

Écriture : `create_proxy_host`, `update_proxy_host`, `enable_proxy_host`, `disable_proxy_host`,
`create_redirection_host`, `update_redirection_host`, `enable_redirection_host`,
`disable_redirection_host`, `request_letsencrypt_certificate` (défi HTTP-01 uniquement).

Exclus (outils inexistants) : toute suppression, utilisateurs et permissions, réglages, `advanced_config`
et locations personnalisées, défi DNS (il ferait transiter des identifiants DNS par l'agent), import,
logs, tout ce qui exécute des commandes.

Les schémas d'entrée (zod) ne contiennent que des champs simples. Chaque charge est revalidée avec le
**schéma OpenAPI réel** de la route REST correspondante avant d'appeler la logique métier.

### Réponses

Projection explicite, champ par champ, sans `meta` brut ni `advanced_config`. Pour les certificats :
id, nom, domaines, fournisseur, expiration, sans clé ni identifiant DNS. Pour les access lists : nom,
nombre de règles, nombre d'utilisateurs, sans mot de passe ni indice. Les listes sont limitées à
500 éléments.

## D. Analyse des risques

| Risque | Scénario | Parades |
|---|---|---|
| Vol de jeton | Jeton copié depuis la config d'un client MCP ou un log | Secret jamais stocké (SHA-256) ni journalisé ; préfixe visible pour identifier et révoquer ; expiration obligatoire (365 jours au plus) ; révocation immédiate ; `last_used_on` visible ; scopes minimaux ; `mcp` séparé ; reprise de compte (changement de mot de passe) = jetons antérieurs invalides. |
| Injection de prompt → exposition d'un service interne | Une page lue par l'agent lui demande de créer `admin.example.com → 192.168.1.172:8006` | Écritures MCP limitées à `MCP_FORWARD_ALLOWLIST` (vide = refus) ; boucle locale, link-local (métadonnées cloud), `0.0.0.0` et multicast toujours refusés ; noms résolus et chaque adresse vérifiée ; pas de suppression ; pas d'`advanced_config` ; `MCP_READ_ONLY` ; audit avec nom du jeton et outil ; jetons en lecture seule par défaut dans l'interface. |
| Escalade de privilèges | Jeton d'un utilisateur `view` qui tente d'écrire, ou jeton d'admin utilisé pour gérer les utilisateurs | Intersection des permissions dans `Access` ; rôle `admin` retiré ; liste blanche de routes ; pas de création de jeton par jeton ; `GET /tokens` refusé ; outils filtrés et revérifiés par `Access`. |
| SSRF via `forward_host` | Proxy host vers `127.0.0.1:81` (admin), `169.254.169.254` ou `localhost:3000` | Même liste de refus côté MCP ; motif OpenAPI de `forward_host` (pas d'injection nginx) ; `test-http` interdit aux jetons. Le REST garde le comportement d'origine pour les utilisateurs. |
| Déni de service | Boucle d'appels, gros corps, demandes de certificats en rafale | Limite par jeton (60/min), écritures 10/min, échecs d'auth 20/min par IP, `express.json` limité à 100 ko, listes bornées, une demande de certificat à la fois par jeton, `MCP_ENABLED=false` par défaut. |
| Fuite de clés privées | Agent qui demande un certificat ou son téléchargement | Projection explicite des réponses ; téléchargement interdit aux jetons ; test automatisé qui cherche `PRIVATE KEY` et les hash dans les réponses. |
| DNS rebinding | Page web malveillante qui vise `http://npm.lan:81/api/mcp` depuis le navigateur | Vérification `Host` et `Origin` ; Bearer obligatoire, jamais stocké dans un cookie. |
| Enregistrement du secret dans les logs | Middleware de log, erreurs | `log-request` n'enregistre que méthode et chemin ; erreurs d'auth génériques ; test qui vérifie l'absence du secret dans la base et dans la sortie des logs. |

Les risques propres à l'import (archive malveillante, fuite de clés pendant l'export) sont dans
`docs/import/DESIGN.md`.
