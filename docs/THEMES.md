# Thèmes

Rubrique **Apparence → Thèmes** de l'administration (administrateur uniquement).

**Classic** est livré et actif par défaut : c'est l'apparence habituelle de MD-CMS (clair ou sombre selon l'appareil du lecteur, en-tête, menu, colonnes latérales facultatives, pied de page). Vous pouvez importer d'autres thèmes, les activer, revenir à Classic, et supprimer ceux que vous avez importés.

## Thèmes livrés

| Thème | Esprit | Ce qui change |
| --- | --- | --- |
| **Classic** (actif par défaut) | Console sobre, sombre ou clair selon l'appareil | En-tête collé en haut, trois colonnes, cartes encadrées |
| **Aérien** | Page de livre : papier chaud, empattements, beaucoup d'espace | Colonne de lecture étroite (46 rem), en-tête centré non collant, colonnes latérales **sous** l'article, cartes sans cadre, variante sombre brun profond |

Aérien est aussi un exemple complet de thème : `themes/aerien/` contient un `layout.html` (gabarit propre, avec un conteneur `extras` pour les colonnes latérales), un `style.css` (variables de couleur pour le clair et le sombre, y compris le bouton de thème du site) et une capture. Exportez-le pour partir d'un thème qui fonctionne. Chaque thème livré est contrôlé par les tests : validité, accessibilité WCAG 2.1 AA en clair et en sombre, absence de débordement à 390 px, focus visible au clavier, budget de performance (poids, requêtes, décalage de mise en page : voir `BUDGET` dans `tests/browser.test.mjs`).


Un thème est de la **donnée**, jamais du code exécuté. Il peut changer l'apparence (feuille de style, images, polices) et la structure des pages (gabarit), mais ni lire vos données ni exécuter de script chez vos lecteurs.

## Importer un thème

Archive `.zip` de 8 Mo au plus (le dossier racine éventuel est retiré). Le thème est **vérifié à l'import**, installé **inactif** (l'activer est un second geste, avec confirmation), et revérifié à chaque génération du site. S'il est modifié à la main et devient invalide, le site se publie quand même avec Classic et un avertissement dans le journal.

```
mon-theme.zip
├── theme.json        obligatoire
├── layout.html       gabarit de page (facultatif si style.css présent)
├── style.css         feuille de style, chargée après celle de MD-CMS (facultatif si layout.html présent)
├── screenshot.png    aperçu affiché dans l'administration (facultatif, 1 Mo)
├── assets/           images (png, jpg, webp, gif, avif, ico) et polices (woff, woff2), 2 Mo chacune
└── README.md, LICENSE
```

Tout autre fichier est refusé (pas de `.js`, `.php`, `.svg`…). Limites : 200 fichiers, 10 Mo au total, `layout.html` 100 Ko, `style.css` 300 Ko.

### theme.json

```json
{ "id": "sobre", "name": "Sobre", "version": "1.0.0", "author": "Votre nom", "description": "Une colonne de lecture étroite.", "license": "MIT" }
```

`id` : 3 à 31 caractères (a-z, 0-9, tirets), commence par une lettre ; il ne peut pas reprendre celui d'un thème livré. `version` : `1.2.3`.

### style.css

Chargé après la feuille de MD-CMS et après la couleur d'accentuation des Réglages : il surcharge. Pour les images et polices, utilisez `url(assets/fichier.png)` (adresse relative au thème, publiée sous `/themes/<id>/`). **Refusés** : `@import`, toute ressource externe (`url(https://…)`, `image-set`, chaînes `"https://…"`), `expression()`, `behavior`, `javascript:`. Les échappements CSS (`\75rl(`) sont décodés avant le contrôle.

### layout.html

Le gabarit remplace la structure de la page entre `<body>` et les scripts. L'en-tête `<head>` (titre, description, canonical, flux, feuilles de style) et les scripts du site restent produits par MD-CMS : un thème ne peut ni les retirer ni en ajouter.

**Emplacements** (HTML produit par MD-CMS, jamais par le thème), à écrire `{{{nom}}}` :

| Emplacement | Contenu |
| --- | --- |
| `content` | **Obligatoire.** Le contenu de la page (article, liste, page…) |
| `announce` | Bandeau d'annonce (Réglages), vide si aucune |
| `logo` | Logo ou symbole du site |
| `banner` | Image d'en-tête (Réglages), vide si aucune |
| `nav` | Liens du menu principal |
| `sidebar_left`, `sidebar_right` | Colonnes latérales (Widgets), vides si aucune |
| `footer` | Contenu du pied de page (liens légaux, flux, langues) |

