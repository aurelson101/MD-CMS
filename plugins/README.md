# Plugins tiers

Déposez ici un dossier par plugin (`plugins/<identifiant>/`). Il est détecté à l'affichage suivant de **Extensions** de l'administration, **inactif** : rien ne s'exécute tant que vous ne l'activez pas.

Chaque dossier contient au minimum :

- `plugin.json` : identifiant (le nom du dossier), nom, version, permissions demandées, entrée de menu et réglages facultatifs ;
- `index.mjs` : exporte `handle(event, payload, ctx)`.

Seuls les fichiers `.mjs`, `.json`, `.md` et `.txt` sont acceptés, sans lien symbolique ni fichier caché. Le code est exécuté **isolé** (voir [docs/EXTENSIONS.md](../docs/EXTENSIONS.md)). Un exemple complet se trouve dans [docs/exemples/plugin-bonjour](../docs/exemples/plugin-bonjour).

Les plugins importés par archive (.zip) depuis l'administration sont rangés dans `data/plugins/` et se suppriment depuis l'interface ; ceux de ce dossier se suppriment à la main.
