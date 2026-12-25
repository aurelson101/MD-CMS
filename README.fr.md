# MD-CMS

🇬🇧 [English version](README.md) · 🇫🇷 Version française

**Un CMS de blog en Markdown, pensé sécurité d'abord.** Les lecteurs reçoivent un site 100 % statique servi par nginx ; l'écriture et la gestion passent par une administration Node minimaliste, durcie et auto-hébergée.

- **Statique pour les lecteurs** : HTML pré-généré, pré-compressé, publié de façon atomique. Rien à exploiter côté public hormis quelques API bornées (commentaires, newsletter, réactions).
- **Trois dépendances seulement** : `nodemailer`, `qrcode-generator`, `sharp`. Le reste (SQLite, chiffrement, TOTP, WebAuthn, ZIP, CBOR, coloration, Mermaid) repose sur Node ou sur du code maison relu.
- **Base SQLite par défaut, PostgreSQL ou MySQL/MariaDB en option** : une variable (`DATABASE_URL`) suffit, avec script de migration et sauvegardes adaptées. Voir [docs/BASE-DE-DONNEES.md](docs/BASE-DE-DONNEES.md).
- **Vos contenus restent des fichiers** : articles et pages en Markdown dans `posts/` et `pages/`, réglages en JSON dans `config/`. Versionnables, lisibles, portables.

> Projet en français (interface, documentation, commentaires du code). L'interface publique du blog peut être traduite (voir [docs/LANGUES-SECURITE.md](docs/LANGUES-SECURITE.md)).

> **Import WordPress : bêta, testeurs recherchés.** Le plugin fonctionne sur l'export officiel de démonstration de WordPress et sur les jeux de tests du dépôt, mais pas encore éprouvé sur des sites réels variés (Elementor, WooCommerce, ACF…). Essayez-le sur votre site, même petit : l'import s'ajoute au blog sans toucher à l'existant ni à l'ancien site. Retours bienvenus via [une issue](https://github.com/aurelson101/MD-CMS/issues/new/choose) (modèle « Test feedback / Retour de test : WordPress import (beta) »). Voir [Migrer depuis WordPress](docs/MIGRATION-WORDPRESS.md#tester-la-bêta).