**Variables** (texte échappé), à écrire `{{nom}}` : `site.title`, `site.description`, `site.url`, `site.lang`, `year`, `path`, `page.title`, `layout_class` (classes de mise en page, à placer dans le `class` de l'élément qui entoure colonnes et contenu), `theme.url` (`/themes/<id>/`, pour `<img src="{{theme.url}}assets/logo.png">`).

**Conditions** : `{{#if nom}}…{{else}}…{{/if}}` et `{{#unless nom}}…{{/unless}}`, sur un emplacement ou `site.description`. Un bloc doit s'ouvrir et se fermer dans le même élément. Commentaire : `{{! texte }}`.

**HTML autorisé** : `a article aside b br div em figure figcaption footer form h1-h6 header hr i img input label li main nav ol p picture section small source span strong time ul`, avec les attributs `class id lang dir role title href src alt width height loading for name type placeholder maxlength action method rel srcset sizes media datetime`, `aria-*` et `data-*`. Adresses : relatives, ancres, `https:`, `mailto:`, `tel:` (ou commençant par `{{site.url}}`, `{{theme.url}}`, `{{path}}`). Seul formulaire permis : la recherche (`action="/recherche/" method="get"`). **Refusés** : `script`, `style`, `iframe`, `object`, `embed`, `svg`, `button`, `link`, `meta`, `base`, attributs `on…` et `style`, `javascript:`, `data:` (sauf petites images).

**Pourquoi cette rigueur.** Le gabarit est analysé, contrôlé, puis **réécrit en HTML canonique** à partir de l'arbre analysé : c'est cette version qui est servie. Une écriture tordue qu'un navigateur interpréterait autrement ne peut donc pas passer, et le contenu du thème ne peut produire ni script ni ressource externe chez vos lecteurs.

### Exemple minimal

`layout.html` :

```html
<div class="wrap {{layout_class}}">
<header><a href="/" class="brand">{{{logo}}} {{site.title}}</a><nav aria-label="Principal">{{{nav}}}</nav></header>
<main id="main">{{{content}}}</main>
{{#if sidebar_right}}<aside>{{{sidebar_right}}}</aside>{{/if}}
<footer>{{{footer}}}</footer>
</div>
```

`style.css` :

```css
.layout { max-width: 42rem; margin: 0 auto; }
header { display: flex; gap: 1rem; align-items: center; }
```

Un thème sans `layout.html` (style seul) garde la structure de Classic.

## Classes CSS : préfixez les vôtres

Le CSS de base du site est chargé **avant** celui du thème et donne déjà un sens à beaucoup de noms de classe (`.more` est le lien « Lire la suite », `.card`, `.post`, `.widget`, `.menu`, `.tag`…). Le validateur ne peut pas le détecter : un conteneur que vous appelleriez `.more` hériterait de ses styles (c'est arrivé en écrivant Aérien : filet parasite et police monospace héritée). Donnez à vos propres conteneurs un nom que le site n'utilise pas (`extras`, ou mieux un préfixe de thème : `aerien-extras`), et testez avec **Prévisualiser**. Pour modifier un élément existant, surchargez sa classe dans `style.css` plutôt que d'en réutiliser le nom pour autre chose.

## Prévisualiser avant d'activer

Le bouton **Prévisualiser** d'un thème génère votre site avec ce thème **dans un dossier à part** (`data/theme-preview/<id>/`) et l'affiche sous `/admin/themes/preview/<id>/`, avec un bandeau « rien n'est publié ». Le site public n'est pas touché : pas de bascule, pas de nouvelle version publiée. La génération prend quelques secondes (autant que la publication, sans copier les médias).

Réservé à l'administrateur. La page d'aperçu est servie avec une politique de sécurité sans script en ligne (seuls les scripts du site, livrés avec MD-CMS, s'exécutent) et les chemins sont confinés au dossier d'aperçu. Les aperçus de plus d'une heure sont effacés à la prochaine génération, et celui d'un thème supprimé disparaît avec lui. Les liens vers des fichiers qui ne font pas partie de l'aperçu (vos images, par exemple) pointent vers le site publié.

## Créer son thème à partir d'un thème existant

Dans **Administration → Thèmes**, le bouton **Exporter (.zip)** de chaque thème télécharge son archive (manifeste, gabarit, feuille de style, images). Exportez **Classic**, décompressez, changez l'`id` et le `name` dans `theme.json`, modifiez `layout.html` et `style.css`, recompressez, puis importez : c'est le moyen le plus rapide de partir d'un gabarit qui fonctionne. L'archive exportée repasse par la même validation qu'un import.

## Sous le capot

`lib/theme.mjs` (moteur de gabarits, validation ; fonctions pures), `lib/themes.mjs` (thèmes sur disque : livrés dans `themes/`, importés dans `data/themes/`, actif dans `config/theme.json`), `server/extensions.mjs` (pages et import). Classic est lui-même un thème (`themes/classic/`), rendu par le même moteur : la sortie du site est identique, octet pour octet, à celle d'avant l'existence des thèmes. Le site généré contient `dist/themes/<id>/` (feuille de style et images du thème actif, jamais le gabarit). Le slug `themes` est réservé.
