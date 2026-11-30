# Simulation report: the real NPMplus configuration

Simulation of export no. 2 (2026-11-29, `scripts/export-npmplus.sh`) in a disposable instance of the
fork, `skip` strategy, on an empty database. The report was produced by
`/app/scripts/npmplus-import --report` and checked (no key, hash or credential pattern). Only the
user's e-mail address and one internal IP address were masked here.

## Summary

- **Everything active is imported**: 19 of 19 proxy hosts, 17 of 17 certificates (15 Let's Encrypt,
  2 Cloudflare Origin), 2 access lists, 1 user. **No host is imported disabled.**
- **Not imported**: only what was deleted in NPMplus (13 proxy hosts, 7 certificates).
- **Behaviour changes**, object by object below:
  - `X-Frame-Options: SAMEORIGIN` is no longer added automatically (19 hosts);
  - the URI is no longer normalised for 12 hosts (the fork passes it as received, like NPMplus with
    `disable_uri_sanitisation`);
  - 5 `advanced_config` values imported as is (`set_real_ip_from`, `proxy_set_header`), to review;
  - 1 host without a port in NPMplus (`stage.admin.myval.fr`): port 80, the one nginx used;
  - Let's Encrypt certificates: `shortlived` profile dropped, so the next renewal (within the hour
    after the migration) gives 90-day certificates;
  - the 2 Cloudflare certificates: NPMplus stored `["CloudFlare,"]` as their domains; the real domains
    are read from the certificate.

## Checks after the real import (disposable instance)

- import applied in 187 ms, backup created; `nginx -t` passed;
- 19 proxy hosts enabled and online; running the import again creates nothing ("already imported");
- `certbot certificates`: all 15 Let's Encrypt lineages recognised and valid; renewal files without a
  profile, hook or NPMplus path; ACME account present;
- `curl --resolve`: the 11 Let's Encrypt hosts present a valid public certificate for their name
  (`ssl_verify_result = 0`) and their backend answers; the 7 Cloudflare hosts present the right
  Cloudflare Origin certificate (not trusted outside Cloudflare, as expected). Some backends were not
  reachable from the test machine (timeout after the TLS handshake), which does not depend on the
  import.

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
| 1 | (admin e-mail) | create |  | id_conflict: #1 is already used here by another object, a new id is given; administrator |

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
| 9 | (internal address) | skip | deleted in NPMplus |  |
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
