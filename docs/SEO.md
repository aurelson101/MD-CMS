# SEO & GEO (plugin)

Rubrique **Contenu → Référencement** de l'administration. Plugin livré avec MD-CMS, **actif par défaut** : il reprend ce que le cœur faisait déjà (balisage, plan du site, `llms.txt`, redirections) et y ajoute ce qu'on attend d'un Yoast ou d'un Rank Math. Désactivable dans [Extensions](EXTENSIONS.md) : le site garde alors le titre, la description, le `canonical` et l'Open Graph, mais plus de balisage JSON-LD, de fichiers pour les IA ni de redirections.

## Dans l'éditeur

Un panneau **SEO & GEO** apparaît dans la colonne de droite, pour les articles et les pages :

| Champ | Effet |
| --- | --- |
| **Requête principale** | Le mot ou l'expression visé. Active l'analyse complète. |
| **Requêtes secondaires** | Jusqu'à 4, séparées par des virgules (ex. `PQC, ML-KEM`). Chacune est vérifiée : présente dans le texte, dans un sous-titre ou dans le titre. |
| **Titre SEO** | Titre de l'onglet et de Google. Vide : modèle du site (`%title% — %site%`). Variables : `%title%`, `%site%`, `%sep%`. |
| **Méta description** | Texte sous le titre dans Google. Vide : résumé, sinon extrait automatique. |
| Titre et description pour les réseaux sociaux | Remplacent le titre et la description dans `og:title` / `og:description` (Facebook, LinkedIn, X…), sans changer ce que voit Google. Vides : titre SEO et méta description. |
| Canonique, image de partage, type de balisage, `noindex`, `nofollow` | Dans « Options avancées ». |

L'**aperçu Google** se met à jour à la frappe. L'analyse, calculée par le serveur (un seul moteur) une seconde après la dernière frappe, donne trois notes sur 100 :

- **Référencement** : requête dans le titre, la méta description, l'adresse, le premier paragraphe, un sous-titre et un texte alternatif ; densité (0,5 à 2,5 %) ; longueur du titre et de la description ; contenu assez long ; liens internes et sortants ; images et textes alternatifs ; **cannibalisation** (même requête qu'un autre contenu) ; titres et descriptions en double ; requêtes secondaires ; longueur de la requête (1 à 4 mots) ; chiffre ou mot fort dans le titre (conseil, jamais une pénalité) ; adresse de plus de 75 caractères. Sous l'analyse, des **liens internes suggérés** : les contenus de même sujet que ce texte ne cite pas encore.
- **Lisibilité** : longueur moyenne des phrases, part de phrases de plus de 25 mots, mots de liaison, débuts de phrase répétés, longueur des paragraphes, sous-titre au moins tous les 300 mots, **indice de facilité de lecture** (Kandel & Moles en français, Flesch en anglais, seuils assouplis pour les textes techniques). Listes de mots de liaison en français et en anglais.
- **Moteurs IA (GEO)** : réponse directe dans le premier paragraphe, sous-titres en questions, listes ou tableaux, sources citées, fraîcheur, description écrite à la main.

Les champs sont enregistrés dans le front matter (`seo_title`, `seo_description`, `seo_keyword`, `seo_canonical`, `seo_noindex`, `seo_nofollow`, `seo_image`, `seo_type`, `seo_keywords`, `seo_og_title`, `seo_og_description`). Des fichiers Markdown écrits à la main avec ces clés fonctionnent. Plugin désactivé, les champs restent dans les fichiers : un enregistrement depuis l'éditeur ne les efface pas.

## Les onglets

- **Tableau de bord** : notes moyennes, **contenus orphelins** (aucun autre article ne renvoie vers eux), contenus sans méta description ou sans requête, titres en double, boucles de redirection, présence de `sitemap.xml`, `robots.txt`, `llms.txt`, et les 10 contenus à améliorer en premier.
- **Contenus** : titre SEO, méta description et requête de tous les contenus dans un seul tableau, avec les valeurs automatiques en grisé. Seuls les champs modifiés sont réécrits ; statut, date et tags ne bougent pas, et la version précédente reste dans l'historique.
- **Redirections** : voir ci-dessous.
- **Erreurs 404** : les adresses introuvables demandées par vos lecteurs et par les moteurs, sur 7, 30 ou 90 jours, avec le nombre de visites. Pour chacune, le moniteur cherche le contenu le plus proche (casse, accents, faute de frappe, ancienne adresse datée comme `/2021/05/mon-article/`) et propose **Rediriger vers…** (301) en un clic ; **Supprimée (410)** déclare un contenu retiré pour de bon ; **Ignorer** retire l'adresse de la liste. Les adresses déjà redirigées passent dans « Déjà redirigées », et les **sondes de robots** (`wp-login.php`, `.env`, `*.php`…) sont rangées à part : inutile de les rediriger. Le tableau de bord affiche le nombre de 404 à traiter.

  Source des données : `data/stats.json`, produit par `scripts/stats.mjs` (minuterie `md-cms-stats.timer`) à partir du journal nginx. Aucune adresse IP n'est conservée. Le moniteur n'est donc disponible que sur un serveur dédié ; sur un hébergement mutualisé ou en essai local, l'onglet l'indique.
