# Analyse du backend (fork sudoPierre/nginx-proxy-manager)

Base analysée : `develop` synchronisée avec la release upstream **v2.17.1** (fusion `66c055cc`).
`develop` contient en plus 7 commits upstream postérieurs à la release (traductions et une entrée de plugin DNS).

## Point d'entrée et routes

- `backend/index.js` : migrations (`migrate.js`), `setup.js` (clés JWT, utilisateur initial), compilation
  du schéma OpenAPI, timers (renouvellement des certificats toutes les heures, plages IP), puis
  `app.listen(3000)`. nginx (port 81) fait le proxy vers `/api`.
- `backend/app.js` : Express 5. Ordre des middlewares : `express-fileupload`, `body-parser` (JSON et
  urlencoded), compression, CORS, en-têtes de sécurité, **`lib/express/jwt.js`** (extrait le Bearer dans
  `res.locals.token`), puis `routes/main.js`. Le gestionnaire d'erreurs ne renvoie le message que si
  `err.public` est vrai.
- `backend/routes/main.js` : `/schema`, `/tokens`, `/users`, `/audit-log`, `/logs`, `/reports`,
  `/settings`, `/version`, `/nginx/{proxy-hosts,redirection-hosts,dead-hosts,streams,access-lists,certificates}`.
  Chaque route appelle `jwtdecode()` (`lib/express/jwt-decode.js`), qui crée `res.locals.access = new Access(token)`.
- Validation : `lib/validator/api.js` valide les corps contre `schema/paths/**` (OpenAPI 3.1, ajv) ;
  `lib/validator/index.js` valide les paramètres.

## Authentification

- `models/token.js` : JWT RS256 signé avec la clé de `setup.js`, `scope: ["user"]`, `attrs.id` = id
  utilisateur, durée par défaut 1 jour.
- `internal/token.js` : `getTokenFromEmail` (login + 2FA), **`getFreshToken`** (`GET /api/tokens`
  renvoie un nouveau JWT pour le porteur du jeton courant), `verify2FA`, `getTokenFromUser` (login-as).
- `lib/access.js` : charge le JWT, vérifie que l'utilisateur existe, n'est ni supprimé ni désactivé,
  et que le jeton a été émis **après** le dernier changement de mot de passe (`auth.meta.password_changed_at`).
