# Analyse de NPMplus et différences avec le fork

Sources : export n°1 du 2026-11-29 (voir `EXPORT_LOG.md`) et code de NPMplus au commit exact en
production. Seuls des noms de colonnes, des compteurs et des noms de domaine figurent ici : aucun
contenu de certificat, de clé, d'identifiant ni de hash.

Le code de NPMplus (AGPL-3.0) a seulement été lu, pour comprendre son schéma ; aucune ligne n'en a été
reprise dans le fork (MIT).

## Instance en production

| Élément | Valeur |
|---|---|
| Hôte | Proxmox VE `pve-hydra` (192.168.1.172), pas de Docker sur l'hôte |
| Conteneur | LXC `100` « npmplus » (Alpine, non privilégié, `nesting=1`), démarré le 2026-11-04 14:58:26 |
| Exécution | Docker dans le LXC, `compose.yaml` dans `/opt`, conteneur `npmplus`, `network_mode: host` |
| Image | `docker.io/zoeyvid/npmplus:latest` |
| Version | `2026-10-22-r1-8409b1a-2.15.1`, soit le commit **`8409b1a`** de NPMplus (basé sur NPM 2.15.1) |
| Volume | `/opt/npmplus` (LXC) → `/data` (conteneur) |
| Base | **SQLite**, `/data/npmplus/database.sqlite`, mode **WAL** (aucune variable `DB_*`) |
| Outils | `sqlite3` présent sur l'hôte Proxmox, absent du LXC et de l'image ; `better-sqlite3` 12.11.1 dans l'image |

## Emplacement des données

| Donnée | NPMplus | Fork NPM |
|---|---|---|
| Base SQLite | `/data/npmplus/database.sqlite` | `/data/database.sqlite` |
| Clés JWT | `/data/npmplus/keys.json` | `/data/keys.json` (non importées : propres à chaque instance) |
| Let's Encrypt | `/data/tls/certbot/{live,archive,renewal,accounts}` | `/etc/letsencrypt/{live,archive,renewal,accounts}` |
| Défi HTTP-01 | `/data/tls/certbot/acme-challenge` | `/data/letsencrypt-acme-challenge` |
| Certificats personnalisés | `/data/tls/custom/npm-<id>/{fullchain,privkey}.pem` + `certificate.meta` | `/data/custom_ssl/npm-<id>/…` + `certificate.meta` |
| htpasswd des access lists | `/data/access/<id>` | `/data/access/<id>` |
| Config nginx générée | `/data/nginx/{proxy_host,…}/<id>.conf` | identique (régénérée, jamais importée) |
| Snippets personnalisés | `/data/custom_nginx/*.conf` | `/data/nginx/custom/*.conf` |
| mTLS, ECH | `/data/tls/mtls`, `/data/tls/ech` | pas d'équivalent |

## Différences de schéma (tables communes)

Colonnes présentes dans NPMplus mais absentes du fork :

| Table | Colonnes propres à NPMplus |
|---|---|
| `proxy_host` | `npmplus_proxy_request_buffering`, `npmplus_proxy_response_buffering`, `npmplus_noindex`, `npmplus_x_frame_options`, `npmplus_auth_request`, `npmplus_auth_request_upstream`, `npmplus_http3_support`, `npmplus_crowdsec_appsec`, `npmplus_upstream_compression`, `npmplus_fancyindex`, `npmplus_location_config`, `npmplus_access_list_ids`, `npmplus_access_list_type`, `npmplus_disable_uri_sanitisation`, `npmplus_spoof_host_header` |
| `redirection_host`, `dead_host` | `npmplus_http3_support` |
| `stream` | `npmplus_proxy_protocol_forwarding`, `npmplus_proxy_tls`, `npmplus_description`, `npmplus_advanced_config` ; `incoming_port` et `forwarding_port` sont des **chaînes** (entiers dans le fork) |
| `user_permission` | pas de colonne `meta` (le fork en a une, pour `proxy_host_ids`) |
| tables en plus | `npmplus_proxy_host_access_list` (plusieurs access lists par hôte) |

Différences de valeurs et de sens :

- **Mots de passe des access lists** : NPMplus stocke un **hash bcrypt** dans `access_list_auth.password`
  et l'écrit tel quel dans le htpasswd. Le fork stocke le mot de passe **en clair** et génère un hash
  `apr1` à chaque reconstruction. Importer tel quel produirait un hash de hash : il faut donc un mode
  « hash déjà calculé », écrit sans transformation.
- **Utilisateurs** : `auth.secret` est un hash bcrypt dans les deux cas : compatible tel quel.
- **Locations** (`proxy_host.locations`, JSON) : NPMplus y ajoute `npmplus_enabled` et des clés
  `npmplus_*` par location ; les schémas d'API du fork n'acceptent pas de clés supplémentaires.
- `forward_scheme` : NPMplus accepte aussi `path` (serveur de fichiers), `grpc` et `grpcs` ;
  `forward_host` peut contenir un chemin ; `forward_port` peut être vide.
