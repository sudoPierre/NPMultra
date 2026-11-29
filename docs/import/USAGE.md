# Import depuis NPMplus : utilisation

## 1. Exporter NPMplus (sans rien modifier sur le serveur)

Depuis votre poste, avec une clé SSH déjà autorisée sur le serveur :

```bash
# NPMplus dans Docker, dans le LXC 100 d'un hôte Proxmox
scripts/export-npmplus.sh --host root@192.168.1.172 --lxc 100

# NPMplus dans Docker directement sur l'hôte
scripts/export-npmplus.sh --host root@serveur --data /opt/npmplus
```

Le script :

- se connecte en `BatchMode` (jamais de mot de passe) et affiche chaque commande lancée, sans secret ;
- sauvegarde la base SQLite par l'API de sauvegarde en ligne de SQLite, en lecture seule, avec le
  `better-sqlite3` de l'image NPMplus. La copie passe par `/tmp/npm-export-<date>` dans le conteneur
  (droits 700), qui est supprimé à la fin, même en cas d'erreur ;
- lit en flux, en lecture seule, `tls/certbot/{live,archive,renewal,accounts}`, `tls/custom` et
  `access` ;
- vérifie les sommes SHA-256 des deux côtés ;
- écrit `~/npm-exports/<date>/` (700, hors de tout dépôt git) : `npmplus-export.tar.gz`, le même
  contenu dans `export/`, et `SHA256SUMS`.

L'export contient des clés privées, les clés de compte ACME et des hash de mots de passe. Ne le
committez pas, ne l'envoyez nulle part, et supprimez-le après l'import.

## 2. Simuler

**Interface web** (administrateurs) : Réglages → **Importer depuis NPMplus** → choisir
`npmplus-export.tar.gz` → **Simuler**. Le rapport liste chaque objet avec l'action prévue et sa raison.
Rien n'est modifié.

**Ligne de commande**, dans le conteneur du fork :

```bash
docker cp ~/npm-exports/<date>/npmplus-export.tar.gz npm:/tmp/
docker exec npm /app/scripts/npmplus-import --source /tmp/npmplus-export.tar.gz
```

`--source` accepte aussi un dossier. `--json` donne le rapport en JSON.

## 3. Choisir la stratégie

| Stratégie | Objet déjà présent (même domaine, même nom, mêmes domaines de certificat, même port) |
|---|---|
| `skip` (défaut) | gardé tel quel ; ce qui en dépend utilise l'existant |
| `replace` | mis à jour avec les données importées (son id est conservé) |
| `rename` | access lists et certificats importés à côté avec « (NPMplus) » ; impossible pour les hôtes et les streams |

Un utilisateur existant (même e-mail) n'est **jamais** modifié.

## 4. Importer

**Web** : cocher « J'ai lu ce rapport », puis **Importer**. **CLI** : ajouter `--apply`.

Ce qui se passe :

1. sauvegarde dans `/data/backups/npmplus-import-<date>/` (700) : la base, et une archive de
   `/etc/letsencrypt`, `/data/custom_ssl`, `/data/access` et `/data/nginx` ;
2. toutes les écritures en base dans une seule transaction, et chaque fichier écrit via un journal ;
3. `nginx -t` ; au moindre échec, la transaction est annulée et chaque fichier est remis en l'état ;
4. sinon, commit puis rechargement de nginx.

Relancer le même import ne crée aucun doublon : les objets déjà importés sont reconnus.

## 5. Ce qui change par rapport à NPMplus

Le rapport le détaille objet par objet. En résumé :

- les options propres à NPMplus (HTTP/3, CrowdSec, fancyindex, `X-Frame-Options` automatique,
  normalisation d'URI, buffering, compression amont…) sont **ignorées et listées**, jamais converties en
  `advanced_config` ;
- un hôte qui perdrait une protection (plusieurs access lists, `auth_request`, mTLS, configuration de
  location brute, access list ou certificat non importable avec HTTPS forcé) est importé **désactivé** ;
- les WebSockets sont activés et HTTP/2 dès qu'il y a un certificat, comme NPMplus le faisait ;
- `block_exploits`, `caching_enabled` et `trust_forwarded_proto` restent désactivés (NPMplus les
  ignorait) ;
- les `advanced_config` existantes sont importées telles quelles et signalées ;
- certificats Let's Encrypt : fichiers, liens `live/` et compte ACME copiés ; fichier de
  renouvellement **réécrit** pour ce fork. Le profil `shortlived` et les éventuels hooks sont retirés :
  le prochain renouvellement (dans l'heure, puisque ces certificats expirent sous 30 jours) donne un
  certificat de 90 jours ;
- access lists : les hash bcrypt sont gardés tels quels (jamais déchiffrés) et écrits sans
  transformation dans le htpasswd ;
- streams avec plage de ports, schémas `grpc`/`path` : ignorés, avec la raison.

## 6. Revenir en arrière

Arrêter le conteneur, puis restaurer depuis le dossier de sauvegarde indiqué dans le rapport :

```bash
B=/data/backups/npmplus-import-<date>
cp "$B/database.sqlite" /data/database.sqlite
tar -C / -xzf "$B/files.tar.gz"
```
