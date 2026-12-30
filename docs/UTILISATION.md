# Utilisation

## Naviguer dans l'administration

Le menu est une **barre latérale à gauche**, organisée comme dans les CMS courants : Accueil, **Contenu** (articles, pages, médias, albums, qualité), **Échanges** (commentaires, avis, newsletter, e-mails), **Apparence** (thèmes, widgets, menus du site), **Extensions**, **Outils** (migration WordPress, export / import), **Utilisateurs**, **Réglages** (général, langues, monétisation), **Sécurité** (accès, pare-feu, cache, sauvegardes) et **Suivi** (statistiques, système, journal).

- Un clic sur une rubrique déplie ses pages ; celle où vous êtes reste ouverte, avec sa page en couleur.
- Le bouton **‹** en haut de la barre la réduit à ses icônes (votre choix est mémorisé dans ce navigateur) ; un clic sur une icône la redéploie.
- Sur téléphone et tablette, la barre devient un tiroir ouvert par le bouton **Menu**.
- Chaque rôle ne voit que ses rubriques : l'éditeur gère le contenu, le modérateur les commentaires, l'administrateur tout le reste. Masquer une entrée n'est qu'un confort : l'accès est de toute façon refusé côté serveur.
- **Ctrl + K** (ou **/**) ouvre la recherche dans toute l'administration.
- **Extensions** : plugins livrés avec MD-CMS, à activer ou désactiver (l'**Import WordPress** y est désactivé par défaut) ; l'import de plugins tiers est fermé pour des raisons de sécurité ([pourquoi](EXTENSIONS.md)). **Thèmes** : Classic est actif par défaut ; on peut importer, activer et supprimer d'autres thèmes ([guide](THEMES.md)).

## Écrire un article

Depuis l'administration : **Articles → Nouvel article**. Le texte est sauvegardé en continu (navigateur et serveur), chaque enregistrement crée une version consultable et comparable dans l'historique.

Vous pouvez aussi déposer directement un fichier Markdown dans `posts/<adresse>.md`, puis lancer `node build.mjs`. L'adresse (slug) n'accepte que `a-z`, `0-9` et des tirets.

### En-tête

```yaml
---
title: Titre de l'article
date: 2026-12-15
time: 09:30            # facultatif : publication programmée (heure de Paris)
description: Résumé affiché dans les listes et les moteurs de recherche
tags: sécurité, linux
series: Ma série       # facultatif : regroupe des articles dans /series/
image: couverture.webp # facultatif : image à la une (médiathèque)
focus: 50,30           # facultatif : zone de l'image gardée visible (x,y en %)
pinned: true           # facultatif : épinglé en tête de l'accueil
newsletter: auto       # facultatif : envoi aux abonnés à la publication
comments: off          # facultatif : ferme les commentaires
draft: true            # brouillon, non publié
seo_keyword: mot clé   # plugin SEO & GEO (facultatif) : requête principale
seo_title: Titre SEO   # titre de l'onglet et de Google (%title% %site% %sep%)
seo_description: …     # méta description (sinon : description, puis extrait)
seo_canonical: /autre/ # adresse canonique personnalisée
seo_noindex: true      # exclu de Google, du plan du site et de llms.txt
seo_type: TechArticle  # BlogPosting (défaut), TechArticle, NewsArticle, Article
---
```

Les champs `seo_*` sont remplis par le panneau **SEO & GEO** de l'éditeur ; voir [SEO.md](SEO.md).

Les pages (`pages/`) utilisent `title`, `order` (position) et `description`.

### Publication programmée

Une date ou une heure future programme la publication. Le serveur vérifie toutes les 30 secondes et régénère le site à l'échéance ; un minuteur régénère aussi chaque jour à 00h05.

### Syntaxe Markdown

Le HTML saisi est toujours échappé : seule la syntaxe ci-dessous produit de la mise en forme.

| Syntaxe | Résultat |
| --- | --- |
| `**gras**`, `*italique*`, `~~barré~~`, `==surligné==` | Mise en forme |
| `{vert:texte}` | Texte coloré (`rouge`, `vert`, `bleu`, `orange`, `violet`, `cyan`, `gris`) |
| `:rocket:`, `:warning:`, `:lock:`… | Emojis courts |
| `[texte](https://…)`, `![alt](/media/image.webp)` | Liens et images (les médias téléversés sont servis sous `/media/`) |
| `- [ ] tâche`, `- [x] faite` | Liste de tâches |
| `texte[^1]` + `[^1]: note` | Note de bas de page |
| `<!--more-->` | Fin de l'extrait affiché sur l'accueil |

Blocs :

````markdown
:::warning Titre facultatif
Encadré : note, info, tip, success, warning ou danger.
:::

:::gallery
![Légende de la photo 1](/media/photo-1.webp)
![Légende de la photo 2](/media/photo-2.webp)
:::

```python
print("code coloré au moment du build")
```

```mermaid
flowchart LR
  A --> B
```
````

Les diagrammes Mermaid sont rendus en SVG pendant la génération : aucun script n'est chargé chez le lecteur.

## Relecture avant publication

Dans l'éditeur, **Lien de relecture** génère une adresse secrète `/relecture/<jeton>/`, non indexée, qui expire au bout de 7 jours par défaut. Les relecteurs peuvent y laisser des remarques ; elles apparaissent dans l'éditeur.

## Médias

La médiathèque convertit les images en WebP (et AVIF), produit les déclinaisons 480/720/960 px, fusionne les doublons et signale les images inutilisées. Renseignez toujours le **texte alternatif** ; la page **Qualité** signale les oublis.

## Commentaires

Les commentaires sont modérés avant publication. Les fils sont limités à 4 niveaux. L'administrateur reçoit un e-mail avec des liens signés pour approuver, marquer comme spam ou supprimer. Les protections :

- champ piège pour les robots et limites de débit ;
- refus des doublons ;
- mots bannis ;
- reCAPTCHA v3 facultatif.

## Newsletter

Inscription à double confirmation, avec choix des sujets (tags) ; un abonné sans choix reçoit tout. Les envois peuvent être manuels, programmés ou automatiques à la publication (`newsletter: auto`, envoyé une seule fois). Les clics et ouvertures sont comptés de façon agrégée, sans identifiant.

## Traduction assistée

La traduction générée par un modèle ne change que le texte. La date de l'article est reprise, et le résultat est refusé si un lien, une image ou du code a été ajouté, retiré ou modifié. Elle est enregistrée en brouillon pour relecture. « Régénérer » remplace toute la version traduite, corrections comprises. La version d'avant une régénération ou une suppression est gardée : « Restaurer la version précédente » la reprend, et un second clic annule. Une seule version est gardée, et il n'y a pas d'acceptation passage par passage.

## Export et import

**Export / import** produit un ZIP du contenu : articles, pages, médias, albums, menu, widgets et réglages. Il ne contient ni base de données, ni commentaires, ni abonnés, ni secrets. L'import accepte aussi un simple ZIP de fichiers Markdown, importés comme brouillons. Un exemple d'archive décompressée est dans [exemples/export](exemples/export).

| Contenu | Exporté | Réimporté |
|---|---|---|
| Articles, pages, dates et heures (heure de Paris), champs SEO | oui | oui |
| Traductions (`slug.langue.md`) : titre, description, date, brouillon | oui | oui |
| Images de la médiathèque (png, jpg, webp, gif, avif) | oui | oui |
| Autres fichiers déposés à la main dans `media/` (la médiathèque n'accepte que des images) | non, signalés | non |
| Liens dans le texte | tels quels, non vérifiés | tels quels |
| Redirections, langues | oui | avec la case « réglages » |
| Couleurs et modèles d'e-mails | oui | avec la case « réglages » ; une variable inconnue fait écarter le modèle |
| Champs d'en-tête inconnus de MD-CMS | oui | non, signalés |
| Commentaires, abonnés, comptes, secrets, historique, thèmes et plugins ajoutés | non | non |

Le fichier `manifest.json` de l'archive liste les images référencées mais absentes (`missingMedia`), les fichiers écartés (`skippedFiles`) et les champs non pris en charge (`unsupportedFields`). La détection des images porte sur les références `/media/…` des articles et pages, sur les albums et sur l'image d'en-tête du site. L'export est refusé au-delà de 350 Mo de médias, l'import au-delà de 64 Mo.

## Commandes utiles

```sh
node build.mjs                                     # régénère le site
npm test                                           # tests
node scripts/create-admin.mjs <email> <nom> <fichier> [--reset]   # crée ou réinitialise un compte
node scripts/reset-admin-path.mjs                  # rétablit /admin et retire la restriction d'IP (accès perdu)
sudo /usr/local/sbin/blog-waf-apply off            # coupure d'urgence du WAF
```