- **Réglages** : modèle de titre et séparateur, titre et description de l'accueil, `noindex` des pages de tags, d'archives et de séries (elles quittent aussi le plan du site), compte X, **profils du site** (balisage `sameAs`), **codes de vérification** Google Search Console, Bing, Yandex et Pinterest (le code seul ou la balise entière : la balise est ajoutée à toutes les pages), image de partage par défaut, type de balisage, balisage `FAQPage` (articles avec au moins 2 sous-titres en question).
- **Moteurs IA (GEO)** : publication de `llms.txt`, `llms-full.txt` et des versions Markdown (`/mon-article/index.md`) ; présentation ajoutée en tête de `llms.txt` ; politique par robot d'IA (suivre le pare-feu, autoriser, bloquer) ; règles `robots.txt` supplémentaires.

Un contenu en `noindex` est retiré du plan du site, de `llms.txt`, de `llms-full.txt` et des versions Markdown.

## IndexNow (Bing, Yandex, Seznam, Naver)

À chaque publication, le site peut prévenir ces moteurs des pages nouvelles, modifiées ou supprimées, au lieu d'attendre leur prochain passage. **Google n'utilise pas IndexNow** : pour lui, le plan du site et la Search Console restent la voie.

- **Réglages → Indexation instantanée (IndexNow)** : case à cocher (actif par défaut, comme avant le plugin), clé, état du dernier envoi et nombre d'adresses suivies.
- **Ce qui est envoyé** : l'adresse du site et la liste des pages **publiques du plan du site** qui ont changé, à `api.indexnow.org`. Jamais un brouillon, un lien de relecture ni un contenu en `noindex`. Les adresses d'un autre domaine sont écartées.
- **Quand** : une vingtaine de secondes après chaque génération du site, puis toutes les 10 minutes pour rattraper une publication programmée. Les envois se font par lots de 1 000 adresses ; si un lot est refusé, seules les adresses non signalées sont retentées.
- **Première activation** : les pages existantes sont mémorisées sans rien envoyer ; seules les modifications suivantes partent. **Tout renvoyer** force l'envoi de tout le plan du site (utile après une refonte).
- **Clé** : 32 caractères dans `data/indexnow-key`, publiée sous `/<clé>.txt` à la racine du site (les moteurs la lisent pour vérifier que le site vous appartient). **Vérifier le fichier clé** contrôle qu'elle répond correctement ; **Nouvelle clé** en crée une autre.
- **Coupures** : plugin désactivé, case décochée ou `INDEXNOW=0` dans `.env` : plus aucun envoi et plus de fichier clé publié. IndexNow demande un site en `https://`.

## Redirections

Codes pris en charge : **301** et **308** (définitives), **302** et **307** (temporaires), **410** (supprimé). Portée : une adresse, ou « tout ce qui commence ainsi ».

Une règle est refusée si :

- l'origine est une page qui existe (la rediriger la rendrait inaccessible) ou une adresse réservée (`/admin/`, `/api/`, `/media/`, `/relecture/`, `/.well-known/`…) ;
- la destination n'est ni un chemin, ni une adresse `https://` simple (pas d'espace, de `$`, de `;`) ;
- elle crée une **boucle** (A → B → A). Les **chaînes** (A → B → C) sont acceptées et signalées.

Les règles venues de **Réglages → Redirections** et de l'**import WordPress** s'appliquent aussi ; le bouton « Reprendre dans le plugin » les rend modifiables. L'import et l'export CSV (`ancienne,nouvelle,code,portée,note`) sont dans l'onglet. Le champ « Tester une adresse » affiche la suite des étapes.

### Comment la redirection est réellement servie

À chaque génération du site, trois sorties sont produites à partir des mêmes règles :

1. **Pages de redirection** (`<meta http-equiv="refresh">` + `canonical`) : fonctionnent sur n'importe quel hébergement statique, mais ce n'est pas un code HTTP.
2. **Serveur dédié (nginx)** : le blog écrit `data/seo/redirects-server.conf`. Une unité systemd root (`md-cms-redirects.path`) lance `blog-redirects-apply`, qui **valide** le fichier (grammaire fermée : seules `location = /chemin { return 301 /cible; }` et ses variantes sont acceptées, jamais d'adresse réservée ni de cible `//hôte`), copie dans `/etc/nginx/snippets/blog-redirects-server.conf`, lance `nginx -t`, recharge, et **restaure l'ancienne version** en cas d'échec. L'état s'affiche dans l'onglet.
3. **Hébergement mutualisé (Apache, LiteSpeed)** : des lignes `RedirectMatch` sont ajoutées au `.htaccess` généré. Un fichier `_redirects` est aussi produit pour Netlify ou Cloudflare Pages.

Une règle dont la destination n'existe pas (brouillon non publié) est ignorée jusqu'à publication. Seules les adresses composées de `A-Z a-z 0-9 . _ ~ - /` passent par nginx ; les autres (accents encodés) restent aux pages de redirection.

### Installation sur un serveur existant

À installer à la main (adaptez les chemins de `deploy/blog-redirects-apply.sh` si besoin) :

```sh
sudo install -m 755 deploy/blog-redirects-apply.sh /usr/local/sbin/blog-redirects-apply
sudo install -m 644 deploy/md-cms-redirects.{path,service} /etc/systemd/system/
sudo install -m 644 deploy/md-cms.nginx /etc/nginx/sites-available/<domaine>   # contient l'inclusion du snippet
sudo /usr/local/sbin/blog-redirects-apply        # crée le snippet vide, indispensable avant nginx -t
sudo systemctl daemon-reload && sudo systemctl enable --now md-cms-redirects.path
```

## Personnaliser la note

Les notes sont calculées dans `lib/seo.mjs`, fonction `overallScore()` : par défaut, chaque vérification pèse autant (bon = 1, moyen = 0,5, mauvais = 0). `WEIGHTS` permet d'en faire peser certaines davantage.
