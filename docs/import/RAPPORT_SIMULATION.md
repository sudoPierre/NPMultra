# Rapport de simulation : votre configuration NPMplus

Simulation de l'export n°2 (2026-11-29, `scripts/export-npmplus.sh`) dans une instance jetable du fork,
stratégie `skip`, sur une base vide. Le rapport a été produit par `/app/scripts/npmplus-import --report`
et contrôlé (aucun motif de clé, de hash ni d'identifiant). Seuls l'e-mail de l'utilisateur et une adresse
IP interne ont été masqués ici.

## En bref

- **Tout ce qui est actif s'importe** : 19 proxy hosts sur 19, 17 certificats sur 17 (15 Let's Encrypt,
  2 Cloudflare Origin), 2 access lists, 1 utilisateur. **Aucun hôte n'est importé désactivé.**
- **Non importé** : uniquement ce qui était supprimé dans NPMplus (13 proxy hosts, 7 certificats).
- **Changements de comportement**, objet par objet ci-dessous :
  - `X-Frame-Options: SAMEORIGIN` n'est plus ajouté automatiquement (19 hôtes) ;
  - l'URI n'est plus normalisée pour 12 hôtes (le fork la transmet telle quelle, comme NPMplus avec
    `disable_uri_sanitisation`) ;
  - 5 `advanced_config` importées telles quelles (`set_real_ip_from`, `proxy_set_header`), à relire ;
  - 1 hôte sans port dans NPMplus (`stage.admin.myval.fr`) : port 80, celui qu'utilisait nginx ;
  - certificats Let's Encrypt : profil `shortlived` retiré, donc le prochain renouvellement (dans l'heure
    après la migration) donnera des certificats de 90 jours ;
  - les 2 certificats Cloudflare : NPMplus stockait `["CloudFlare,"]` comme domaines ; les vrais domaines
    sont lus dans le certificat.

## Vérifications après l'import réel (instance jetable)

- import appliqué en 187 ms, sauvegarde créée ; `nginx -t` réussi ;
- 19 proxy hosts actifs et en ligne ; relancer l'import ne crée rien (« already imported ») ;
- `certbot certificates` : les 15 lignées Let's Encrypt sont reconnues et valides ; fichiers de
  renouvellement sans profil, sans hook, sans chemin NPMplus ; compte ACME présent ;
- `curl --resolve` : les 11 hôtes Let's Encrypt présentent un certificat public valide pour leur nom
  (`ssl_verify_result = 0`) et leur backend répond ; les 7 hôtes Cloudflare présentent le bon
  certificat Cloudflare Origin (non reconnu hors de Cloudflare, comme attendu). Certains backends
  n'étaient pas joignables depuis la machine de test (délai dépassé après la poignée TLS), ce qui ne
  dépend pas de l'import.

---

Strategy: `skip`

| Type | Total | Create | Rename | Replace | Skip | Disabled | Degraded |
|---|---|---|---|---|---|---|---|
| Users | 1 | 1 | 0 | 0 | 0 | 0 | 0 |
| Access lists | 2 | 2 | 0 | 0 | 0 | 0 | 0 |
| Certificates | 24 | 17 | 0 | 0 | 7 | 0 | 17 |
| Proxy hosts | 32 | 19 | 0 | 0 | 13 | 0 | 19 |
| Redirection hosts | 0 | 0 | 0 | 0 | 0 | 0 | 0 |
| 404 hosts | 0 | 0 | 0 | 0 | 0 | 0 | 0 |
| Streams | 0 | 0 | 0 | 0 | 0 | 0 | 0 |

## Users

