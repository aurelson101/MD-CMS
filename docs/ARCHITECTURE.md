# Architecture et construction du blog

Ce document décrit comment le blog est construit, comment une page arrive au lecteur, où sont les données et comment tout est protégé et sauvegardé. Aucun secret n'y figure.

## 1. Vue d'ensemble

Le blog est **statique pour les lecteurs** (HTML pré-généré, servi par nginx) et **dynamique uniquement pour l'administration et quelques API** (commentaires, newsletter), assurées par un petit serveur Node.

```mermaid
flowchart LR
  L[Lecteur] -->|HTTPS| N[nginx<br/>TLS, limites de débit, en-têtes de sécurité]
  A[Administrateur] -->|HTTPS /admin| N
  N -->|fichiers| D[(dist/<br/>site statique)]
  N -->|/admin, /api| S[Serveur Node<br/>127.0.0.1:3100]
  S --> DB[(SQLite data/blog.db<br/>ou PostgreSQL / MySQL)]
  S -->|écrit| MD[posts/ pages/ config/ media/]
  S -->|lance| B[build.mjs<br/>générateur]
  MD --> B
  DB -->|commentaires approuvés| B
  B -->|bascule atomique| D
  S -->|SMTP| M[Messagerie<br/>newsletter, alertes]
```

| Brique | Rôle |
| --- | --- |
| **nginx** | Termine le TLS, sert `dist/`, relaie `/admin` et `/api` vers Node, limite le débit, ajoute les en-têtes de sécurité et la CSP. |
| **Générateur** (`build.mjs`) | Lit le Markdown, la configuration et les commentaires approuvés, produit tout le site dans un dossier horodaté, puis bascule le lien `dist` de façon atomique. |
| **Serveur Node** (`server/`) | Administration (connexion, MFA, passkeys, rôles, édition), API publiques, tâches planifiées. Écoute uniquement en local. |
| **Base de données** : SQLite (`data/blog.db`, défaut), PostgreSQL ou MySQL/MariaDB (`DATABASE_URL`) | Comptes, sessions, commentaires, abonnés, journal d'audit, clés d'accès. Accès asynchrone unique par `server/db.mjs` (voir [BASE-DE-DONNEES.md](BASE-DE-DONNEES.md)). |
| **Fichiers** | Contenu éditorial en Markdown, réglages en JSON, médias, historique des versions. |

Dépendances : uniquement `nodemailer`, `qrcode-generator` et `sharp` (plus `pg` ou `mysql2`, facultatifs, si vous choisissez PostgreSQL ou MySQL). Le reste (SQLite, chiffrement, TOTP, WebAuthn, ZIP, CBOR) repose sur Node ou sur du code maison sans dépendance.

## 2. Du Markdown à la page publiée

```mermaid
flowchart TD
  E[Édition dans l'admin<br/>ou import ZIP / Markdown] --> W[Écriture atomique<br/>posts/ ou pages/]
  W --> H[Instantané dans l'historique<br/>data/history]
  W --> R[Reconstruction : node build.mjs]
  R --> P[Analyse : en-tête + Markdown → HTML<br/>sommaire, code coloré, diagrammes, images responsives]
  P --> G[Génération : accueil, articles, tags, archives,<br/>albums, recherche, RSS global et par tag,<br/>sitemap, robots, llms.txt]
  G --> Q[Contrôle qualité<br/>titres, alt, liens internes cassés]
  Q --> Z[Pré-compression gzip]
  Z --> X[releases/horodatage]
  X -->|lien symbolique atomique| D[(dist)]
```

- **En-tête d'un article** : `title`, `date`, `time` (publication programmée, heure de Paris), `description`, `tags`, `series`, `image`, `draft`, `comments`.
- **Publication programmée** : un contrôle toutes les 30 secondes régénère le site quand l'échéance est franchie ; un minuteur le fait aussi à 00h05.
- **Générés par le build** : cartes de partage Open Graph (articles sans image), flux RSS par tag, page hors ligne, index de recherche `search.json`.
- **Retour arrière** : les 3 dernières versions de `releases/` sont conservées.

## 3. Ce que fait le navigateur du lecteur

