# Mettre NPMultra à jour avec Nginx Proxy Manager

NPMultra est un fork de [Nginx Proxy Manager](https://github.com/NginxProxyManager/nginx-proxy-manager)
(NPM). Il suit l'amont : chaque version publiée de NPM peut être fusionnée dans `develop`.

## Pourquoi ça reste possible

- **Le code NPMultra est surtout dans des fichiers à lui**. Sur 85 fichiers modifiés par rapport à
  l'amont, 56 n'existent pas chez NPM : jetons d'API, serveur MCP, import NPMplus, leurs tests et leur
  documentation. L'amont ne peut pas entrer en conflit avec ces fichiers.
- **Les fichiers de l'amont ne sont touchés qu'à quelques endroits**, par petites insertions :
  déclaration de routes, contrôle des jetons dans `lib/access.js`, quelques lignes dans `nginx.js`
  et `access-list.js`.
- **Le nom « NPMultra » n'est pas dans le code.** Interface, image Docker, `package.json` et README
  de l'amont gardent leurs noms ; la page d'accueil GitHub du fork est `.github/README.md`, un fichier
  que l'amont n'a pas. Un renommage dans le code ferait entrer chaque mise à jour en conflit.
- **Les migrations sont datées après celles de l'amont** et sont seulement ajoutées (jamais modifiées),
  donc celles de l'amont s'appliquent dans l'ordre.

## Ce qu'on a mesuré (2026-11-30)

`develop` contient déjà tout l'amont (v2.17.1 et `develop` de l'amont) : rien à rattraper aujourd'hui.

Pour estimer les prochaines mises à jour, on a simulé avec `git merge-tree` la fusion d'écarts réels de
l'historique de NPM avec les changements NPMultra :

| Écart simulé | Commits amont | Fichiers en conflit |
|---|---|---|
| v2.17.0 → v2.17.1 (une version mineure) | 27 | 2 |
| v2.16.0 → v2.17.1 (deux mois) | 149 | 7 |
| v2.15.0 → v2.17.1 (six mois) | 299 | 9 |
| v2.13.6 → v2.17.1 (dix mois) | 659 | 12 |

Les conflits tombent toujours dans les mêmes fichiers :

| Fichier | Nature du conflit | Résolution |
|---|---|---|
| `backend/package.json`, `backend/yarn.lock` | dépendances mises à jour par l'amont | prendre la version amont, remettre `@modelcontextprotocol/sdk`, `tar`, `zod` et le script `test`, puis `yarn install` pour régénérer le lock |
| `frontend/src/locale/src/*.json` | clés ajoutées au même endroit de l'ordre alphabétique | garder les deux côtés |
| `backend/routes/main.js` | routes ajoutées au même endroit | garder les deux côtés |
| `backend/lib/config.js` | `NPM_KEYS_FILE` (tests) | garder la ligne NPMultra |
| `backend/lib/access.js` | branche des jetons d'API dans `load()` et `can()` | garder les deux ; vérifier que tout nouveau droit de l'amont passe aussi par `hasApiScope` |
| `backend/internal/nginx.js`, `backend/internal/access-list.js`, `backend/lib/nginx-values.js` | access lists préchargées et hash htpasswd conservés (import NPMplus) | garder les deux ; les tests de l'import vérifient le résultat |

## Procédure

```bash
scripts/update-from-upstream          # dernière version vX.Y.Z publiée
scripts/update-from-upstream v2.18.0  # ou une version précise
```

Le script :

1. récupère l'amont, met `develop` à jour depuis `origin` ;
2. crée la branche `upstream-sync/<version>` et y fusionne la version ;
3. lance lint, tests et vérification du schéma côté backend, puis lint, tests et build côté frontend.

Il ne pousse rien et ne touche pas à `develop`. En cas de conflit, il liste les fichiers concernés.
Une fois qu'ils sont résolus (voir le tableau ci-dessus) et commités, `scripts/update-from-upstream
--check` relance les vérifications.

Ensuite :

1. construire l'image et la tester (MCP activé et désactivé, un import de test) :
   ```bash
   cd frontend && yarn locale-compile && yarn build && cd ..
   docker build -f docker/Dockerfile -t npmultra:test .
   ```
2. pousser la branche et ouvrir une PR vers `develop` sur le fork ;
3. créer un tag de retour arrière avant de fusionner, par exemple `pre-sync-v2.18.0`.

Retour arrière après une fusion :

```bash
git push --force-with-lease origin pre-sync-<version>:develop
```

## Règles pour que ça reste simple

- Ajouter du code NPMultra dans de **nouveaux fichiers** plutôt que dans ceux de l'amont.
- Ne pas reformater ni réorganiser les fichiers de l'amont.
- Ne jamais modifier une migration existante ; dater les nouvelles après la dernière de l'amont.
- Ne pas mettre le nom NPMultra dans le code, l'interface ou l'image.
- Mettre à jour les dépendances via l'amont (Dependabot), pas dans le fork.
