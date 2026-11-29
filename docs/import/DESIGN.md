# Conception : import depuis NPMplus

## Format d'entrée

Produit par `scripts/export-npmplus.sh` (voir `USAGE.md`) : un dossier, ou la même chose en `.tar.gz`
pour l'envoi par l'interface web.

```
npmplus-export/
  manifest.json          format, version de NPMplus, date, SHA-256 de chaque fichier
  database.sqlite        sauvegarde en ligne cohérente (API backup de SQLite)
  tls/certbot/live/npm-<id>/{cert,chain,fullchain,privkey}.pem     (liens symboliques relatifs)
  tls/certbot/archive/npm-<id>/{cert,chain,fullchain,privkey}<n>.pem
  tls/certbot/renewal/npm-<id>.conf
  tls/certbot/accounts/<serveur ACME>/directory/<compte>/…
  tls/custom/npm-<id>/{fullchain,privkey}.pem
  access/<id>
```

## Architecture

`backend/internal/npmplus-import/` :

| Fichier | Rôle |
|---|---|
| `archive.js` | Extraction sûre du `.tar.gz` et contrôle d'un dossier source |
| `source.js` | Lecture de `database.sqlite` en lecture seule (`better-sqlite3`, `readonly`, `trusted_schema=OFF`, `quick_check`) et des fichiers de certificats |
| `mapper.js` | Fonctions pures NPMplus → NPM, avec la liste des dégradations pour chaque objet |
| `planner.js` | Simulation : compare avec l'existant, décide créer / remplacer / ignorer / renommer |
| `apply.js` | Import réel, transactionnel |
| `report.js` | Rapport JSON et Markdown, sans secret (avec un contrôle final qui refuse tout motif de secret) |
| `files.js` | Chemins d'écriture et journal des fichiers (restauration à l'identique) |
| `index.js` | API interne utilisée par la route web et la ligne de commande |

Entrées : `POST /api/import/npmplus` (envoi + simulation), `POST /api/import/npmplus/:id/simulate`
(changer de stratégie), `POST /api/import/npmplus/:id/apply` (`{"confirm": true, "strategy": …}`),
`DELETE /api/import/npmplus/:id`. Tout est réservé aux administrateurs (session web uniquement : les
jetons API sont refusés par la liste blanche). Ligne de commande :
`/app/scripts/npmplus-import --source <dossier|archive> [--strategy skip|replace|rename] [--apply]`.

## Correspondance des objets