| Fonction | Fichier | Détail |
| --- | --- | --- |
| Thème clair/sombre | `themetoggle.js` | Choix mémorisé, chargé avant le CSS (pas de flash). |
| Recherche | `search.js` | Locale : filtre `search.json`, tolère les fautes, surligne, propose les tags. Aucune donnée envoyée. |
| Hors ligne | `sw.js` | Service worker : pages déjà lues + page de secours. Jamais `/admin` ni `/api`. |
| Commentaires | `cpreview.js`, `captcha.js` | Aperçu avant envoi ; reCAPTCHA chargé seulement après consentement. |
| Publicité | `ads.js` | AdSense chargé seulement après consentement. |
| Confort | `top.js`, `code.js`, `lightbox.js` | Retour en haut, copie de code, galerie. |
| Lecture | `reader.js` | Progression et temps restant, sommaire flottant, partage, ancres de titres, réactions (`/api/react`). Chargé après l'affichage. |

## 4. Données

```mermaid
erDiagram
  users ||--o{ sessions : ouvre
  users ||--o{ passkeys : possede
  users ||--o{ resets : demande
  users ||--o{ audit : genere
  comments ||--o{ comments : repond_a
  subscribers }o--o{ newsletters : recoit
  newsletters ||--o{ newsletter_clicks : compte
  newsletters ||--o{ newsletter_opens : compte
  reactions ||--o{ reaction_votes : un_vote_par_visiteur
  page_views ||--o{ view_seen : une_lecture_par_jour
  users ||--o{ drafts : copie_de_securite
  review_notes }o--|| posts : concerne
  users {
    int id
    text email
    text role "admin | editor | moderator"
    int totp_enabled
  }
  comments {
    int id
    text slug
    text status "pending | approved | spam"
    int parent_id
  }
  subscribers {
    int id
    text email
    text status "pending | active"
    text interests "sujets choisis"
  }
  passkeys {
    text cred_id
    int alg
    int counter
  }
```

