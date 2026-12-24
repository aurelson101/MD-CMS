# Extensions (plugins)

Rubrique **Extensions** de l'administration (administrateur uniquement).

## Plugins livrés

Un plugin livré est du code du dépôt, relu et testé avec le reste de MD-CMS. La plupart sont **actifs par défaut** (voir le tableau), l'import WordPress est à activer. Un plugin désactivé n'ajoute aucune entrée de menu, ses adresses répondent « 404 » et ses envois de fichiers sont refusés. L'état est mémorisé dans `config/plugins.json`.

| Plugin | Rôle | Par défaut |
| --- | --- | --- |
| **Sauvegardes** | Sauvegarde nocturne (base, contenu, secrets), copies chiffrées vers des destinations distantes, rétention, alertes, vérification de restauration : [guide](CACHE-BACKUP.md) | **Actif** |
| **SEO & GEO** | Référencement type Yoast / Rank Math : panneau SEO et analyse dans l'éditeur, redirections 301/302/410 réelles, balisage, plan du site, `llms.txt`, robots d'IA : [guide](SEO.md) | **Actif** |
| **Monétisation** | Moteur d'affiliation Amazon (encarts, boutique, mentions légales, suivi des clics) : [guide](AFFILIATE.md). Chaque fonction reste à activer dans la rubrique | **Actif** |
| **Cache et CDN** | En-têtes de cache nginx / `.htaccess`, purge Cloudflare, Bunny ou Fastly à chaque publication : [guide](CACHE-BACKUP.md) | **Actif** |
| **Import WordPress** | Importe un export WordPress (articles, pages, images, commentaires, anciennes adresses) : [guide](MIGRATION-WORDPRESS.md) | Inactif |

Activer ou désactiver un plugin est journalisé (`plugin_on`, `plugin_off`). Une fois l'import terminé, vous pouvez le désactiver : la fonction se referme, vos contenus importés restent.

Désactiver **Monétisation** retire du site les encarts, la boutique, la page de mention d'affiliation et le comptage des clics (réglages et historique conservés). Désactiver **Cache et CDN** arrête la purge du CDN et retire les en-têtes de cache du `.htaccess` ; la configuration nginx déjà appliquée reste en place jusqu'à ce que vous la retiriez.

Les modules du cœur (pare-feu WAF, langues) sont séparés du reste du code mais ne se désactivent pas depuis cette page.

## Plugins tiers (comme sur WordPress, avec un bac à sable)

Déposez un dossier dans `plugins/` (ou importez une archive `.zip` depuis **Extensions**, qui la range dans `data/plugins/`) : le plugin est détecté à l'affichage suivant, **inactif**. Rien ne s'exécute avant que vous l'activiez. Pour les thèmes, c'est pareil : un dossier déposé dans `themes/` ou `data/themes/` apparaît dans **Thèmes** ; un thème invalide y est signalé avec la raison.

### Pourquoi un bac à sable

Un plugin, c'est du code. Exécuté dans le processus du blog, il pourrait lire la base de données, les secrets chiffrés (`APP_KEY`), les clés de sauvegarde et les sessions, ou modifier le site publié. WordPress en est la meilleure illustration : l'essentiel de ses compromissions passe par des extensions tierces. MD-CMS n'exécute donc **jamais** un plugin dans son propre processus.

