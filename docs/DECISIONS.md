# Décisions techniques

Quand un choix était discutable, c'est l'option la plus sûre qui a été retenue. Chaque entrée donne
la justification.

## Synchronisation upstream

- **D1. Base = `develop` après fusion de la release v2.17.1.** `develop` du fork était déjà identique à
  `upstream/develop`, qui contient v2.17.1 plus 7 commits ultérieurs (traductions, une entrée de plugin
  DNS). La fusion du tag ne change aucun fichier et rend la release visible dans l'historique. Revenir à
  v2.17.1 stricte aurait retiré ces 7 commits sans bénéfice de sécurité.
- **D2. Tag `pre-mcp-20261129`** sur `develop` avant toute fusion (commit `ed29cccd`), poussé sur `origin`.

## Accès au serveur NPMplus

- **D3. Utilisateur SSH `root`**, confirmé par vous (le brief contenait `<utilisateur-ssh>`), avec
  `ssh -o BatchMode=yes` pour qu'aucune demande de mot de passe ne soit possible.
- **D4. Lecture du LXC par `/proc/<pid>/root`** depuis l'hôte Proxmox, sans `pct enter` ni `pct mount`
  (un montage modifierait l'état de l'hôte).
- **D5. Sauvegarde SQLite par `better-sqlite3` du conteneur NPMplus.** Le `sqlite3` de l'hôte résout les
  liens symboliques et `/proc/<pid>/root` est un lien magique : il ouvrait un fichier de l'hôte, pas la
  base. Le `sqlite3` en ligne de commande n'existe ni dans le LXC ni dans l'image. Conformément au brief
  (« utilise celui du conteneur… docker exec limité à la commande d'export »), la sauvegarde passe par
  `docker exec -i npmplus node -` avec la bibliothèque SQLite de l'image : base ouverte en
  `readonly`, API backup de SQLite (la même que `.backup`). La copie est écrite dans
  `/tmp/npm-export-<date>` du conteneur (700), sortie par `/proc`, puis ce dossier est supprimé.
- **D6. `tls/certbot/accounts` fait partie de l'export.** Sans le compte ACME référencé par
  `renewal/*.conf`, certbot ne peut pas renouveler. C'est une clé privée de plus : elle suit les mêmes
  règles que les clés TLS.

## Jetons API

- **D7. Intégration dans `lib/access.js`** plutôt qu'un contrôle parallèle : toutes les règles existantes
  s'appliquent sans duplication.
- **D8. Jamais de rôle `admin` pour un jeton,** même créé par un admin : les routes d'administration
  et l'`advanced_config` restent inaccessibles par construction.
- **D9. Liste blanche de routes** pour les jetons, plutôt qu'une liste noire : une nouvelle route upstream
  est fermée aux jetons par défaut.
- **D10. SHA-256 et non bcrypt** pour le secret : 256 bits aléatoires, aucune attaque par dictionnaire
  possible, et pas de coût bcrypt à chaque requête. Comparaison à temps constant.
- **D11. Expiration obligatoire,** 365 jours au plus, 90 par défaut, et 25 jetons actifs au plus par
  utilisateur.
- **D12. Dates des jetons en secondes epoch (`bigInteger`).** `better-sqlite3`, `mysql2` et `pg` ne
  relisent pas les `dateTime` avec le même fuseau horaire, et l'expiration est un contrôle de sécurité.
  C'est le même format que `auth.meta.password_changed_at`.
- **D13. Un changement de mot de passe invalide les jetons API émis avant,** comme les JWT : reprendre un
  compte doit couper tous les accès.
- **D14. `NPM_KEYS_FILE`** (`/data/keys.json` par défaut) : seul moyen non intrusif de lancer les tests
  avec base hors du conteneur, `lib/config.js` faisant `process.exit(1)` s'il ne peut pas écrire
  `/data/keys.json`. Sans effet en production.
- **D15. `yarn test` → `node --test "test/**/*.test.js"`.** `node --test test/` échoue avec Node 22
  (« Cannot find module »). Le motif fonctionne avec Node 22 comme avec le Node 26 de l'image.
- **D16. Utilitaire de test dans `backend/testing/`,** car Node exécute comme un test tout fichier `.js`
  placé sous `test/`.
- **D17. Traductions :** `en` et `fr`, plus `pt`, `pt-br`, `et` et `vi`, que les tests Vitest exigent
  complets. Les autres langues retombent sur l'anglais, comme pour les autres ajouts récents upstream
  (`check-locales.cjs` signalait déjà des clés manquantes en `fa` avant ce travail).

## Serveur MCP

- **D18. Mode sans état** (`sessionIdGenerator: undefined`, réponses JSON) : un serveur et un
  transport par requête, aucun état partagé entre jetons, rien à expirer, et `GET`/`DELETE` → `405`.
- **D19. `MCP_ENABLED` lu à chaque requête,** et route désactivée = repli vers le 404 générique : on ne
  peut pas distinguer une route MCP désactivée d'une route inexistante.
- **D20. `MCP_FORWARD_ALLOWLIST` vide = aucune écriture MCP qui fixe une cible.** C'est la seule parade
  structurelle contre une injection de prompt qui ferait publier un service interne. Loopback,
  link-local, non spécifié et multicast restent interdits même s'ils sont listés, et `enable_proxy_host`
  revérifie la cible de l'hôte et de ses locations.
- **D21. Seuls les outils autorisés sont enregistrés** pour un client donné (permission effective et
  `MCP_READ_ONLY`). La logique métier revérifie de toute façon chaque appel avec `Access`.
- **D22. Défi DNS exclu de MCP en V1 :** il ferait transiter des identifiants DNS par l'agent.
  `request_letsencrypt_certificate` n'accepte que le défi HTTP, une demande à la fois par jeton.
- **D23. Locations personnalisées et `advanced_config` non exposées :** elles portent de la
  configuration nginx brute (et l'`advanced_config` est de toute façon refusée aux jetons).
- **D24. SDK et zod en versions exactes** (`@modelcontextprotocol/sdk` 1.32.2, `zod` 4.6.7), publiées
  depuis plus d'un mois.