- Limitation de débit : `lib/express/rate-limit.js` (fenêtre fixe en mémoire, bornée, clé = IP de
  l'admin nginx via `X-NPM-Peer-Addr` + secret de démarrage), utilisée sur le login.

## Permissions

- Rôles : `admin` ou rien (le rôle `user` est ajouté en mémoire par `Access`).
- `user_permission` (une ligne par utilisateur) : `visibility` (`all` ou `user` = « éléments créés
  uniquement »), et pour chaque section `proxy_hosts`, `redirection_hosts`, `dead_hosts`, `streams`,
  `access_lists`, `certificates` une valeur `hidden` / `view` / `manage`. `meta.proxy_host_ids` (ajout
  2.17) donne à un utilisateur `user` l'accès à des proxy hosts précis qu'il n'a pas créés.
- `lib/access/*.json` : une règle JSON Schema par action (`proxy_hosts:list`, `:get`, `:create`, …).
  L'admin passe toujours (`roles#/definitions/admin`) ; sinon `view` est requis en lecture et `manage`
  en écriture, et pour `get`/`update` l'id doit faire partie des objets visibles (`loadObjects`).
- Filtrage par propriétaire : dans chaque module `internal/*`, `getAll` ajoute
  `owner_user_id = <utilisateur>` (ou `scopeToOwnerOrAllowed` pour les proxy hosts) quand
  `permission_visibility !== "all"`.
- `internal/host.js#assertAdvancedConfigAllowed` : seul un admin peut écrire une `advanced_config`
  (hôte ou location). Point d'appui important : un accès qui n'a pas le rôle admin ne peut pas injecter
  de configuration nginx brute.

## Modules de logique métier (`backend/internal/`)

`proxy-host`, `redirection-host`, `dead-host`, `stream`, `access-list`, `certificate`, `user`,
`setting`, `audit-log`, `nginx` (génération des fichiers via les templates Liquid, `nginx -t`,
`nginx -s reload`, `.err` en cas d'échec), `host` (unicité des domaines, nettoyage SSL/HSTS),
`report`, `log-viewer`, `2fa`, `token`, `ip_ranges`, `remote-version`.
Chaque `create`/`update`/`enable`/`disable` d'hôte : `access.can()`, vérification des domaines,
écriture en base, `internalNginx.configure()` (test, écriture, test, reload), entrée d'audit.

## Journal d'audit

`internal/audit-log.js#add(access, {action, object_type, object_id, meta})` → table `audit_log`
(`user_id`, `object_type`, `object_id`, `action`, `meta` JSON). `user_id` par défaut = porteur du jeton.
Lecture réservée aux admins (`auditlog:list`). Le frontend affiche les événements via
`EventFormatter` (type d'objet + action).

## Données sensibles exposées par l'API

- Certificats : `meta.certificate_key` et `meta.dns_provider_credentials` sont retirés des réponses ;
  **mais** `GET /api/nginx/certificates/:id/download` renvoie une archive contenant la clé privée.
- Access lists : les mots de passe sont remplacés par un indice (`hint`), mais ils sont **stockés en
  clair** dans `access_list_auth.password` ; le fichier htpasswd est généré par `openssl passwd -apr1`.
- Utilisateurs : `auth.secret` (bcrypt) n'est jamais renvoyé.

## Migrations

Knex, `backend/migrations/YYYYMMDDHHMMSS_nom.js`, `up`/`down`, la dernière est
`20260906220000_user_permission_meta.js`. Elles doivent fonctionner sur SQLite, MySQL/MariaDB et
Postgres (types simples, `json`, `integer`, `dateTime`).

## Tests

- Backend : `node --test test/` (Node intégré). Un seul fichier aujourd'hui
  (`test/nginx-values.test.js`, 75 tests, sans base). Avec Node 22 en local, `node --test test/`
  échoue (« Cannot find module … backend/test ») : il faut le motif `test/*.test.js`. L'image Docker
  utilise une version de Node plus récente qui accepte le dossier.
- Frontend : Vitest (60 tests).
- Cypress (`test/`) : nécessite la stack Docker de développement.
- Lint : Biome dans `backend/` et `frontend/`.

## Build Docker

`docker/Dockerfile`, sur l'image `nginxproxymanager/nginx-full:certbot-node`. Il copie `backend/` et
`frontend/dist` (le frontend doit être construit avant), puis lance `yarn install` dans `/app`.
s6-overlay lance `prepare`, `nginx`, `backend`. Il n'y a pas de `.dockerignore` : il faut construire
depuis un arbre propre (sans `node_modules` compilés pour macOS).

## Conséquences pour les jetons API et le serveur MCP

1. Le plus sûr est d'intégrer les jetons API **dans `lib/access.js`** : tout le contrôle d'accès existant
   (règles JSON, filtrage par propriétaire, `assertAdvancedConfigAllowed`) s'applique alors sans
   duplication.
2. Un jeton API ne doit jamais porter le rôle `admin`. Les permissions par section deviennent
   `min(permission de l'utilisateur, scope du jeton)`, et la visibilité reste celle de l'utilisateur.
   Effets : pas d'accès aux routes réservées aux admins (utilisateurs, réglages, audit), pas
   d'`advanced_config`.
3. Points d'escalade à fermer explicitement : `GET /api/tokens` (fabriquerait un JWT complet à partir
   d'un jeton API), routes `/users/*` (changement de mot de passe, 2FA), téléchargement de certificat
   (clé privée). Une liste blanche de routes pour les jetons API s'en charge.
4. Les outils MCP peuvent appeler `internal/*` avec l'objet `Access` du jeton : mêmes contrôles que l'API REST.
