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
| **Permissions déclarées** | Un plugin ne reçoit que les données de ses permissions : `admin-page` (afficher une page), `read-content` (titre, adresse, date, étiquettes et description de vos contenus **publiés**, jamais le texte ni les brouillons), `events` (prévenu à chaque publication), et quatre droits pour **modifier le site** (`site-head`, `site-blocks`, `site-pages`, `site-style`, voir plus bas). |
| **Pas de HTML tiers** | La page d'un plugin, comme tout texte qu'il publie sur le site, est du **Markdown** rendu et assaini par MD-CMS (aucun script, aucune balise brute, aucune adresse `javascript:`). Même avec les droits de modifier le site, un plugin ne peut ni injecter de script, ni charger de ressource externe, ni remplacer une page existante : voir « Modifier le site ».
| **Archives contrôlées** | Seuls `.mjs`, `.json`, `.md` et `.txt` ; ni lien symbolique, ni fichier caché, ni `..` ; 100 fichiers et 1,5 Mo au plus ; un identifiant déjà pris par un plugin livré est refusé. |
| **Administrateur seulement** | Éditeurs et modérateurs n'ont accès ni à la page d'un plugin, ni à son activation, ni à l'import. Les actions sont protégées par le jeton CSRF et journalisées (`plugin_ext_on`, `plugin_ext_off`, `plugin_ext_import`, `plugin_ext_delete`). |

**Signaux et priorités.** Le modèle de permissions de Node n'interdit pas d'envoyer un signal à un autre processus du même utilisateur : un plugin aurait pu arrêter le serveur MD-CMS. L'hôte retire donc `process.kill`, `process._kill` et `os.setPriority` avant de charger le plugin, de façon non modifiable (`process.binding` est déjà refusé). Les liens symboliques dans un dossier de plugin sont refusés au listage, à l'activation et à chaque exécution (un lien ajouté après coup suspend le plugin). Les réponses sont limitées à 300 Ko, le texte d'une page à 100 000 caractères.

**Commentaires.** Aucun événement ni donnée de commentaire (texte, nom, e-mail) n'est transmis à un plugin, même avec `read-content` ou `events`, et les commentaires ne s'enregistrent que sur de vrais articles publiés : une page de plugin n'en reçoit pas. Sur un article, le bloc de fin d'article d'un plugin se place dans l'article, **avant** la section des commentaires ; un commentaire ne peut ni imiter un bloc de plugin ni injecter de balise (le texte est échappé, y compris dans le flux `comments.xml`) ; approuver, retirer ou supprimer un commentaire régénère le site sans perdre aucune contribution de plugin.

**Limite à connaître : le réseau.** Node 22 à 24 ne sait pas interdire l'accès réseau à un processus. Un plugin qui a la permission `read-content` ou `events` pourrait donc envoyer ces données (titres et adresses publiés) à un serveur extérieur. Il ne peut en revanche rien lire d'autre sur le serveur. L'administration l'affiche tant que votre version de Node n'a pas l'option de verrouillage. N'activez que du code que vous avez relu, et limitez les permissions au nécessaire.

### Sauvegarde et restauration

- Sont sauvegardés (plugin **Sauvegardes**) : l'état des plugins tiers et leurs réglages (`config/plugins-external.json`), les plugins importés par archive (`data/plugins/`) et les thèmes importés (`data/themes/`, dans l'archive `extras`, chiffrée comme le reste).
- **Ne sont pas sauvegardés** : les dossiers que vous avez déposés vous-même dans `plugins/` et `themes/`. C'est du code que vous redéployez avec le reste (dépôt, copie de fichiers). S'il revient **à l'identique**, le plugin se réactive tout seul avec ses réglages ; s'il manque, rien ne casse, le plugin n'apparaît simplement plus. Un fichier modifié le suspend, comme d'habitude.
- La restauration ne réactive jamais un plugin dont les fichiers ont changé : l'empreinte enregistrée à l'activation est restaurée avec l'état.

## Format d'un plugin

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

### Modifier le site (permissions `site-*`)