Hors base : `posts/`, `pages/` (Markdown), `config/` (réglages, menu, widgets, albums, modèles d'e-mails), `media/` (images et variantes WebP/AVIF), `data/history/` (versions), `data/avatars/`.

## 5. Sécurité

```mermaid
flowchart TD
  I[Requête] --> N1[nginx : TLS, limites de débit par route, fail2ban]
  N1 --> N2[Fichiers cachés et code refusés,<br/>racine = dist uniquement]
  N2 --> O[Origine et Sec-Fetch-Site vérifiés sur tout POST]
  O --> S1[Session : cookie __Host-sid, HttpOnly, SameSite=Strict,<br/>inactivité 30 min, durée 8 h]
  S1 --> S2[Connexion : mot de passe scrypt + TOTP,<br/>ou passkey avec vérification utilisateur]
  S2 --> C[CSRF sur chaque action]
  C --> R[Contrôle d'accès par rôle<br/>liste blanche par zone]
  R --> J[Journal d'audit]
```

- **Admin** : CSP à nonce, Trusted Types, aucun script ni style en ligne.
- **Secrets** : chiffrés au repos (AES-GCM) avec une clé d'application hors base ; jamais dans le dépôt ni dans les journaux.
- **Commentaires** : champ piège, limites par IP, mots interdits, modération, reCAPTCHA v3 après consentement.
- **E-mails** : liens de désinscription signés, double confirmation, boutons dont l'URL n'est jamais modifiable.
- **Concurrence** : la base est asynchrone (voir [BASE-DE-DONNEES.md](BASE-DE-DONNEES.md)). Tout ce qui ne doit réussir qu'une fois (code TOTP, code de secours, lien de réinitialisation, compteur de passkey, envoi de newsletter) est une écriture conditionnelle dont on vérifie `changes === 1`, jamais « lire puis écrire ».
- **Markdown** : tout HTML saisi est échappé, les URL sont filtrées (`javascript:`, `data:`… deviennent `#`), l'imbrication est plafonnée à 24 niveaux. Les commentaires publics ne passent que par un formatage minimal (échappement, `code`, liens `nofollow ugc`).
- **SSRF** : l'import d'images et le contrôle des liens n'acceptent que HTTPS port 443 et vérifient l'adresse **au moment de la connexion** (donc après redirection ou changement de DNS), y compris les adresses privées emballées en IPv6 (`::ffff:7f00:1`, NAT64, 6to4, Teredo).
- **Images** : type vérifié par les octets (pas par l'extension), 40 mégapixels maximum ; médiathèque, logo et avatar sont réencodés, ce qui supprime EXIF et GPS.
- **Passkeys** : défi à usage unique (5 min, plafonné en mémoire), vérification utilisateur obligatoire, origine, RP ID et type d'opération contrôlés, compteur de signatures mis à jour de façon conditionnelle.
- **Liens d'e-mail** : le lien de désinscription n'agit pas à l'ouverture (les filtres antivirus suivent les liens) mais affiche une confirmation ; seul le POST désinscrit, y compris le « un clic » des clients mail (RFC 8058). La modération par e-mail fonctionne de la même façon.
- **Contrôle d'accès** : liste blanche par zone et par rôle, refus par défaut, tentative journalisée (`access_denied`), testée en lecture et en écriture pour l'éditeur et le modérateur.
- **Processus** : chaque unité systemd tourne sans privilège (`NoNewPrivileges`, `ProtectSystem=strict`, `PrivateDevices`, `ProtectKernelLogs`, familles d'adresses restreintes).

### Rôles

| Zone | Administrateur | Éditeur | Modérateur |
| --- | :---: | :---: | :---: |
| Articles, pages, médias, albums | oui | oui | non |
| Qualité, statistiques | oui | oui | non |
| Commentaires, lecteurs | oui | non | oui |
| Newsletter, e-mails | oui | non | non |
| Réglages, menu, widgets | oui | non | non |
| Système, journal, utilisateurs, export/import | oui | non | non |
| Profil, clés d'accès | oui | oui | oui |

## 6. Exploitation et sauvegardes

```mermaid
flowchart LR
  subgraph Serveur
    SV[service md-cms]
    T1[00h00 sauvegarde Git]
    T2[00h05 régénération]
    T3[03h15 sauvegarde locale 14 jours]
    T4[périodique statistiques]
  end
  T1 -->|SSH, clé de déploiement| GH[(Dépôt Git privé)]
  T3 --> BK[(data/backups)]
  SV -.alertes e-mail.-> ADM[Administrateur]
```

- **Dépôt Git privé** : contenu en clair (articles, pages, configuration, médias, historique) ; base de données et secrets applicatifs **chiffrés** (AES-256-GCM). Un commit seulement si quelque chose change.
- **Tâches du service** : envoi des newsletters programmées et automatiques (chaque minute), IndexNow (toutes les 10 minutes), contrôle hebdomadaire des liens externes.
- **Alertes** : sauvegarde ancienne ou en échec, disque presque plein, certificat proche de l'expiration (un e-mail par jour et par problème).
- **Statistiques** : calculées depuis les journaux nginx, sans cookie ni adresse IP conservée.
- **Restauration** : voir le fichier `LISEZMOI.md` généré à la racine du dépôt de sauvegarde, et `docs/INSTALLATION.md`.

## 8. Monétisation (AurelSon Affiliate Engine)

Voir `docs/AFFILIATE.md`. Le moteur est un module du générateur : `build.mjs` appelle `affiliate/render.mjs`, qui analyse les articles modifiés (empreinte du contenu **et** des réglages), enregistre les recommandations dans SQLite (`aff_*`) et insère les encarts dans le HTML. Les fichiers Markdown ne sont jamais modifiés.

```mermaid
flowchart LR
  MD[posts/*.md] --> E[engine : score 0-100, dictionnaire]
  E --> DB[(SQLite aff_items)]
  API[Creators API<br/>jeton, quota, coupe-circuit] -->|produits réels, 24 h max| DB
  IA[IA facultative<br/>budget, cache] --> DB
  DB --> V{verifyUrl<br/>bon Tracking ID ?}
  V -->|oui| H[HTML statique : encarts, boutique,<br/>matériel recommandé, page légale]
  V -->|non| X[lien non publié]
  H -->|clic anonyme| B[/api/aff/]
```

Garde-fous : un lien sans le bon Tracking ID n'est jamais publié ; les données Amazon expirent (retour aux recherches) ; credentials chiffrés (`data/affiliate-secrets.json`, AES-GCM) ; désactivation globale immédiate dans l'admin.

## 9. WAF (nginx)

Voir `docs/WAF.md`. L'administration génère `data/waf/waf-http.conf` ; une unité systemd root le valide avec une **grammaire fermée**, teste `nginx -t`, recharge nginx ou restaure l'ancienne version. Modes : désactivé, détection, blocage ; listes noire et blanche, règles (scanners, injections, méthodes), bannissement automatique à partir du journal `blog-waf.log`.

```mermaid
flowchart LR
  A[Admin /admin/waf] -->|écrit| F[data/waf/waf-http.conf]
  F -->|systemd.path| R[blog-waf-apply, root<br/>grammaire + nginx -t]
  R -->|reload ou restauration| N[nginx]
  N -->|blog-waf.log| T[timer 1 min : events.json]
  T --> A
  T -->|seuil dépassé| L[liste noire automatique, durée limitée]
```

## 9 bis. Cache, CDN et sauvegardes (`edge/`, `backup/`)
Détails et exploitation : `docs/CACHE-BACKUP.md`. Réglages dans l'administration (**Cache et CDN**, **Sauvegardes**), sans secret dans `config/edge.json` et `config/backup.json` ; secrets chiffrés AES-GCM dans `data/edge-secrets.json` et `data/backup-secrets.json`.
- Pages : servies par nginx (statique, `gzip_static`). `Cache-Control` des pages et images piloté par un snippet généré (`data/edge/edge-server.conf`) appliqué par une unité root (`md-cms-edge.path` → `blog-edge-apply`, grammaire fermée, `nginx -t`, restauration en cas d'échec).
- Cache applicatif (`edge/cache.mjs`) : disque (défaut), Redis (client RESP intégré, sans dépendance) ou mémoire ; utilisé pour les réponses de l'API Amazon.
- CDN (`edge/cdn.mjs`) : IP réelle restaurée uniquement depuis les plages officielles du fournisseur, purge après chaque build (Cloudflare, Bunny, Fastly). Hébergement mutualisé : `.htaccess` généré au build (`edge/htaccess.mjs`).
- Sauvegardes (`backup/`, plugin « Sauvegardes », actif par défaut ; chiffrement et empreintes par blocs dans `backup/crypto.mjs`) : jeu local quotidien (base cohérente, archives, manifeste SHA-256, contrôles d'intégrité) + envoi chiffré (AES-256-GCM) vers FTP/FTPS, S3, WebDAV, pCloud (pilotes natifs, sans binaire : hébergement mutualisé possible) et, avec rclone, SFTP (empreinte épinglée), Google Drive, OneDrive ; rétention par destination (dernières, jours, semaines, mois) ; vérification de restauration ; alerte e-mail en cas d'échec.

## 9 ter. Langues, traduction automatique, sécurité de l'administration
Détails et exploitation : `docs/LANGUES-SECURITE.md`. Langues : `lib/i18n.mjs` (catalogue, configuration, `localize()`), traductions `posts/<slug>.<langue>.md` (`lib/content.mjs`), build multilingue (`build.mjs` : canonical par langue, hreflang réciproques, sitemap alternates), moteur `server/translate.mjs` + `server/autotranslate.mjs`, page `server/langadmin.mjs`. Sécurité : `server/adminpath.mjs` (adresse personnalisée, réécriture, snippet nginx), `server/securityadmin.mjs`, assistant root `deploy/blog-admin-apply.sh`, secours `scripts/reset-admin-path.mjs`.

## 10. Tests

`npm test` (Node intégré ; `playwright-core` et `axe-core` en dépendances de développement pour le test navigateur ; 106 tests) :

| Fichier | Couvre |
| --- | --- |
| `tests/db.test.mjs` | Couche base de données identique sur SQLite, PostgreSQL et MySQL (types, upsert, contraintes, cascade), serveur réel de bout en bout, **rejeu d'un code TOTP ou d'un lien de réinitialisation en parallèle**, sauvegarde, migration, unités systemd |
| `tests/content-auth.test.mjs` | Markdown : 40 vecteurs XSS et entrées pathologiques ; WebAuthn : inscriptions et connexions signées réelles, 14 cas d'attaque |
| `tests/security.test.mjs` | Validateurs root, SSRF IPv4/IPv6, coalescence des générations, nettoyage des images |
| `tests/install.test.mjs` | Assistant d'installation, `.env`, fichiers de déploiement générés, service statique (traversée, liens symboliques) |
| `tests/waf.test.mjs`, `tests/edge-backup.test.mjs`, `tests/affiliate.test.mjs` | WAF, cache et CDN, sauvegardes, affiliation |
| `tests/extensions.test.mjs`, `tests/menu.test.mjs` | Moteur de gabarits et CSS de thème (entrées hostiles), import, aperçu, export, activation et repli sur Classic, plugin Import WordPress inactif par défaut, menu d'administration et droits par rôle |
| `tests/wordpress.test.mjs` | Import WordPress : XML, conversion HTML → Markdown, contenu Gutenberg réel, images, commentaires, redirections, reprise du menu |
| `tests/seo.test.mjs` | Plugin SEO & GEO : champs `seo_*`, analyse (y compris textes hostiles), redirections et grammaire du script root, génération du site, administration et droits |
| `tests/backup-plugin.test.mjs` | Plugin Sauvegardes : chiffrement par blocs (compatibilité BKP1, altérations), sauvegarde réelle, vérification de restauration, désactivation |
| `tests/browser.test.mjs` | **Vrai navigateur** (Chromium piloté par Playwright) : connexion par formulaire avec TOTP, barre latérale repliable et mémorisée, tiroir mobile, Ctrl+K, activation d'un plugin, import / aperçu / activation d'un thème, visite de chaque rubrique du menu, éditeur d'article (création, aperçu en direct, brouillon, publication), **parcours d'un lecteur** (commentaire, champ piège anti-robot, modération, publication, réaction), **migration WordPress de bout en bout par l'interface** (vérifications préalables, envoi, analyse, import, « Et maintenant ? », rapport téléchargeable, désactivation du plugin), mobile sans débordement (administration, et site public avec un article piège : tableau large, code et adresses très longs), navigation au clavier avec focus visible, **budget de performance** (poids compressé du HTML, du CSS et des scripts, nombre de requêtes, décalage de mise en page, aucun script bloquant hors celui du thème sombre/clair, aucune requête tierce, aucune ressource sans `?v=`) rejoué sur chaque thème livré, **accessibilité WCAG 2.1 AA (axe-core) de l'administration et du site public en thèmes sombre et clair**, aucune erreur de console ni violation de CSP. `MDCMS_BROWSER=/chemin` pour choisir le navigateur ; `MDCMS_REQUIRE_BROWSER=1` (CI) pour échouer s'il manque |

Par défaut seul SQLite est testé. Avec `TEST_PG_URL` et `TEST_MYSQL_URL` (bases de test, **vidées**), les trois moteurs le sont ; l'intégration continue (`.github/workflows/ci.yml`) le fait à chaque push sur PostgreSQL 17 et MySQL 8.4 réels, avec `npm audit`.

## 7. Organisation du code

```
build.mjs            générateur du site
lib/                 Markdown, coloration, diagrammes, contenu, configuration, thèmes (gabarits), plugins, export WordPress, SEO et redirections (seo.mjs)
themes/              thèmes livrés (Classic, Aérien)
server/              serveur d'administration et API
affiliate/           moteur d'affiliation Amazon (analyse, encarts, Creators API, IA facultative)
waf/                 WAF nginx piloté depuis l'administration
tests/               tests automatiques (npm test)
  server.mjs         routes et gestionnaires
  db.mjs             accès base unique, asynchrone : SQLite, PostgreSQL, MySQL (traduction du SQL, schéma)
  dbdump.mjs         sauvegarde et vérification de la base (VACUUM INTO, pg_dump, mysqldump)
  coalesce.mjs       regroupe les demandes de génération du site
  static.mjs         service du site par Node (essai local uniquement)
  views.mjs          pages HTML de l'admin (gabarit : barre latérale + barre d'outils)
  menu.mjs           registre déclaratif du menu de l'admin (rubriques, icônes, droits, entrées d'extensions)
  extensions.mjs     rubriques Extensions (plugins livrés) et Thèmes (import, activation) de l'admin
  seoadmin.mjs       plugin SEO & GEO : tableau de bord, contenus en lot, redirections, réglages, moteurs IA, analyse pour l'éditeur
  auth.mjs           mots de passe, TOTP, chiffrement
  webauthn.mjs       passkeys (CBOR, vérification des signatures)
  zip.mjs            export / import ZIP
  wpimport.mjs       migration WordPress (administrateur) : import en tâche de fond, images, commentaires, redirections
  mailtpl.mjs        modèles d'e-mails
admin/               JavaScript et CSS de l'administration
static/              JavaScript, CSS et icônes du site public
scripts/             installation (install.mjs), migration de base, sauvegardes, création d'administrateur, statistiques
deploy/              unités systemd, configuration nginx, fail2ban (copies adaptées à votre domaine : deploy/generated/)
.github/             intégration continue et Dependabot
```