| NPMplus | Fork | Règles |
|---|---|---|
| `user` + `auth` + `user_permission` | idem | Hash bcrypt copié tel quel ; 2FA (`totp_*`, `backup_codes`) copiée si présente ; permissions copiées (`meta` vide). Un e-mail déjà présent **n'est jamais modifié**, quelle que soit la stratégie : l'utilisateur existant sert de propriétaire. |
| `access_list` (+ `auth`, `client`) | idem | Hash copié sans transformation, avec `meta.hashed = true` ; le générateur de htpasswd du fork l'écrit tel quel. Le hash est validé (`$2a$`/`$2b$`/`$2y$`/`$apr1$`/`$5$`/`$6$`, sans `:` ni retour à la ligne). |
| `certificate` letsencrypt | idem + `/etc/letsencrypt` | Fichiers `archive/` copiés, liens `live/` recréés, `renewal/*.conf` réécrit (chemins, webroot du fork), `required_profile = shortlived` retiré (renouvellement horaire sinon), compte ACME copié s'il manque. Couple certificat/clé vérifié (`X509Certificate.checkPrivateKey`). Défi DNS : identifiants copiés dans `meta` (jamais dans le rapport) ; plugin absent du fork = dégradé. |
| `certificate` other | idem + `/data/custom_ssl` | Depuis `meta` (ou les fichiers), couple vérifié. |
| `proxy_host` | idem | Validé avec le **schéma OpenAPI POST** du fork. WebSockets activés (toujours actifs dans NPMplus) ; HTTP/2 activé s'il y a un certificat (global dans NPMplus) ; `block_exploits`, `caching_enabled` et `trust_forwarded_proto` à 0 (ignorés par NPMplus). Une access list unique est reprise ; plusieurs access lists, `auth_request`, mTLS ou `npmplus_location_config` non vide : **hôte importé désactivé** (une protection serait perdue). `forward_scheme` `path`/`grpc(s)` : ignoré. Options sans équivalent : ignorées, listées. |
| `redirection_host` | idem | `forward_scheme` `$scheme` → `auto`. |
| `dead_host` | idem | |
| `stream` | idem | Ports convertis en entiers ; plage ou valeur non numérique : ignoré ; `npmplus_proxy_protocol_forwarding`, `npmplus_proxy_tls` et `npmplus_advanced_config` : stream désactivé ou ignoré selon le cas, signalé. |
| `setting`, `audit_log` | — | Ignorés (réglages globaux hors périmètre, historique propre à l'instance). |
| `advanced_config` existante | idem | Importée telle quelle (l'import est réservé aux admins), signalée dans le rapport, et validée par `nginx -t`. |

Les options sans équivalent ne sont **jamais** converties en `advanced_config`.

## Conflits et stratégies

Un objet est en conflit si :

- il a déjà été importé : table de correspondance `npmplus_import_item` (type, clé source = id +
  `created_on`, id cible) ;
- un de ses domaines est déjà utilisé (hôtes) ;
- même nom (access list), même ensemble de domaines (certificat), même port entrant (stream), même
  e-mail (utilisateur).

Un id source déjà occupé dans le fork par un autre objet est signalé (`id_conflict`). Les id ne sont
**jamais** forcés : le fork attribue les siens, ce qui fonctionne partout, Postgres compris, sans
réajuster de séquence. Les lignées `npm-<id>` des certificats sont renommées en conséquence.

| Stratégie | Effet |
|---|---|
| `skip` (défaut) | L'objet en conflit n'est pas importé ; les objets qui en dépendent utilisent l'équivalent existant (même certificat, même access list) |
| `replace` | L'objet existant est mis à jour avec les données importées (son id est conservé) ; pour les certificats, fichiers remplacés |
| `rename` | Access lists et certificats importés à côté, avec le suffixe « (NPMplus) » ; impossible pour les hôtes et les streams (domaine ou port unique) : ignorés, avec la raison |

**Idempotence** : grâce à `npmplus_import_item`, relancer le même import retrouve chaque objet déjà
importé et l'ignore (ou le remplace, avec `replace`), sans jamais créer de doublon, même avec `rename`.

## Import réel (transactionnel)

1. Verrou : un seul import à la fois.
2. Simulation recalculée (l'état a pu changer) : le plan appliqué est celui que l'on vient de recalculer.
3. **Sauvegarde** dans `/data/backups/npmplus-import-<horodatage>/` (700) : base (SQLite : `VACUUM INTO` ;
   MySQL/Postgres : export JSON des tables), et archive de `/etc/letsencrypt`, `/data/custom_ssl`,
   `/data/access` et `/data/nginx`.
4. Transaction knex : toutes les écritures en base (objets, correspondances, audit).
5. Dans la même transaction : écriture des fichiers (certificats, htpasswd, configs nginx), via un
   journal qui garde l'original de chaque fichier remplacé et la liste des fichiers créés.
6. `nginx -t`. En cas d'échec, ou de toute autre erreur : rollback de la transaction, restauration de
   chaque fichier remplacé, suppression des fichiers créés. Rien n'est appliqué.
7. Commit, puis `nginx -s reload`.

## Rapport

Pour chaque objet : type, id source, nom ou domaines, action (`create`, `replace`, `skip`, `rename`,
`disable`), id cible, raison, liste des dégradations (option, valeur, effet). Plus des compteurs. Avant
toute sortie, `report.js` vérifie qu'aucun champ ne contient un motif de secret (`-----BEGIN`, `$2y$`,
`$apr1$`, `dns_provider_credentials`, `totp_secret`…) et lève une erreur si c'est le cas.

## Risques

| Risque | Parades |
|---|---|
| Fuite de clés pendant l'export | Script en lecture seule ; dossier temporaire en 700 avec `umask 077`, supprimé à la fin (même en cas d'erreur, via `trap`) ; transfert par scp ; destination locale en 700, hors du dépôt (vérifié) ; sommes SHA-256 ; aucun contenu affiché. |
| Fuite pendant l'import | Dossier de travail en 700 supprimé après l'import ou au bout d'une heure ; aucune journalisation des charges ; rapport filtré et contrôlé ; `meta` d'audit sans clé ni hash ; réservé aux admins ; jetons API refusés. |
| Archive malveillante : path traversal | Chemins absolus, `..`, chemins hors de la liste blanche (`manifest.json`, `database.sqlite`, `tls/…`, `access/<n>`) : rejet. |
| Zip bomb | `.tar.gz` seulement ; décompression en flux avec plafonds : 200 Mo décompressés, 20 000 entrées, 50 Mo par fichier, envoi de 100 Mo au plus ; dépassement = arrêt et nettoyage. |
| Liens symboliques et matériels | Liens matériels, périphériques et FIFO refusés. Liens symboliques acceptés **uniquement** sous `tls/certbot/live/npm-<n>/`, avec une cible relative exactement de la forme `../../archive/npm-<n>/<nom><k>.pem` de la même lignée ; jamais suivis pendant l'extraction (recréés à l'import). |
| Base SQLite piégée | Ouverture en lecture seule, `trusted_schema=OFF`, `quick_check`, lecture des seules tables attendues, validation de chaque valeur par les schémas OpenAPI du fork et par `assertHostRenderable` au rendu. |
| Injection nginx | Mêmes motifs que l'API (`forward_host`, domaines, locations, adresses d'access list) ; hash d'access list validé ; `nginx -t` avant tout reload. |
| Écrasement de comptes | Un utilisateur existant n'est jamais modifié. |