![Migration WordPress : analyse de l'export](docs/img/migration-analyse.webp)

## Fonctionnalités

**Écriture**
- Éditeur Markdown avec aperçu, sauvegarde automatique côté serveur, historique des versions et comparaison.
- Encadrés, code coloré, diagrammes Mermaid rendus en SVG, tableaux, notes de bas de page, listes de tâches, galeries.
- Publication programmée (heure de Paris), séries d'articles, articles épinglés, liens de relecture secrets avec remarques.
- Médiathèque : conversion WebP/AVIF, déclinaisons responsives, détection des doublons, import d'images par URL (protégé contre le SSRF).
- Page **Qualité** : titres, textes alternatifs, liens internes cassés, avec correction en un clic.
- Traduction anglaise assistée (Mistral, facultatif), relue avant publication.
- **Thèmes** : Classic (actif) et Aérien (une colonne de lecture, empattements, clair ou sombre) livrés, aperçu avant activation, export, import d'autres thèmes (style et gabarits de page, vérifiés, sans code exécuté) ([guide](docs/THEMES.md)).
- **Plugins livrés, activables** :
  - **SEO & GEO** (actif par défaut, façon Yoast / Rank Math) : panneau SEO dans l'éditeur avec aperçu Google, requête principale et jusqu'à 4 secondaires, analyse en direct (référencement, lisibilité avec indice de Flesch, moteurs IA), suggestions de liens internes, contenus orphelins, **moniteur 404** avec redirection en un clic vers la page la plus proche, **IndexNow** (Bing, Yandex…) avec état et envoi manuel, titre et description propres aux réseaux sociaux, balises de vérification des moteurs et profils `sameAs`, titre, méta description, canonique, `noindex` et type de balisage par contenu ; édition en lot ; **vraies redirections 301/302/307/308/410** (snippet nginx validé par un assistant root, `.htaccess` en mutualisé), détection des boucles, import et export CSV ; `llms.txt` et politique des robots d'IA ([guide](docs/SEO.md)).
  - **Sauvegardes** (actif par défaut) : jeu nocturne (base, contenu, secrets chiffrés, manifeste SHA-256), copies AES-256-GCM vers SFTP, S3, WebDAV, Drive…, chiffrées par blocs de 4 Mo (sans limite de taille), rétention, alertes d'échec, vérification de restauration de chaque fichier ([guide](docs/CACHE-BACKUP.md)).
  - **Monétisation** (actif par défaut, chaque fonction reste à activer) et **Cache et CDN** (actif par défaut) : le moteur d'affiliation et les en-têtes de cache / purge du CDN sont aussi des plugins, désactivables dans Extensions ([affiliation](docs/AFFILIATE.md), [cache](docs/CACHE-BACKUP.md)).
  - **Plugins tiers** (façon WordPress) : déposez un dossier dans `plugins/` ou importez une archive `.zip` ; il est détecté inactif, puis activé après relecture de ses permissions. Le code s'exécute **dans un bac à sable** (processus Node séparé, lecture de son seul dossier, aucune écriture, aucun sous-processus, aucun secret) et son empreinte SHA-256 est figée : toute modification ultérieure le suspend. Avec les permissions `site-*`, un plugin peut aussi ajouter au site publié des balises d'en-tête, des blocs de texte, de nouvelles pages ou une feuille de style, sous forme de déclarations validées (jamais de script, de HTML brut ni de ressource externe). Les thèmes déposés dans `themes/` ou `data/themes/` sont détectés de la même façon ([guide](docs/EXTENSIONS.md)).
  - **Import WordPress** (**bêta**) (articles, pages, images, commentaires, menu, descriptions SEO, anciennes adresses redirigées), désactivé par défaut, réservé à l'administrateur ([guide](docs/MIGRATION-WORDPRESS.md), [extensions](docs/EXTENSIONS.md)).

**Lecteurs**
- Thème clair/sombre, recherche locale tolérante aux fautes, mode hors ligne (service worker).
- Commentaires modérés en fils, réactions, « cet article vous a aidé ? », newsletter à double confirmation avec choix des sujets.
- RSS (global et par tag), JSON Feed, sitemap, `llms.txt` et versions Markdown pour les assistants IA, JSON-LD (types d'articles, FAQPage), IndexNow.
- Mesure d'audience **sans cookie** ni adresse IP conservée.

**Sécurité**
- Connexion : scrypt, TOTP obligatoire avec anti-rejeu **atomique** (aucune course possible, même avec une base distante), codes de secours, **passkeys** (WebAuthn, vérification utilisateur requise).
- Sessions `__Host-` `SameSite=Strict`, jeton CSRF et contrôle `Sec-Fetch-Site`, CSP à nonce et Trusted Types dans l'administration.
- Rôles (administrateur, éditeur, modérateur), journal d'audit, alerte e-mail à la connexion depuis une nouvelle adresse.
- Adresse d'administration personnalisable et liste blanche d'IP appliquées par nginx.
- **WAF** nginx piloté depuis l'administration (détection puis blocage, bannissement fail2ban).
- Secrets chiffrés au repos (AES-256-GCM), services systemd durcis (sans privilège, sans périphériques, réseau restreint), scripts root à grammaire fermée.
- Contenu non fiable maîtrisé : Markdown sans HTML ni URL dangereuse (40 vecteurs XSS testés), import d'images protégé du SSRF (IPv4 et IPv6), images réencodées sans EXIF/GPS.

**Exploitation**
- Sauvegardes locales, Git chiffrées et hors site (base SQLite, PostgreSQL ou MySQL) ; restauration documentée et vérifiée automatiquement.
- Régénérations du site regroupées : dix images envoyées d'affilée ne déclenchent pas dix générations.
- Cache et CDN (Cloudflare, Bunny, Fastly, CloudFront) avec purge automatique.
- Page **Système** : service, disque, certificat, SPF/DKIM/DMARC, état des sauvegardes.
- Export/import ZIP complet du contenu.

## Aperçu de l'architecture

```mermaid
flowchart LR
  L[Lecteur] -->|HTTPS| N[nginx]
  A[Administrateur] -->|HTTPS /admin| N
  N -->|fichiers| D[(dist/ statique)]
  N -->|/admin, /api| S[Serveur Node 127.0.0.1]
  S --> DB[(SQLite · PostgreSQL · MySQL)]
  S -->|écrit| MD[posts/ pages/ config/]
  S -->|lance| B[build.mjs]
  MD --> B -->|bascule atomique| D
```

Détails : [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md).

## Démarrage rapide

Prérequis : **Node.js 22.13 ou plus** (pour `node:sqlite`). Aucune base à installer : SQLite est le défaut ([PostgreSQL / MySQL en option](docs/BASE-DE-DONNEES.md)).

```sh
git clone https://github.com/aurelson101/MD-CMS.git && cd MD-CMS
npm ci --omit=dev
node scripts/install.mjs      # assistant : .env, compte administrateur, premier site, fichiers nginx/systemd à votre domaine
```

L'assistant prépare un **serveur dédié / VPS** (fichiers nginx et systemd à votre domaine, prêts à installer) ou un essai local. Guide : [docs/INSTALLATION.md](docs/INSTALLATION.md).

Pour seulement **voir le site généré** sans administration :

```sh
npm install
npm run serve                 # génère dist/ et le sert sur http://localhost:8080
```

Pour essayer l'administration sur votre machine : `node scripts/install.mjs --mode local`, puis `node --no-warnings server/server.mjs` (blog et administration sur http://localhost:3100).

L'assistant affiche une seule fois le mot de passe temporaire de l'administrateur ; il est à changer à la première connexion, où la double authentification est configurée.

## Documentation

| Guide | Contenu |
| --- | --- |
| [Installation](docs/INSTALLATION.md) | Assistant d'installation et serveur Linux : nginx, systemd, TLS, fail2ban, scripts root |
| [Base de données](docs/BASE-DE-DONNEES.md) | SQLite, PostgreSQL ou MySQL : choix, migration, sauvegardes, tests |
| [Configuration](docs/CONFIGURATION.md) | Variables `.env`, réglages de l'administration, e-mails |
| [Utilisation](docs/UTILISATION.md) | Écrire et publier, syntaxe Markdown, en-tête des articles, modération, newsletter |
| [Extensions](docs/EXTENSIONS.md) | Plugins livrés (activer, désactiver), plugins tiers (dossier `plugins/` ou .zip, bac à sable, permissions) et permissions `site-*` pour modifier le site |
| [Thèmes](docs/THEMES.md) | Thèmes livrés, aperçu, importer et activer un thème : format, gabarits, sécurité |
| [SEO & GEO](docs/SEO.md) | Plugin SEO : panneau et analyse dans l'éditeur, redirections (vrais codes HTTP), plan du site, robots.txt, `llms.txt`, robots d'IA |
| [Migration WordPress](docs/MIGRATION-WORDPRESS.md) | Plugin Import WordPress : articles, images, commentaires, anciennes adresses |
| [Architecture](docs/ARCHITECTURE.md) | Fonctionnement interne, données, flux de publication |
| [WAF](docs/WAF.md) | Pare-feu applicatif nginx |
| [Cache et sauvegardes](docs/CACHE-BACKUP.md) | CDN, purge, sauvegardes et restauration |
| [Langues et sécurité de l'admin](docs/LANGUES-SECURITE.md) | Traductions, adresse d'administration personnalisée, liste blanche d'IP |
| [Monétisation](docs/AFFILIATE.md) | Plugin Monétisation : moteur d'affiliation (chaque fonction à activer) |

## Tests

```sh
npm test                       # plus de 160 tests, SQLite uniquement ; le test navigateur est sauté si aucun Chrome/Chromium/Brave n'est installé
TEST_PG_URL=postgres://… TEST_MYSQL_URL=mysql://… npm test   # + PostgreSQL et MySQL (bases de test, vidées)
```

L'intégration continue exécute les trois moteurs sur de vraies bases à chaque push. Détail : [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md#10-tests).

## Sécurité

Pour signaler une vulnérabilité, voir [SECURITY.md](SECURITY.md). Merci de ne pas ouvrir d'issue publique.

## Licence

[GNU AGPL v3](LICENSE) © Aurélien Husson. Si vous hébergez une version modifiée de MD-CMS accessible à d'autres personnes, vous devez publier vos modifications sous la même licence.
