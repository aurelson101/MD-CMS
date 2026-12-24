# AurelSon Affiliate Engine

Moteur d'affiliation Amazon Partenaires France intégré au blog. Désactivé tant que vous ne l'avez pas activé dans **Admin → Réglages → Monétisation**. C'est aussi un **plugin** (actif par défaut) : le désactiver dans **Extensions** retire du site les encarts, la boutique, la mention d'affiliation et le comptage des clics, en gardant vos réglages et votre historique.

## Principe
- `build.mjs` appelle `affiliate/render.mjs` : analyse locale des articles (hash du contenu, réanalyse seulement si modifié), puis encarts insérés **dans le HTML généré**. Les fichiers Markdown ne sont jamais modifiés.
- Phase 1 (sans API) : liens `https://www.amazon.fr/s?k=<requête>&tag=votretag-21` construits avec `URL`/`URLSearchParams`, pictogrammes SVG locaux, aucun ASIN/prix/avis inventé, aucun scraping.
- Phase 2 (Creators API) : `affiliate/creators.mjs` (jeton OAuth2 client_credentials, version 3.2 pour la France, `searchItems`/`getItems`, quota, backoff exponentiel, coupe-circuit, 1 requête/s). Dès que les credentials sont valides, les recherches sont remplacées par de vrais produits ; perte d'éligibilité, erreur ou quota → retour immédiat aux recherches.
- Données Amazon : durée de vie limitée à 24 h (`dataTtlHours`), puis effacées (prix/image/titre) par le nettoyage ; prix affichés seulement si l'option est cochée.
- IA facultative (`affiliate/ai.mjs`) : Mistral (clé `MISTRAL_API_KEY` existante), OpenAI, Anthropic, Ollama. Budgets jour/mois, timeout, retry, cache par hash, anti-injection, repli local.

## Fichiers
| Fichier | Rôle |
|---|---|
| `affiliate/dictionary.mjs` | Dictionnaire sujets → besoins (extensible : `config/affiliate-dictionary.json`) |
| `affiliate/engine.mjs` | Scoring 0-100, détection de langue, liens, réconciliation en base |
| `affiliate/render.mjs` | Encarts HTML, emplacements, plan de build |
| `affiliate/creators.mjs` | Connecteur Creators API |
| `affiliate/service.mjs` | Cycle horaire : IA, synchronisation, nettoyage, clics |
| `affiliate/admin.mjs` | Rubrique « Monétisation » (12 sous-rubriques) |
| `static/aff.css`, `static/aff.js` | Style des encarts ; comptage anonyme des clics (facultatif) |
| `config/affiliate.json` | Réglages non secrets (créé à la première sauvegarde) |
| `data/affiliate-secrets.json` | Credentials chiffrés AES-GCM (clé `APP_KEY`), jamais dans Git/HTML/journaux |

## Variables d'environnement (valeurs par défaut, remplaçables dans l'admin)
```dotenv
AMAZON_AFFILIATE_ENABLED=false
AMAZON_AFFILIATE_MODE=auto
AMAZON_PARTNER_TAG=votretag-21
AMAZON_MARKETPLACE=www.amazon.fr
AMAZON_COUNTRY=FR
AMAZON_LANGUAGE=fr-FR
AMAZON_CURRENCY=EUR
AFFILIATE_ENGINE_ENABLED=false
AFFILIATE_AUTO_MATCH=true
AFFILIATE_AUTO_REFRESH=true
AFFILIATE_MAX_PRODUCTS_PER_ARTICLE=3
AFFILIATE_MIN_RELEVANCE_SCORE=70
AFFILIATE_AI_ENABLED=false
AFFILIATE_AI_PROVIDER=local
```
Les credentials (`AMAZON_CREDENTIAL_*`) se saisissent de préférence dans l'admin (chiffrés).

## Déploiement
1. Copier `affiliate/`, `static/aff.css`, `static/aff.js`, `build.mjs`, `server/server.mjs`, `server/views.mjs`, `admin/admin.css` sur le serveur.
2. nginx : ajouter la ligne `location = /api/aff …` de `deploy/md-cms.nginx`, puis `nginx -t && systemctl reload nginx`.
3. `systemctl restart md-cms`.
4. Admin → Monétisation → « Tout activer » (validation de la première activation).
5. Une fois : vérifier un lien avec l'outil Link Checker d'Amazon Partenaires, puis cocher la case correspondante dans « Partenaires ».

## Conformité
Chaque encart porte la mention « En tant que Partenaire Amazon, je réalise un bénéfice sur les achats remplissant les conditions requises », `rel="sponsored nofollow noopener"`, aucun popup. Les revenus « confirmés » proviennent uniquement de l'import du rapport Amazon ; les estimations sont séparées.
