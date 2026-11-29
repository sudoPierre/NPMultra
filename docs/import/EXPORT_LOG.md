# Journal des commandes SSH sur le serveur NPMplus

Serveur : `192.168.1.172` (hôte Proxmox `pve-hydra`), utilisateur `root`, authentification par clé uniquement
(`ssh -o BatchMode=yes` : la connexion échoue au lieu de demander un mot de passe).

Règles appliquées : lecture seule, aucune modification hors de `/tmp/npm-export-<date>` (droits 700),
dossier supprimé à la fin de chaque export. Aucun secret n'apparaît dans les arguments ci-dessous ;
les sorties contenant potentiellement des secrets ont été filtrées côté serveur avant affichage.

Les commandes sont reproduites telles qu'elles ont été lancées (les boucles d'affichage locales sont omises).

## 2026-11-29 — Reconnaissance (lecture seule)

| # | Commande | But |
|---|---|---|
| 1 | `hostname; uptime; uname -sr; command -v docker sqlite3 mysqldump; docker ps …` | Identifier l'hôte. Résultat : hôte Proxmox, pas de Docker sur l'hôte, `sqlite3` présent. |
| 2 | `pct list; qm list; ss -ltnp \| grep -E ":(80\|443\|81)\b"` | Lister conteneurs LXC et VM. NPMplus = LXC `100` (`npmplus`). |
| 3 | `pct config 100 \| grep -vE "^(description\|#)"` | Configuration du LXC (Alpine, non privilégié, `nesting=1`). |
| 4 | `lxc-info -n 100 -p -H; ps -o etimes=,lstart= -p <pid>` | PID d'init du LXC et heure de démarrage (référence d'uptime : démarré le 2026-11-04 14:58:26). |
| 5 | `ls /proc/<pid>/root/opt …` | Lecture du système de fichiers du LXC depuis l'hôte, sans y exécuter quoi que ce soit. |
| 6 | `sed -E "s/((PASS\|PWD\|SECRET\|TOKEN\|KEY\|API\|AUTH\|CRED)[A-Z_]*[:=] *).*/\1<masqué>/I" /proc/<pid>/root/opt/compose.yaml` | Lire le `compose.yaml` en masquant toute valeur sensible. Image `docker.io/zoeyvid/npmplus:latest`, volume `/opt/npmplus:/data`, `network_mode: host`. |
| 7 | `find /proc/<pid>/root/opt/npmplus -maxdepth 3 …` (noms uniquement) | Arborescence de `/data` (sans lire les fichiers). |
| 8 | `grep -m1 '"version"' /proc/<pid-node>/root/app/package.json; grep -E "^(NPM\|DB_)…" /proc/<pid-node>/environ` (valeurs sensibles masquées) | Version exacte : `2026-10-22-r1-8409b1a-2.15.1`. Aucune variable `DB_*` : SQLite. |
| 9 | `ls -la /proc/<pid>/root/opt/npmplus/npmplus /…/access` ; `grep -cvE "^\s*(#\|$)"` sur `custom_nginx/*.conf`, `crowdsec.conf`, `modsecurity-extra.conf` ; `grep -iE "^\s*ENABLED" crowdsec.conf` | Emplacement de la base (`/data/npmplus/database.sqlite`, mode WAL) et usage réel des snippets (comptes de lignes seulement). |
| 10 | `ls -l /proc/<pid>/root/usr/bin/sqlite3 /proc/<pid-node>/root/usr/bin/sqlite3 …` | Vérifier la présence de `sqlite3` dans le LXC et dans l'image : absent des deux. |
| 11 | `ls -d /proc/<pid-node>/root/app/node_modules/better-sqlite3 …; grep -m1 '"version"' …/better-sqlite3/package.json` | Bibliothèque SQLite disponible dans l'image : `better-sqlite3` 12.11.1. |

## 2026-11-29 — Export n°1 (analyse)

| # | Commande | Résultat |
|---|---|---|
| 12 | `P=$(lxc-info -n 100 -p -H); umask 077; mkdir -m 700 /tmp/npm-export-20261129; sqlite3 "file:…?mode=ro" ".backup …"` | Échec : le `sqlite3` de l'hôte résout les liens symboliques, et `/proc/<pid>/root` est un lien « magique » : il cherchait la base sur l'hôte. Le dossier temporaire (vide) a été créé. |
| 13 | Même chose avec `sqlite3 -readonly …` | Même échec, rien d'écrit. |
| 14 | `pct exec 100 -- docker exec npmplus sh -c "umask 077 && mkdir -m 700 /tmp/npm-export-20261129 && node -e …"` | Erreur de guillemets dans le script `node -e` : seul le dossier temporaire du conteneur a été créé (vide). |
| 15 | `pct exec 100 -- docker exec -i npmplus node -` avec, sur l'entrée standard : `new Database("/data/npmplus/database.sqlite", {readonly: true, fileMustExist: true}).backup("/tmp/npm-export-20261129/database.sqlite")` | Sauvegarde en ligne cohérente (API backup de SQLite, base ouverte en lecture seule). `backup ok`. |
| 16 | `cp /proc/<pid-node>/root/tmp/npm-export-20261129/database.sqlite /tmp/npm-export-20261129/` puis `pct exec 100 -- docker exec npmplus rm -rf /tmp/npm-export-20261129` ; `sqlite3 -readonly /tmp/npm-export-20261129/database.sqlite "PRAGMA integrity_check;"` | Copie sortie du conteneur ; dossier temporaire du conteneur supprimé (vérifié) ; intégrité `ok`. |
| 17 | `tar -C /proc/<pid>/root/opt/npmplus -cf /tmp/npm-export-20261129/files.tar tls/certbot/live tls/certbot/archive tls/certbot/renewal tls/custom access` ; `sha256sum … > SHA256SUMS` | Archive en lecture seule des certificats et des fichiers d'access lists. |
| 18 | `scp root@192.168.1.172:/tmp/npm-export-20261129/{database.sqlite,files.tar,SHA256SUMS} ~/npm-exports/20261129/` (local) | Transfert ; sommes de contrôle vérifiées en local (`OK`). |
| 19 | `rm -rf /tmp/npm-export-20261129 && test ! -e /tmp/npm-export-20261129` | Dossier temporaire du serveur supprimé (vérifié). |

Remarque : cet export n°1 n'incluait pas `tls/certbot/accounts` ; le script `scripts/export-npmplus.sh`
l'ajoute, car le renouvellement Let's Encrypt en a besoin (voir `docs/import/DESIGN.md`).
