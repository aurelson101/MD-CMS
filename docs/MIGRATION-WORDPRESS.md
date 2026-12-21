# Migrer un blog WordPress vers MD-CMS

**Plugin livré avec MD-CMS, désactivé par défaut.** Activez-le dans **Extensions → Import WordPress** ; la rubrique **Outils → Migration WordPress** apparaît alors. Une fois l'import terminé, vous pouvez le désactiver (vos contenus importés restent ; voir [Extensions](EXTENSIONS.md)). Il convertit un export WordPress en articles et pages Markdown, copie les images, reprend les commentaires et redirige les anciennes adresses. Elle est **réservée à l'administrateur** et ne crée aucune page ni route publique : un visiteur ne voit rien, et le site n'est régénéré qu'à la fin de l'import.

> **Bêta : testeurs recherchés.** Ce plugin est validé sur l'export officiel « Theme Unit Test » de WordPress et par des tests automatisés (dont un parcours complet en navigateur), mais pas encore sur une variété de vrais sites. Voir [Tester la bêta](#tester-la-bêta).

## En bref

1. Dans MD-CMS : **Extensions → Import WordPress → Activer**.
2. Dans WordPress : **Outils → Exporter → Tout le contenu → Télécharger le fichier d'exportation** (un fichier `.xml`).
3. Dans MD-CMS : **Outils → Migration WordPress**. L'encadré **Avant de commencer** vérifie l'état de votre blog (voir plus bas). Choisir le fichier → **Analyser**. Rien n'est écrit à cette étape ; un résumé s'affiche (nombre d'articles, brouillons, commentaires, adresses déjà prises).
4. Cocher les options → **Lancer l'import**. Une barre d'avancement s'affiche ; vous pouvez fermer la page, l'import continue sur le serveur.
5. L'encadré **Et maintenant ?** liste ce qui vient d'être créé (avec un lien d'édition par élément), propose le rapport à télécharger et de désactiver le plugin.

L'ancien site doit rester en ligne pendant l'import : les images sont téléchargées depuis lui.

## Ce qui est repris

| WordPress | MD-CMS |
| --- | --- |
| Titre, contenu | Titre, corps converti en Markdown |
| Date et heure de publication | `date` et `time` (un article programmé reste programmé) |
| Adresse (`post_name`) | Adresse (slug) ; accents retirés, doublons et mots réservés renommés (`…-2`) |
| Étiquettes et catégories | Tags (la catégorie « Uncategorized / Non classé » est ignorée) |
| Taxonomies d'extensions (séries, sujets…) | Tags. Les taxonomies internes (menus, formats, langues et traductions Polylang/WPML, attributs de boutique) sont ignorées |
| Description saisie dans une extension de référencement (Yoast SEO, Rank Math, All in One SEO, SEOPress, Genesis) | Description (la meilleure source ; les variables `%%title%%` sont retirées) |
| Extrait | Description, à défaut de la précédente ; sinon début du premier paragraphe |
| Image mise en avant | Image de couverture (copiée dans la médiathèque) |
| Images du contenu | Copiées dans la médiathèque (WebP, métadonnées GPS/EXIF supprimées), liens vers les originaux supprimés, **miniatures `-300x200` remplacées par l'original** |
| Galeries, légendes (`[gallery]`, `[caption]`, blocs Gutenberg) | Bloc `:::gallery`, image suivie de sa légende en italique |
| Liens vers d'autres articles du site | Réécrits vers les nouvelles adresses (`/mon-article/`) |
| Commentaires approuvés (avec leurs réponses) | Commentaires approuvés ; **l'adresse e-mail n'est pas conservée** ; spam, en attente, pings et rétroliens ignorés |
| Anciennes adresses (`/2021/05/mon-article/`) | Pages de redirection générées avec le site (voir plus bas) |
| Brouillons, contenus privés | Importés **en brouillon**, invisibles des visiteurs (option) |
| Articles protégés par mot de passe | **Jamais importés publiquement** : ignorés, ou importés en brouillon avec l'option « contenus privés » |
| Articles épinglés (« mis en avant ») | Épinglés (`pinned`) |
| Commentaires fermés (`comment_status`) | `comments: off` |

## Le menu du site

Si l'export contient un menu (Apparence → Menus), l'écran d'import propose de le **reprendre**. Choisissez le menu voulu : il remplace le menu actuel du site, et l'ancien est conservé dans `config/menu.avant-wordpress.json` (copiez-le en retour pour annuler).

- Deux niveaux au plus (les sous-sous-menus sont aplatis dans le sous-menu), 30 entrées au plus.
- Un lien vers une page ou un article n'est repris que si ce contenu est **publié** dans MD-CMS (importé ou déjà présent). Les brouillons, contenus protégés ou non importés sont écartés, et le nombre d'entrées écartées est indiqué dans le rapport.
- Les liens vers l'ancien site deviennent des adresses relatives ; les liens externes sont gardés ; les liens vides ou `#` et toute adresse que le menu de MD-CMS refuserait (`javascript:`…) sont écartés. Une catégorie ou une étiquette renvoie vers la page Tags.
- Par défaut, le menu actuel n'est pas touché.

## Avant de commencer (vérifications automatiques)

En haut de la page de migration, l'encadré **Avant de commencer** affiche l'état réel de votre blog :

- la **dernière sauvegarde réussie** (⚠ s'il n'y en a pas, ou si elle a plus d'une semaine), avec les liens vers **Sauvegardes** et vers l'export complet (**Transfert**) : faites-en une avant d'importer ;
- la disponibilité de la **conversion d'images** (WebP) ;
- l'**espace disque** libre (⚠ sous 500 Mo) ;
- le nombre d'**articles et de pages déjà présents** (l'import s'y ajoute ; les adresses en double suivent la règle choisie à l'étape 3) ;
- le rappel que l'ancien site doit rester en ligne.

## Après l'import : « Et maintenant ? »

Une fois l'import terminé, l'encadré **Et maintenant ?** propose : les 15 premiers éléments créés avec un lien d'édition chacun (les brouillons sont marqués), les liens vers **Articles**, **Pages**, **Menu du site** et le site public, le **rapport** à télécharger (`rapport-import-wordpress.json` : éléments créés et ignorés, avertissements, erreurs, options choisies, à conserver), et un bouton **Migration terminée : désactiver le plugin**. Le plugin se réactive à tout moment ; les contenus importés ne sont pas touchés.

## Fichiers liés et sous-pages

- **Fichiers (PDF, archives, audio, vidéo…)** liés depuis vos articles et hébergés sur l'ancien site : MD-CMS ne copie que les images. Ces liens sont **conservés tels quels** (ils fonctionnent tant que l'ancien site est en ligne) et un avertissement en donne le nombre et un exemple, la liste complète figure dans le rapport (`files`). Téléchargez-les avant de fermer l'ancien site.
- **Sous-pages** : MD-CMS n'a pas de hiérarchie de pages. Un seul avertissement récapitulatif indique combien de pages étaient des sous-pages ; la structure se reprend dans le menu (**Reprendre un menu WordPress**).

## Conversion HTML → Markdown

Gérés : blocs Gutenberg (image, galerie, citation, colonnes, boutons, fichier, liste, tableau, code, détails, embed…) comme contenu classique, **images en chargement différé** (`data-src`, `data-lazy-src`, `srcset`), images du CDN WordPress, fins de ligne Windows ; titres, paragraphes, gras, italique, barré, surligné, liens, images, listes (imbriquées), citations, code (langage détecté : `language-xxx`, `brush: xxx`), tableaux, séparateurs, vidéos YouTube/Vimeo (placées sur leur ligne, donc rendues en lien), marqueur « Lire la suite » (`<!--more-->`), contenu classique sans balises `<p>` (les lignes vides séparent les paragraphes).

Limites, dues au Markdown de MD-CMS (voir `docs/UTILISATION.md`) :

- pas de saut de ligne forcé : un `<br>` devient un nouveau paragraphe ;
- une liste ne contient que du texte en ligne ; un tableau aussi ;
- les numéros de départ d'une liste (`start="3"`) ne sont pas conservés ;
- un `*` isolé dans le texte devient `∗` (U+2217), sans quoi il serait pris pour de l'italique ;
- les pages sont à plat : la hiérarchie n'est pas conservée (un avertissement récapitulatif l'indique ; le menu repris la garde).

