# Cache, CDN et sauvegardes

**Cache et CDN** et **Sauvegardes** sont des plugins livrés, actifs par défaut (rubrique **Extensions**). Désactiver Cache et CDN arrête la purge du CDN et retire les en-têtes de cache du `.htaccess` ; la configuration nginx déjà appliquée reste en place.

## Selon votre hébergement

| | Serveur dédié / VPS (root) | Hébergement mutualisé (sans root) |
|---|---|---|
| En-têtes de cache | snippet nginx appliqué par `blog-edge-apply` | fichier `.htaccess` écrit au build (Apache / LiteSpeed) |
| Restauration de l'IP réelle (CDN) | oui (nginx) | non applicable |
| Purge du CDN, cache applicatif | oui | oui (appels HTTPS depuis l'application) |
| Sauvegardes FTP/FTPS, S3, WebDAV, pCloud | oui, **sans rclone** (code intégré) | oui, **sans rclone** |
| SFTP, Google Drive, OneDrive | si `rclone` est installé | indisponibles sans rclone (l'interface le dit) |
| Déclenchement quotidien | minuterie systemd | l'application se déclenche seule après 3 h, ou tâche cron : `node scripts/backup.mjs` |

Le type d'hébergement est détecté automatiquement (présence de l'assistant root `blog-edge-apply`) et modifiable dans Cache et CDN → Réglages avancés.
Le fichier `.htaccess` n'a pas été testé sur un Apache/LiteSpeed réel : chaque bloc est protégé par `<IfModule>`. En cas de problème, supprimez-le : le site fonctionne sans.

Administration : **Cache et CDN** et **Sauvegardes** (administrateur uniquement). Tests : `npm test` (`tests/edge-backup.test.mjs`).

## Cache et CDN

| Niveau | Rôle | Réglage |
|---|---|---|
| nginx + navigateur | `Cache-Control` des pages (défaut `no-cache` : revalidation par ETag, jamais périmé) et des images ; `open_file_cache` ; niveau gzip du build | Cache et CDN → Navigateur et nginx |
| Cache applicatif | Réponses de l'API Amazon (quota d'1 requête/s). Disque (défaut), Redis, mémoire, désactivé | Cache et CDN → Cache applicatif |
| CDN | Restaurer l'IP réelle du visiteur ; purger le cache après chaque publication | Cache et CDN → CDN |

Les pages ne passent jamais par le cache applicatif : nginx sert des fichiers statiques déjà compressés. Le Brotli n'est pas proposé (module nginx absent).

**Installation (une fois, root)** : `sudo install -m755 deploy/blog-edge-apply.sh /usr/local/sbin/blog-edge-apply`, copier `deploy/md-cms-edge.{path,service}` dans `/etc/systemd/system/`, `sudo blog-edge-apply` (crée le snippet par défaut), inclure `/etc/nginx/snippets/blog-edge-server.conf` dans le vhost (voir `deploy/md-cms.nginx`), puis `sudo systemctl enable --now md-cms-edge.path`.
Retour aux valeurs sûres : `sudo blog-edge-apply off`.

**Derrière un CDN** : l'IP du visiteur n'est lue dans l'en-tête que pour les connexions venant des plages du fournisseur (listes officielles, actualisées chaque semaine). fail2ban/ufw agirait sur l'adresse du CDN : laissez l'escalade fail2ban du WAF désactivée.
**Purge** : jeton d'API à droit minimal (purge d'une seule zone), stocké chiffré. CloudFront : IP réelle seulement (purger depuis la console AWS).

## Sauvegardes

**Plugin « Sauvegardes »** ([Extensions](EXTENSIONS.md)), **actif par défaut** : désactivé, plus aucun jeu n'est créé ni envoyé (scripts `backup*.mjs` et planification interne s'arrêtent, la rubrique répond « 404 », les alertes « sauvegarde absente » disparaissent). Les jeux déjà présents restent sur le disque. Le bouton « Désactiver » demande confirmation. En ligne de commande, `--force` passe outre. Les autres modules du cœur (pare-feu, cache) ne sont pas concernés.

**Chiffrement par blocs** : les fichiers sont chiffrés (AES-256-GCM, format `BKP1` inchangé : les anciennes sauvegardes restent lisibles) et leurs empreintes calculées par blocs de 4 Mo, sans limite de taille ni charge mémoire. `scripts/decrypt-backup.mjs` n'a besoin que de Node. **Vérifier la restauration** contrôle désormais l'empreinte de *tous* les fichiers du dernier jeu (contenu, secrets), pas seulement la base.

Chaque nuit (~3 h 15, `md-cms-backup.timer`) : jeu `blog-DATE.db` (SQLite : copie cohérente + `integrity_check` ; PostgreSQL / MySQL : export SQL `pg_dump` / `mysqldump` vérifié, voir [BASE-DE-DONNEES.md](BASE-DE-DONNEES.md)), `content-DATE.tar.gz` (articles, pages, médias, réglages), `extras-DATE.tar.gz` (secrets chiffrés, plugins et thèmes importés par archive depuis l'administration), `manifest-DATE.json` (SHA-256). Conservé **sur le disque** (`data/backups`), puis envoyé chiffré (AES-256-GCM, `BACKUP_PASSPHRASE` du `.env`, à conserver aussi hors du serveur) à chaque destination activée. Déchiffrement : `BACKUP_PASSPHRASE=… node scripts/decrypt-backup.mjs fichier.enc sortie`.

| Destination | Remarques |
|---|---|
| SFTP | empreinte du serveur épinglée (obligatoire) ; mot de passe ou clé PEM |
| FTP / FTPS | FTPS explicite par défaut |
| S3 | AWS, Cloudflare R2, Scaleway, Wasabi, MinIO, compatibles |
| WebDAV | Nextcloud, ownCloud (https obligatoire) |
| Google Drive, OneDrive, pCloud | coller la section `rclone config show` générée sur votre ordinateur (jeton OAuth) ; seules les clés d'authentification sont acceptées ; jeton renouvelé et re-chiffré automatiquement |

**Rétention** : par destination et en local, union de « N dernières », « moins de N jours », « la plus récente de chaque semaine / mois » ; la plus récente n'est jamais supprimée. Contrôles : taille après envoi, test d'écriture/lecture/suppression, **vérification de restauration** (téléchargement, déchiffrement, empreinte, `integrity_check`).
Un envoi complet quotidien : prévoir (taille d'un jeu) × (nombre conservé) chez le fournisseur (aujourd'hui ≈ 32 Mo par jeu).
Pilotes intégrés en Node pur (FTP/FTPS explicite et implicite, S3 signé SigV4, WebDAV, API pCloud) ; `rclone` n'est requis que pour SFTP, Google Drive et OneDrive. pCloud : e-mail et mot de passe saisis une fois pour obtenir une clé d'accès, jamais conservés (compte avec double authentification : utiliser WebDAV). Alerte e-mail en cas d'échec ; historique dans l'administration.

## Surveillance
Le tableau de bord et la page Système signalent : aucune copie hors du serveur, une destination en échec, ou aucun envoi réussi depuis plus de 2 jours (8 jours en rythme hebdomadaire). Un échec envoie aussi un e-mail (une fois par exécution). Un verrou (`data/backup.lock`, avec le PID du processus) empêche deux sauvegardes simultanées ; un verrou orphelin après un redémarrage est ignoré.
