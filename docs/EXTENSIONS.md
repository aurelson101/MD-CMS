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

## Pourquoi l'import de plugins tiers est fermé

Un plugin, c'est du code qui s'exécute avec les droits du serveur du blog. Un plugin malveillant ou simplement bogué pourrait lire la base de données, les secrets chiffrés (`APP_KEY`), les clés de sauvegarde et les sessions, ou modifier le site publié. WordPress en est la meilleure illustration : l'essentiel de ses compromissions passe par des extensions tierces.

Le bouton « Importer un plugin » est donc **volontairement désactivé**. Il ne sera ouvert que lorsque ces conditions seront réunies :

1. un **format d'extension signé**, dont la signature est vérifiée avant toute activation ;
2. une **isolation** : un plugin ne reçoit que les droits qu'il déclare (lire les articles, ajouter une rubrique d'administration…), pas l'accès au processus du serveur ;
3. une **revue** : liste des droits demandés affichée à l'administrateur avant l'activation, activation en deux gestes.

Entre-temps, deux voies existent pour étendre MD-CMS : proposer un plugin au dépôt (il sera relu avec le reste), ou ajouter une fonction à votre copie, comme n'importe quel logiciel libre (AGPL-3.0).

## Pour les développeurs : le menu d'administration

Le menu est un registre déclaratif (`server/menu.mjs`). Un plugin livré y déclare son entrée dans `lib/plugins.mjs` (`menu: { group, area, label, icon }`) ; elle n'apparaît que lorsqu'il est actif. Les entrées sont validées : libellé sans HTML (40 caractères), adresse limitée à `/admin/`, icône connue, pas de doublon. Les droits restent ceux du serveur : une rubrique absente de `ROLE_AREAS` est réservée à l'administrateur, et masquer une entrée n'est jamais une protection.