**Supprimés, par sécurité ou parce qu'inutiles** : `script`, `style`, formulaires, `svg`, boutons, liens `javascript:` ou `data:`, pixels espions, émojis-images (remplacés par leur texte alternatif).

**Shortcodes** : `[caption]`, `[gallery]`, `[embed]`, `[youtube]`, `[vimeo]`, `[video]`, `[audio]` sont convertis. Les shortcodes d'extensions (formulaires de contact, constructeurs de pages…) ne peuvent pas l'être : ils sont retirés et listés dans les avertissements du compte rendu, pour que vous sachiez quels articles revoir. Un texte entre crochets sans paramètre (`[sic]`, `[1]`) est conservé.

## Options

| Option | Effet |
| --- | --- |
| Articles, pages | Ce qui est importé |
| Brouillons, contenus privés | Importés comme brouillons |
| Copier les images | Télécharge celles de l'ancien site et de son CDN WordPress ; celles d'autres sites restent des liens distants (comptées dans le compte rendu). 3 000 images au plus, 45 minutes au plus |
| Commentaires | Commentaires approuvés, sans e-mail |
| Rediriger les anciennes adresses | Écrit `config/redirects.json` |
| Tout importer en brouillon | Pour relire avant de publier |
| Adresse déjà utilisée | **Ne pas toucher** (défaut), importer sous une adresse voisine, ou **remplacer** (l'ancienne version reste dans l'historique de l'article) |

L'import peut être relancé : les commentaires déjà importés ne sont pas dupliqués, et le choix « ne pas toucher » ignore ce qui existe déjà.

## Anciennes adresses et référencement

Si votre ancien site utilisait `/%year%/%monthnum%/%postname%/`, ces adresses sont indexées par les moteurs de recherche. À la génération du site, MD-CMS crée pour chacune une petite page de redirection (`<meta http-equiv="refresh">` immédiate, `rel="canonical"` vers la nouvelle adresse), **sans toucher à la configuration nginx**. Ne sont pas créées :

- les adresses dont l'article n'est pas publié (brouillon) ;
- celles déjà occupées par une vraie page ou dont le premier segment est réservé (`admin`, `api`, `feed`…) ;
- les adresses à paramètres (`/?p=123`) : un site statique ne les voit pas. Les liens internes de vos articles, eux, sont réécrits.

La liste se trouve dans `config/redirects.json` (5 000 entrées au plus) ; vous pouvez la modifier à la main, puis régénérer le site. Pour une redirection **301** stricte, reportez-la dans nginx.

Si votre domaine change, ajoutez aussi sur l'ancien site une redirection 301 globale vers le nouveau.

## Sécurité et confidentialité

- **Administrateur uniquement** : la rubrique est refusée aux éditeurs et modérateurs, et ses actions exigent une session valide, la double authentification et le jeton CSRF. Chaque étape est journalisée (`wp_analyse`, `wp_import_start`, `wp_import`).
- **L'envoi passe par `/admin/transfer/import`** (en-tête `x-source: wordpress`) : cette route accepte déjà les corps jusqu'à 64 Mo côté nginx, **aucune règle nginx n'est à ajouter**. Le fichier peut être compressé (`.xml.gz`) pour passer sous la limite.
- Le fichier d'export est conservé dans `data/migration/` (droits 600) le temps de l'import, puis **supprimé** ; le bouton « Effacer le fichier envoyé » le retire avant.
- Lecture XML sans entités personnalisées (pas d'expansion exponentielle), profondeur et nombre de balises bornés ; contenu HTML plafonné à 2 Mo par article.
- Téléchargement d'images protégé contre le SSRF (HTTPS, adresses privées refusées au moment de la connexion, taille et durée bornées), comme l'import d'images de l'éditeur.
- Le Markdown produit ne contient aucun HTML : il traverse le même rendu que vos articles (aucune balise ni URL dangereuse ne ressort).
- Les titres et textes venant de WordPress sont affichés dans l'administration avec `textContent` (jamais interprétés comme du HTML).

## Dépannage

| Message | Cause |
| --- | --- |
| « Ce fichier n'est pas un export WordPress » | Prenez **Tout le contenu** dans Outils → Exporter ; un export de plugin ne convient pas |
| « Requête trop volumineuse » | Plus de 64 Mo : compressez en `.xml.gz` |
| Images « en échec » | L'ancien site refuse les téléchargements automatiques (protection anti-hotlink, pare-feu) ou l'image n'existe plus ; elle reste un lien vers l'ancien site |
| « Interrompu par un redémarrage » | Renvoyez le fichier et relancez : les éléments déjà importés sont ignorés |
| Article presque vide | Contenu fabriqué par un constructeur de pages (Elementor, Divi…) : l'export ne contient que des shortcodes ; reprenez-le à la main |

Technique : `lib/wordpress.mjs` (lecture XML, conversion, sans dépendance ni entrée/sortie, testée seule), `server/wpimport.mjs` (rubrique, import en tâche de fond), tests dans `tests/wordpress.test.mjs`.

## Tester la bêta

Vous pouvez essayer l'import sans risque : il **s'ajoute** à votre blog (rien n'est écrasé sans votre accord) et l'ancien site WordPress n'est jamais modifié.

1. Installez MD-CMS en local (`node scripts/install.mjs --mode local`, voir [Installation](INSTALLATION.md#essai-en-local)) : un essai sur votre ordinateur suffit.
2. Activez le plugin, exportez votre site WordPress, importez, relisez le résultat.
3. Racontez ce qui s'est passé : [ouvrir une issue](https://github.com/aurelson101/MD-CMS/issues/new/choose), modèle « Test feedback / Retour de test : WordPress import (beta) ».

**Retours les plus utiles** : mise en forme cassée (blocs, tableaux, galeries, shortcodes), image non récupérée, lien mal réécrit, message d'avertissement incompréhensible, ainsi que le type de site (thème, extensions majeures, taille de l'export).

**Confidentialité** : ne publiez ni adresse e-mail, ni mot de passe, ni contenu privé. Le rapport JSON (`rapport-import-wordpress.json`) mentionne les titres de vos contenus : relisez-le avant de le joindre.

**Pas encore couvert** : exports découpés en plusieurs fichiers, import par l'API REST, hiérarchie des pages (elles restent à plat), copie des fichiers liés qui ne sont pas des images (ils sont signalés dans le rapport).