| # | Name | Action | Reason | Changes |
|---|---|---|---|---|
| 1 | (e-mail de l'admin) | create |  | id_conflict: #1 is already used here by another object, a new id is given; administrator |

## Access lists

| # | Name | Action | Reason | Changes |
|---|---|---|---|---|
| 1 | Local | create |  | 0 user(s), 2 client rule(s); password hashes kept as is |
| 2 | MyVal stage | create |  | 1 user(s), 3 client rule(s); password hashes kept as is |

## Certificates

| # | Name | Action | Reason | Changes |
|---|---|---|---|---|
| 1 | pierre-qui-roule.fr | skip | deleted in NPMplus |  |
| 2 | the-best-website.pierre-qui-roule.fr, devmate.pierre-qui-roule.fr | skip | deleted in NPMplus |  |
| 3 | glpi.devmates.fr | skip | deleted in NPMplus |  |
| 4 | wiki.devmates.fr | skip | deleted in NPMplus |  |
| 5 | cloudflare | skip | deleted in NPMplus |  |
| 6 | *.devmates.fr, devmates.fr | create |  | domain_names: invalid in NPMplus, taken from the certificate itself; custom certificate |
| 7 | localhost:8000 | skip | deleted in NPMplus |  |
| 8 | cloudflare | skip | deleted in NPMplus |  |
| 9 | *.pierre-qui-roule.fr, pierre-qui-roule.fr | create |  | domain_names: invalid in NPMplus, taken from the certificate itself; custom certificate |
| 10 | vault.myval.fr | create |  | required_profile (shortlived): dropped: the next renewal (soon, as it expires within 30 days) gets a standard 90-day certificate; Let's Encrypt, automatic renewal kept |
| 13 | api.sms.pierre-qui-roule.fr | create |  | required_profile (shortlived): dropped: the next renewal (soon, as it expires within 30 days) gets a standard 90-day certificate; Let's Encrypt, automatic renewal kept |
| 14 | pierroflix.stream | create |  | required_profile (shortlived): dropped: the next renewal (soon, as it expires within 30 days) gets a standard 90-day certificate; Let's Encrypt, automatic renewal kept |
| 17 | seer.pierroflix.stream | create |  | required_profile (shortlived): dropped: the next renewal (soon, as it expires within 30 days) gets a standard 90-day certificate; Let's Encrypt, automatic renewal kept |
| 18 | movomatic.pierroflix.stream | create |  | required_profile (shortlived): dropped: the next renewal (soon, as it expires within 30 days) gets a standard 90-day certificate; Let's Encrypt, automatic renewal kept |
| 19 | sms.pierre-qui-roule.fr | create |  | required_profile (shortlived): dropped: the next renewal (soon, as it expires within 30 days) gets a standard 90-day certificate; Let's Encrypt, automatic renewal kept |
| 20 | api-grossesse.pierre-qui-roule.fr | create |  | required_profile (shortlived): dropped: the next renewal (soon, as it expires within 30 days) gets a standard 90-day certificate; Let's Encrypt, automatic renewal kept |
| 30 | stage.admin.myval.fr | create |  | required_profile (shortlived): dropped: the next renewal (soon, as it expires within 30 days) gets a standard 90-day certificate; Let's Encrypt, automatic renewal kept |
| 31 | stage.pro.myval.fr | create |  | required_profile (shortlived): dropped: the next renewal (soon, as it expires within 30 days) gets a standard 90-day certificate; Let's Encrypt, automatic renewal kept |
| 32 | stage.myval.fr | create |  | required_profile (shortlived): dropped: the next renewal (soon, as it expires within 30 days) gets a standard 90-day certificate; Let's Encrypt, automatic renewal kept |
| 33 | stage.api.myval.fr | create |  | required_profile (shortlived): dropped: the next renewal (soon, as it expires within 30 days) gets a standard 90-day certificate; Let's Encrypt, automatic renewal kept |
| 34 | dev.pro.myval.fr | create |  | required_profile (shortlived): dropped: the next renewal (soon, as it expires within 30 days) gets a standard 90-day certificate; Let's Encrypt, automatic renewal kept |
| 35 | dev.myval.fr | create |  | required_profile (shortlived): dropped: the next renewal (soon, as it expires within 30 days) gets a standard 90-day certificate; Let's Encrypt, automatic renewal kept |
| 36 | dev.api.myval.fr | create |  | required_profile (shortlived): dropped: the next renewal (soon, as it expires within 30 days) gets a standard 90-day certificate; Let's Encrypt, automatic renewal kept |
| 37 | dev.admin.myval.fr | create |  | required_profile (shortlived): dropped: the next renewal (soon, as it expires within 30 days) gets a standard 90-day certificate; Let's Encrypt, automatic renewal kept |

## Proxy hosts

| # | Name | Action | Reason | Changes |
|---|---|---|---|---|
| 1 | devmates.fr | create |  | npmplus_x_frame_options (SAMEORIGIN): the X-Frame-Options header is no longer added |
| 2 | oukile.pierre-qui-roule.fr | create |  | npmplus_x_frame_options (SAMEORIGIN): the X-Frame-Options header is no longer added |
| 3 | pierre-qui-roule.fr | create |  | npmplus_x_frame_options (SAMEORIGIN): the X-Frame-Options header is no longer added |
| 4 | glpi.devmates.fr | skip | deleted in NPMplus |  |
| 5 | glpi.devmates.fr | skip | deleted in NPMplus |  |
| 6 | wiki.devmates.fr | skip | deleted in NPMplus |  |
| 7 | wiki.devmates.fr | skip | deleted in NPMplus |  |
| 8 | glpi.devmates.fr | create |  | npmplus_x_frame_options (SAMEORIGIN): the X-Frame-Options header is no longer added |
| 9 | (adresse interne) | skip | deleted in NPMplus |  |
| 10 | sms.pierre-qui-roule.fr | create |  | npmplus_x_frame_options (SAMEORIGIN): the X-Frame-Options header is no longer added; npmplus_disable_uri_sanitisation (0): the request URI is passed as received, not normalised |
| 11 | coolify.pierre-qui-roule.fr | create |  | npmplus_x_frame_options (SAMEORIGIN): the X-Frame-Options header is no longer added |
| 12 | app.devmates.fr | create |  | npmplus_x_frame_options (SAMEORIGIN): the X-Frame-Options header is no longer added |
| 13 | api.devmates.fr | create |  | npmplus_x_frame_options (SAMEORIGIN): the X-Frame-Options header is no longer added |
| 14 | api.myval.pierre-qui-roule.fr | create |  | npmplus_x_frame_options (SAMEORIGIN): the X-Frame-Options header is no longer added; npmplus_disable_uri_sanitisation (0): the request URI is passed as received, not normalised |
| 15 | studio.myval.pierre-qui-roule.fr | skip | deleted in NPMplus |  |
| 16 | vault.myval.fr | create |  | npmplus_x_frame_options (SAMEORIGIN): the X-Frame-Options header is no longer added; npmplus_disable_uri_sanitisation (0): the request URI is passed as received, not normalised; advanced_config (null): imported as is (checked by nginx -t); review it |
| 17 | plex.pierre-qui-roule.fr | skip | deleted in NPMplus |  |
| 18 | jelly.pierre-qui-roule.fr | create |  | npmplus_x_frame_options (SAMEORIGIN): the X-Frame-Options header is no longer added; npmplus_disable_uri_sanitisation (0): the request URI is passed as received, not normalised |
| 19 | api.sms.pierre-qui-roule.fr | skip | deleted in NPMplus |  |
| 20 | pierroflix.stream | create |  | npmplus_x_frame_options (SAMEORIGIN): the X-Frame-Options header is no longer added; npmplus_disable_uri_sanitisation (0): the request URI is passed as received, not normalised |
| 21 | seer.pierroflix.fr | skip | deleted in NPMplus |  |
| 22 | seer.pierroflix.stream | create |  | npmplus_x_frame_options (SAMEORIGIN): the X-Frame-Options header is no longer added; npmplus_disable_uri_sanitisation (0): the request URI is passed as received, not normalised |
| 23 | movomatic.pierroflix.stream | create |  | npmplus_x_frame_options (SAMEORIGIN): the X-Frame-Options header is no longer added; npmplus_disable_uri_sanitisation (0): the request URI is passed as received, not normalised |
| 24 | api-grossesse.pierre-qui-roule.fr | create |  | npmplus_x_frame_options (SAMEORIGIN): the X-Frame-Options header is no longer added; npmplus_disable_uri_sanitisation (0): the request URI is passed as received, not normalised |
| 25 | dev.myval.fr | skip | deleted in NPMplus |  |
| 26 | dev.api.myval.fr | skip | deleted in NPMplus |  |
| 27 | dev.admin.myval.fr | skip | deleted in NPMplus |  |
| 28 | dev.pro.myval.fr | skip | deleted in NPMplus |  |
| 29 | stage.myval.fr | create |  | npmplus_x_frame_options (SAMEORIGIN): the X-Frame-Options header is no longer added; npmplus_disable_uri_sanitisation (0): the request URI is passed as received, not normalised; advanced_config (null): imported as is (checked by nginx -t); review it |
| 30 | stage.api.myval.fr | create |  | npmplus_x_frame_options (SAMEORIGIN): the X-Frame-Options header is no longer added; npmplus_disable_uri_sanitisation (0): the request URI is passed as received, not normalised; advanced_config (null): imported as is (checked by nginx -t); review it |
| 31 | stage.admin.myval.fr | create |  | forward_port (null): empty in NPMplus, where nginx then used port 80: set to 80; npmplus_x_frame_options (SAMEORIGIN): the X-Frame-Options header is no longer added; npmplus_disable_uri_sanitisation (0): the request URI is passed as received, not normalised; advanced_config (null): imported as is (checked by nginx -t); review it |
| 32 | stage.pro.myval.fr | create |  | npmplus_x_frame_options (SAMEORIGIN): the X-Frame-Options header is no longer added; npmplus_disable_uri_sanitisation (0): the request URI is passed as received, not normalised; advanced_config (null): imported as is (checked by nginx -t); review it |
