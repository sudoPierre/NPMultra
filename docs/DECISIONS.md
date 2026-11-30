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

## Import NPMplus

- **D25. Fichier de renouvellement certbot régénéré, jamais recopié.** Un `renewal/*.conf` peut contenir
  des `pre_hook`/`post_hook`/`deploy_hook` que certbot exécute en root : le fichier du fork est écrit à
  partir d'une liste fermée de valeurs validées (compte, serveur Let's Encrypt, type de clé, défi),
  les hooks sont retirés et signalés.
- **D26. Profil `shortlived` retiré** à l'import, sinon le timer du fork (renouvellement sous 30 jours)
  renouvellerait ces certificats toutes les heures. Le prochain renouvellement donne un certificat de
  90 jours, ECDSA secp384r1 gardé.
- **D27. Hôte importé désactivé plutôt que moins protégé :** plusieurs access lists, `auth_request`,
  mTLS, configuration de location brute, ou access list non importable. Le fork ne sait pas les
  reproduire ; un hôte ouvert à tous serait pire qu'un hôte arrêté.
- **D28. Hash d'access list gardés tels quels** (`meta.hashed = true`), écrits sans transformation dans
  le htpasswd par l'import et par les reconstructions ultérieures, après validation du format (bcrypt,
  apr1, SHA-crypt). Un mot de passe changé ensuite dans l'interface redevient un mot de passe classique.
- **D29. Hash des utilisateurs insérés directement en base** : le modèle `auth` hacherait le hash une
  seconde fois. Les rôles importés se limitent à `admin` ; l'import est réservé aux admins.
- **D30. Ids jamais forcés.** Les lignées `npm-<id>` sont renommées d'après l'id attribué par le fork :
  pas de séquence à réajuster sous Postgres, pas de collision avec l'existant.
- **D31. Configs nginx rendues dans la transaction** à partir de lignes relues dans la transaction, et
  relations préchargées (y compris l'access list d'une location : petit ajout dans `renderLocations`).
  Sans cela, SQLite (une seule connexion) bloquerait, et MySQL/Postgres ne verraient pas les lignes
  non validées.
- **D32. `tar` 7.5.23** (et non la 8.0, publiée la veille) pour lire l'archive en flux ; l'extraction
  est faite par l'import lui-même, sans jamais créer ni suivre de lien.
- **D33. Script d'export par flux SSH** : la base et l'archive des fichiers sont lues sur la sortie
  standard (`pct exec`/`docker exec`), sans copie intermédiaire sur l'hôte. La seule écriture sur le
  serveur est `/tmp/npm-export-<date>` (700) dans le conteneur, pour la sauvegarde SQLite, supprimée
  aussitôt (et par `trap` en cas d'erreur). Sommes SHA-256 vérifiées des deux côtés.
- **D34. Rapport filtré deux fois :** construit champ par champ, puis refusé s'il contient un motif de
  secret (`-----BEGIN`, `$2y$`, `$apr1$`, `dns_provider_credentials`, `totp_secret`…).
- **D35. Sessions d'import en mémoire, une heure,** dans `/data/tmp/npmplus-import` (700) ; les
  dossiers laissés par un redémarrage sont supprimés au premier usage suivant.
- **D36. `express-fileupload` sans limite** (comportement upstream existant) : l'import refuse au-delà
  de 100 Mo, mais le corps est déjà en mémoire. Non modifié ici pour ne pas changer les autres envois ;
  signalé comme point ouvert.

## Réglages MCP dans l'interface

- **D37. L'environnement l'emporte sur l'interface.** Chaque réglage (activation, lecture seule,
  adresses, cibles) vient de sa variable si elle est définie, sinon du réglage `mcp` enregistré, sinon
  de la valeur sûre par défaut (désactivé, aucune cible). Un administrateur qui fixe
  `MCP_ENABLED=false` garde donc la garantie que personne ne peut activer MCP depuis l'interface.
  Les limites de débit et `MCP_ALLOWED_ORIGINS` restent réservés à l'environnement.
- **D38. Réglage contrôlé côté serveur.** Les adresses et les cibles sont validées (nom d'hôte, IP,
  CIDR, `*.domaine`), dédoublonnées et réécrites entièrement ; une valeur d'un autre réglage est
  refusée. Réservé aux administrateurs (comme les autres réglages), et chaque modification est
  inscrite au journal d'audit.
- **D39. « Connecter un client » crée un jeton du compte courant**, limité aux portées `read` et
  `mcp`, plus l'écriture sur les proxy hosts, redirections et certificats si on la demande. Le jeton
  n'est affiché qu'une fois, dans la commande et la configuration à copier, jamais enregistré ailleurs.

## Nom NPMultra et suivi de l'amont

- **D40. « NPMultra » est le nom du dépôt, pas celui du code.** Le dépôt GitHub, sa description et sa
  page d'accueil portent le nom ; l'interface, l'image Docker, les `package.json` et le `README.md` de
  l'amont gardent les leurs. Renommer dans le code ferait entrer chaque mise à jour de NPM en conflit,
  alors que suivre l'amont est une exigence. La page d'accueil est `.github/README.md`, que GitHub
  affiche avant le `README.md` racine et que l'amont n'a pas.
- **D41. Mises à jour par fusion de versions publiées**, sur une branche `upstream-sync/<version>`
  vérifiée par `scripts/update-from-upstream`, puis PR vers `develop` avec un tag de retour arrière.
  Pas de rebase : l'historique de `develop` est publié, et une fusion garde la trace de chaque version.
- **D42. Nettoyage du dépôt :** les branches copiées de l'amont lors du fork (`master`, `v3`,
  `openidc`, branches dependabot…) sont supprimées du fork ; elles restent chez l'amont, et la mise à
  jour lit l'amont directement. Les tags des versions de NPM sont gardés (ils servent de références de
  mise à jour), ainsi que `pre-mcp-20261129`. Le workflow `stale` hérité de l'amont est désactivé sur
  le fork depuis GitHub, sans modifier le fichier, pour ne pas créer de conflit.
