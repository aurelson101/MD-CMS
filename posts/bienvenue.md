---
title: Bienvenue sur MD-CMS
date: 2026-12-15
description: Un premier article qui montre ce que le Markdown de MD-CMS sait faire : encadrés, code coloré, diagrammes, tableaux et notes.
tags: md-cms, démarrage
---

Cet article a été créé à l'installation. Modifiez-le ou supprimez-le depuis l'administration (**Articles**), ou directement dans `posts/bienvenue.md`.

<!--more-->

## Mise en forme

Du **gras**, de l'*italique*, du ~~barré~~, du ==surligné==, du `code en ligne`, du {vert:texte coloré} et un lien vers [la documentation](https://github.com/aurelson101/MD-CMS). Les emojis courts fonctionnent aussi :rocket:.

:::tip Astuce
Les encadrés existent en six variantes : `note`, `info`, `tip`, `success`, `warning` et `danger`.
:::

## Code coloré

```js
// La coloration est faite au moment du build : aucun script côté lecteur
export const hello = (name) => `Bonjour ${name} !`;
```

## Diagramme

Les diagrammes Mermaid sont convertis en SVG pendant la génération :

```mermaid
flowchart LR
  A[Markdown] --> B[build.mjs] --> C[HTML statique]
```

## Tableau et liste de tâches

| Fonction | Où |
| --- | --- |
| Articles | `posts/` |
| Pages | `pages/` |
| Réglages | `config/` |

- [x] Installer MD-CMS
- [ ] Écrire mon premier article

Une note de bas de page pour finir[^1].

[^1]: Les notes sont regroupées en fin d'article, avec un lien de retour.