Un plugin ne touche jamais aux fichiers du site : à **chaque génération**, MD-CMS l'appelle (événement `site.build`, dans le même bac à sable) et il **renvoie des contributions déclaratives**, que MD-CMS valide puis applique. Quatre droits distincts, pour ne donner que le nécessaire ; l'administrateur les voit tous à l'activation :

| Permission | Clé renvoyée | Ce qui est possible | Ce qui est refusé |
| --- | --- | --- | --- |
| `site-head` | `head` | `meta` (noms : `theme-color`, `keywords`, `application-name`, `fediverse:creator`…), `link` (`rel` = `me`, `author`, ou `alternate` vers un flux RSS/Atom/JSON), `jsonld` (données structurées, `<` échappé) ; 20 balises, 5 JSON-LD de 20 Ko au plus | tout `script`, `style`, `stylesheet`, `canonical`, `preconnect`, `http-equiv`, `robots`, `description`, `og:*`, adresse `javascript:` ou `//…`, attribut libre |
| `site-blocks` | `blocks` | Texte Markdown à `footer`, `post-end` (fin d'article) ou `sidebar`, 5 blocs de 20 Ko au plus, dans un conteneur `data-plugin="<id>"` | HTML brut ; **images externes retirées** (pixel espion) ; liens externes forcés en `nofollow ugc noopener` |
| `site-pages` | `pages` | De nouvelles pages `/slug/` (Markdown, `noindex` possible), 10 au plus | une adresse qui est déjà un article, une page, une adresse réservée (`admin`, `api`, `media`, `tags`…) ou une adresse de langue (`en`, `pt-br`, `zh-tw`… : tout code du catalogue ou ajouté à la main, activé ou non, traduit ou non) ; la même adresse prise par un autre plugin |
| `site-style` | `css` | Une feuille de style de 50 Ko au plus, liée à toutes les pages avec `?v=` | `@import`, `url()` ou `image-set()` externes, `expression()`, `behavior`, `javascript:` (même contrôle que les thèmes) |

Précisions de sécurité :

- **Mode multilingue** : l'en-tête, la feuille de style et le pied de page sont sur toutes les pages, y compris les traductions et l'accueil de chaque langue. Le texte du plugin n'est pas traduit : il apparaît tel qu'il l'a écrit sur les pages de toutes les langues. Le bloc de fin d'article n'est ajouté qu'aux articles d'origine, pas aux traductions.
- **Mode maintenance** : le site public (y compris les pages et la feuille de style d'un plugin) répond « 503 » ; l'administration, l'API et la validation du certificat restent joignables, donc les pages d'administration des plugins aussi. Les activations et réglages de plugins continuent de régénérer le site : il est à jour à la sortie de maintenance. La page de maintenance est indépendante des plugins.
- **Statistiques** : les pages d'un plugin comptent comme des pages du site (`/plan/`), ses feuilles de style jamais. L'administration (`/admin` ou l'adresse personnalisée, donc les pages d'administration des plugins) n'entre ni dans les vues, ni dans le moniteur 404, et l'adresse personnalisée n'est jamais recopiée dans `data/stats.json`. La feuille d'un plugin retiré peut apparaître comme 404 (page en cache) : ignorez-la d'un clic dans SEO & GEO → Erreurs 404.
- **Newsletter** : les e-mails envoyés aux abonnés sont fabriqués à part, sans aucune contribution de plugin (ni bloc de texte, ni en-tête, ni feuille de style). Un plugin ne reçoit jamais d'adresse d'abonné, même avec `read-content` ou `events`. Les formulaires d'inscription restent présents sur les pages de plugin (colonne latérale) comme sur le reste du site, et activer ou régler un plugin n'envoie rien.
- **Migration WordPress** : le contenu importé (articles, pages) et les redirections d'anciennes adresses passent **avant** une page de plugin : si l'import prend une adresse que le plugin occupait, la page du plugin disparaît et la carte le dit (« adresse déjà utilisée » ou « adresse d'une redirection »). Une page importée nommée `plugins` cohabite avec les feuilles de style des plugins. Un import ne déclenche pas `content.published` article par article (il noierait les plugins d'appels) : un plugin qui a besoin de connaître le contenu importé le relit à la génération du site (`site.build` avec `read-content`).
- **Redirections** (plugin SEO & GEO, Réglages, import) : une règle passe **avant** la page d'un plugin à la même adresse (la carte du plugin le signale). Une page de plugin peut être la **cible** d'une redirection tant que le plugin est actif ; désactivé, la règle est ignorée (aucune redirection vers le vide). Les pages de redirection et les règles serveur ne portent aucune contribution de plugin, et une règle ne remplace jamais un vrai article.
- **Titres = texte non fiable** : les titres et descriptions reçus viennent des contenus (import WordPress, invités…). Avant de les insérer dans du Markdown, retirez `[ ] ( ) < > ! | # * _ \`` comme le fait `docs/exemples/plugin-vitrine` ; MD-CMS retire de toute façon les images externes, neutralise `javascript:` et met `nofollow ugc noopener` sur les liens externes, mais un titre piégé pourrait sinon casser la structure d'une liste.
- **Codes de validation de propriété refusés** : un plugin ne peut jamais publier `google-site-verification`, `msvalidate.01`, `yandex-verification`, `facebook-domain-verification`, `p:domain_verify` ou toute balise du même genre. Elle ferait valider votre site au nom de l'auteur du plugin (accès à Search Console, soumission de plans de site, demandes de suppression de pages). Ces codes se saisissent dans SEO & GEO → Réglages ; le refus est signalé dans la carte du plugin. Les liens d'identité (`rel="me"`) et `fediverse:creator`, eux, restent permis : ils attribuent le site à un profil, c'est dit dans la confirmation d'activation.
- **Plugins livrés** : activer ou désactiver SEO & GEO, Monétisation, Cache et CDN ou Sauvegardes ne touche ni à l'état, ni aux réglages, ni au menu, ni aux contributions des plugins tiers, et inversement. Les adresses de la boutique (`boutique`, `materiel-recommande`, `programme-affiliation-amazon`), du glossaire et de « commencer » sont réservées en permanence.
- **Une balise `<meta name="…">` par nom** : si deux plugins définissent la même (`theme-color`, `application-name`…), celle du plugin **activé en premier** est publiée et l'autre est signalée dans sa carte (« déjà définie par le plugin … »).
- **L'adresse reste au plus ancien** : si deux plugins demandent la même adresse de page, celui qui a été **activé en premier** la garde. Le contenu de l'administrateur passe toujours avant. Les refus sont affichés dans la carte du plugin.
- **Un plugin qui plante ou qui boucle ne bloque jamais la publication** : le site est généré sans ses contributions (3 secondes maximum par plugin, 8 plugins au plus) et l'erreur est affichée dans la carte.
- **Le site reflète les approbations, pas les fichiers** : un plugin dont un fichier ou le manifeste a changé est suspendu ; ses contributions quittent le site à la génération suivante. Un plugin n'est appelé que pour les droits `site-*` approuvés, et chaque clé renvoyée sans le droit correspondant est ignorée et signalée.
- **Étendue** : `site-head` et `site-style` agissent sur **toutes** les pages ; une feuille de style peut en particulier masquer ou déplacer du contenu. `site-pages` publie dans Google. Donnez-les à du code relu.
- Exemple complet : [`docs/exemples/plugin-vitrine`](exemples/plugin-vitrine) (un en-tête, une mention de pied de page, un mot de fin d'article, une page « Plan du site » et une feuille de style, testés avec le reste du dépôt).

Suppression : un plugin importé se supprime depuis l'interface (une fois désactivé) ; un dossier déposé dans `plugins/` se supprime à la main, comme sur WordPress.

## Pour les développeurs : le menu d'administration

Le menu est un registre déclaratif (`server/menu.mjs`). Un plugin livré y déclare son entrée dans `lib/plugins.mjs` (`menu: { group, area, label, icon }`) ; elle n'apparaît que lorsqu'il est actif. Les entrées sont validées : libellé sans HTML (40 caractères), adresse limitée à `/admin/`, icône connue, pas de doublon. Les droits restent ceux du serveur : une rubrique absente de `ROLE_AREAS` est réservée à l'administrateur, et masquer une entrée n'est jamais une protection.