- **Boutons ignorés par NPMplus** (lu dans ses templates et son README) : WebSockets *toujours* actifs
  (`allow_websocket_upgrade` n'a aucun effet), HTTP/2 activé globalement (`http2_support` sans effet),
  `block_exploits`, `caching_enabled` et `trust_forwarded_proto` non utilisés par ses templates.
- **URI** : le fork envoie toujours `$request_uri` brut (`conf.d/include/proxy.conf`), ce qui équivaut à
  `npmplus_disable_uri_sanitisation = 1`. Avec la valeur `0`, NPMplus envoie l'URI normalisée.
- **X-Frame-Options** : NPMplus ajoute `SAMEORIGIN` par défaut sur chaque hôte ; le fork n'ajoute rien.
- **Certificats Let's Encrypt** : NPMplus utilise par défaut le profil **`shortlived`** (environ
  6 jours) et des clés ECDSA secp384r1. Le fork renouvelle tout certificat qui expire dans moins de
  30 jours, avec `--force-renewal`, à chaque passage horaire du timer. Garder le profil `shortlived`
  provoquerait un renouvellement par heure et la limite de débit de Let's Encrypt. Les fichiers
  `renewal/*.conf` contiennent des chemins absolus `/data/tls/certbot/...` à réécrire, et
  `[renewalparams] account` désigne un compte ACME de `accounts/` à importer.

## Fonctions de NPMplus sans équivalent dans le fork, et usage réel

| Fonction | Équivalent dans le fork | Utilisée chez vous |
|---|---|---|
| HTTP/3 / QUIC (`npmplus_http3_support`) | non | non (0 sur 19 hôtes) |
| CrowdSec (bouncer, AppSec `npmplus_crowdsec_appsec`) | non | non : `crowdsec.conf` présent mais `ENABLED=false`, AppSec 0/19 |
| ModSecurity / CRS | non | non : seuls les fichiers par défaut, `modsecurity-extra.conf` vide |
| openappsec, Anubis | non | non (services commentés dans `compose.yaml`) |
| Serveur de fichiers (`forward_scheme = path`), PHP intégré (PHP83/84/85) | non | non (schémas `http` ×18, `https` ×1) |
| fancyindex | non | non (0/19) |
| `auth_request` (Authelia/Authentik…) | non | non (`none` ×19) |
| Plusieurs access lists par hôte, `npmplus_access_list_type` | une seule access list par hôte | non : la table de liaison ne référence que des hôtes supprimés ; `public` ×19 |
| mTLS (`npmplus_mtls_certificate_id`) | non | non (0 certificat, 0 hôte) |
| `npmplus_location_config` (config brute par location) | `advanced_config` de location | non (vide ×19) |
| noindex, buffering, compression amont, Host usurpé | non | non (0/19 partout) |
| X-Frame-Options par hôte | non | **oui, implicite** : `SAMEORIGIN` ×19 (valeur par défaut) |
| Désactiver la normalisation d'URI | comportement natif du fork | **oui** : 7 hôtes à `1` (identique dans le fork), 12 à `0` (moins strict dans le fork) |
| `reuse_key` (meta) | non (option d'émission) | 1 hôte ; la valeur est conservée par `renewal/*.conf` |
| ECH, GoAccess, logrotate, GeoIP, LDAP/NTLM/VTS | non | non configurés (`compose.yaml`) |
| Snippets `custom_nginx/*.conf` | `/data/nginx/custom/*.conf` | non (tous vides) |

## Contenu de votre configuration (compteurs, hors éléments supprimés)

| Objet | Nombre | Détail |
|---|---|---|
| Proxy hosts | 19 actifs (13 supprimés en douceur) | SSL forcé ×17, HSTS ×16, HTTP/2 ×12, WebSocket ×12 ; `advanced_config` non vide ×5 (`set_real_ip_from` ×4, `proxy_set_header` ×1) ; 1 hôte avec 2 locations |
| Redirections, dead hosts, streams | 0 | — |
| Access lists | 2 (5 règles clients, 1 utilisateur) | attachées seulement à des hôtes supprimés |
| Certificats | 17 (7 supprimés) | Let's Encrypt ×15 (HTTP-01, aucun défi DNS, donc aucun identifiant DNS), personnalisés ×2 ; 12 utilisés par des hôtes |
| Fichiers Let's Encrypt | 16 lignées `live/`, 16 `renewal/*.conf` | toutes en webroot, ECDSA secp384r1, profil `shortlived` |
| Utilisateurs | 1 (admin), permissions `all`/`manage` | — |
| Réglages | `default-site` | hors périmètre de l'import |

Domaines des proxy hosts actifs : devmates.fr, oukile.pierre-qui-roule.fr, pierre-qui-roule.fr,
glpi.devmates.fr, sms.pierre-qui-roule.fr, coolify.pierre-qui-roule.fr, app.devmates.fr, api.devmates.fr,
api.myval.pierre-qui-roule.fr, vault.myval.fr, jelly.pierre-qui-roule.fr, pierroflix.stream,
seer.pierroflix.stream, movomatic.pierroflix.stream, api-grossesse.pierre-qui-roule.fr, stage.myval.fr,
stage.api.myval.fr, stage.admin.myval.fr, stage.pro.myval.fr.

## Conclusion

Votre configuration n'utilise presque aucune fonction propre à NPMplus. Points à traiter à l'import :

1. Préserver le comportement effectif : WebSockets activés partout et HTTP/2 activé dès qu'il y a un
   certificat (c'est ce que faisait NPMplus).
2. Signaler les dégradations : `X-Frame-Options: SAMEORIGIN` n'est plus ajouté (19 hôtes) ; l'URI
   n'est plus normalisée pour 12 hôtes ; HTTP/3 n'est pas disponible.
3. Certificats : réécrire les chemins des `renewal/*.conf`, importer le compte ACME, quitter le profil
   `shortlived` pour éviter un renouvellement par heure, garder ECDSA.
4. Access lists : importer les hash bcrypt sans les transformer.
5. Les 5 `advanced_config` sont des directives nginx standard : elles peuvent être importées telles
   quelles (validées par `nginx -t`), et le rapport les signale.