| Garde-fou | Effet |
| --- | --- |
| **Inactif au dépôt** | Détecté, listé avec ses permissions, jamais exécuté avant activation. L'activation demande confirmation et rappelle les droits. |
| **Empreinte figée** | À l'activation, l'empreinte SHA-256 de tous les fichiers est enregistrée. Si un fichier change ensuite (mise à jour, altération), le plugin est **suspendu** : retiré du menu, page fermée, jusqu'à une nouvelle activation après relecture. L'empreinte est recalculée à chaque exécution. |
| **Processus séparé** | Chaque appel lance un processus Node distinct, sous le modèle de permissions de Node (`--permission`) : lecture limitée au dossier du plugin, **aucune écriture**, **aucun sous-processus**, aucun thread, aucun module natif ; environnement vide (ni `APP_KEY`, ni mots de passe), 96 Mo de mémoire, 5 secondes maximum. |
| **Permissions déclarées** | Un plugin ne reçoit que les données de ses permissions : `admin-page` (afficher une page), `read-content` (titre, adresse, date, étiquettes et description de vos contenus **publiés**, jamais le texte ni les brouillons), `events` (prévenu à chaque publication). |
| **Pas de HTML tiers** | La page d'un plugin est du **Markdown** rendu et assaini par MD-CMS (aucun script, aucune balise brute, aucune adresse `javascript:`). Un plugin ne peut pas modifier le site publié. |
| **Archives contrôlées** | Seuls `.mjs`, `.json`, `.md` et `.txt` ; ni lien symbolique, ni fichier caché, ni `..` ; 100 fichiers et 1,5 Mo au plus ; un identifiant déjà pris par un plugin livré est refusé. |
| **Administrateur seulement** | Éditeurs et modérateurs n'ont accès ni à la page d'un plugin, ni à son activation, ni à l'import. Les actions sont protégées par le jeton CSRF et journalisées (`plugin_ext_on`, `plugin_ext_off`, `plugin_ext_import`, `plugin_ext_delete`). |

**Limite à connaître : le réseau.** Node 22 à 24 ne sait pas interdire l'accès réseau à un processus. Un plugin qui a la permission `read-content` ou `events` pourrait donc envoyer ces données (titres et adresses publiés) à un serveur extérieur. Il ne peut en revanche rien lire d'autre sur le serveur. L'administration l'affiche tant que votre version de Node n'a pas l'option de verrouillage. N'activez que du code que vous avez relu, et limitez les permissions au nécessaire.

### Format d'un plugin

```
plugins/mon-plugin/
  plugin.json     identifiant (= nom du dossier), nom, version, permissions, menu, réglages
  index.mjs       export async function handle(event, payload, ctx)
```

```json
{
  "id": "mon-plugin", "name": "Mon plugin", "version": "1.0.0", "author": "Moi", "description": "À quoi il sert.",
  "permissions": ["admin-page", "read-content"],
  "menu": { "group": "outils", "label": "Mon plugin", "icon": "puzzle" },
  "settings": [{ "key": "message", "type": "text", "label": "Message", "default": "Bonjour" }]
}
```

- `id` : 2 à 21 caractères (`a-z`, `0-9`, `-`), commençant par une lettre. `menu.group` : `contenu`, `outils`, `reglages`, `securite` ou `suivi`. `settings[].type` : `text`, `bool` ou `number` ; les valeurs sont saisies dans la page du plugin et reçues dans `ctx.settings`.
- `handle("admin.page", { query, posts? }, ctx)` renvoie `{ title, markdown }`. `handle("content.published", { kind, slug, title, url, date }, ctx)` est appelé après chaque publication (la valeur renvoyée est ignorée).
- Un exemple complet, testé avec le reste du dépôt : [`docs/exemples/plugin-bonjour`](exemples/plugin-bonjour).

Suppression : un plugin importé se supprime depuis l'interface (une fois désactivé) ; un dossier déposé dans `plugins/` se supprime à la main, comme sur WordPress.

## Pour les développeurs : le menu d'administration

Le menu est un registre déclaratif (`server/menu.mjs`). Un plugin livré y déclare son entrée dans `lib/plugins.mjs` (`menu: { group, area, label, icon }`) ; elle n'apparaît que lorsqu'il est actif. Les entrées sont validées : libellé sans HTML (40 caractères), adresse limitée à `/admin/`, icône connue, pas de doublon. Les droits restent ceux du serveur : une rubrique absente de `ROLE_AREAS` est réservée à l'administrateur, et masquer une entrée n'est jamais une protection.
