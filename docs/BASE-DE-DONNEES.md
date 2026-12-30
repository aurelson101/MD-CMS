# Base de données : SQLite, PostgreSQL ou MySQL

Par défaut MD-CMS stocke tout (comptes, sessions, commentaires, abonnés, journal, clés d'accès) dans **un fichier SQLite** (`data/blog.db`) : rien à installer, rien à administrer. C'est le bon choix pour un blog sur un seul serveur.

Vous pouvez à la place utiliser **PostgreSQL** ou **MySQL / MariaDB** : base déjà exploitée chez vous, sauvegardes centralisées, serveur de base séparé, haute disponibilité. Le choix se fait par une seule variable.

## Choisir le moteur

| Moteur | `DATABASE_URL` | Pilote à installer |
| --- | --- | --- |
| SQLite (défaut) | *(vide ou absente)* | aucun (intégré à Node) |
| PostgreSQL 12 ou plus | `postgres://utilisateur:motdepasse@hote:5432/base` | `npm install pg` |
| MySQL 8 ou plus, MariaDB 10.5 ou plus | `mysql://utilisateur:motdepasse@hote:3306/base` (ou `mariadb://…`) | `npm install mysql2` |

**Versions testées** : PostgreSQL 17 et MySQL 8.4. Les minimums indiqués (PostgreSQL 12, MySQL 8, MariaDB 10.5) sont ceux à partir desquels toutes les fonctions SQL utilisées existent ; MariaDB n'a pas été testée sur une instance réelle : lancez `npm test` avec `TEST_MYSQL_URL` pointant vers elle avant de l'adopter.

Les pilotes sont **facultatifs** : sans `DATABASE_URL`, le projet garde ses trois seules dépendances. Une adresse non reconnue (faute de frappe) fait refuser le démarrage : l'application ne retombe jamais silencieusement sur une base SQLite vide.

> `npm install pg` ajoute le pilote à votre `package.json`. Sur un serveur déployé par `git pull`, utilisez plutôt `npm install --no-save pg` puis réexécutez-le après chaque `npm ci`, ou commitez le changement de `package.json` dans votre copie.

Caractères spéciaux du mot de passe dans l'URL : encodez-les (`@` → `%40`, `/` → `%2F`, `:` → `%3A`). Pour une connexion TLS, ajoutez `?sslmode=require` à l'URL PostgreSQL ; pour MySQL, `?ssl={"rejectUnauthorized":true}` (encodé).

**MySQL 8 sans TLS : connexion refusée.** Les versions récentes de `mysql2` (constaté avec la 3.27.0 et MySQL 8.4.10) refusent une connexion non chiffrée à un compte `caching_sha2_password`, le réglage par défaut de MySQL : le message cite `RSA public key`. Le refus peut n'apparaître qu'après un redémarrage de MySQL, qui vide son cache d'authentification. Ajoutez l'une de ces options à la fin de `DATABASE_URL` :

| Situation | Option à ajouter (déjà encodée) | Ce qu'elle fait |
| --- | --- | --- |
| Certificat vérifiable (recommandé pour une base distante) | `?ssl=%7B%22rejectUnauthorized%22%3Atrue%7D` | connexion chiffrée, serveur vérifié |
| Certificat auto-signé de MySQL | `?ssl=%7B%22rejectUnauthorized%22%3Afalse%7D` | connexion chiffrée, serveur **non vérifié** |
| Base sur la même machine (`127.0.0.1`) | `?allowPublicKeyRetrieval=true` | pas de TLS ; à ne pas utiliser sur un réseau, le mot de passe pourrait être intercepté |

## Préparer la base

Les tables sont créées automatiquement au premier démarrage ; il suffit d'une **base vide** et d'un compte dédié disposant des droits sur elle seule (pas de super-utilisateur).

PostgreSQL :

```sql
CREATE ROLE mdcms LOGIN PASSWORD 'mot-de-passe-long-et-aléatoire';
CREATE DATABASE mdcms OWNER mdcms ENCODING 'UTF8';
```

MySQL / MariaDB (le jeu de caractères `utf8mb4` est indispensable : émojis dans les commentaires et les réactions) :

```sql
CREATE DATABASE mdcms CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;
CREATE USER 'mdcms'@'%' IDENTIFIED BY 'mot-de-passe-long-et-aléatoire';
GRANT ALL PRIVILEGES ON mdcms.* TO 'mdcms'@'%';
```

Puis, dans `.env` (droits `600`) :

```
DATABASE_URL=postgres://mdcms:mot-de-passe@127.0.0.1:5432/mdcms
# DB_POOL_MAX=10        # connexions simultanées maximum (10 par défaut)
```

Et `sudo systemctl restart md-cms`. Le journal indique `[db] …` si la connexion échoue ; le mot de passe n'y figure jamais.

## Migrer un blog existant (SQLite → PostgreSQL / MySQL)

1. Faites une sauvegarde (`node scripts/backup.mjs --now`) et **arrêtez le serveur** : `sudo systemctl stop md-cms`.
2. Installez le pilote, créez la base vide (ci-dessus), ajoutez `DATABASE_URL` dans `.env`.
3. Copiez les données :

   ```sh
   node scripts/migrate-db.mjs        # lit data/blog.db, écrit dans DATABASE_URL (lue dans .env)
   ```

   Le script refuse de s'exécuter si la destination contient déjà des comptes, ne modifie jamais le fichier SQLite et affiche le nombre de lignes copiées par table.
4. Redémarrez : `sudo systemctl start md-cms`, connectez-vous, vérifiez commentaires et abonnés.

`data/blog.db` reste intact : pour revenir en arrière, retirez `DATABASE_URL` (les écritures faites depuis la migration ne seront pas reprises).

## Ce qui change selon le moteur

- **Sauvegardes** : en SQLite, copie cohérente (`VACUUM INTO`) puis `integrity_check`. En PostgreSQL / MySQL, export SQL par **`pg_dump`** / **`mysqldump`** (ou `mariadb-dump`), limité aux tables de MD-CMS et vérifié (présence de la ligne de fin, des tables) : un export interrompu est rejeté. Les clients de dump doivent être installés sur le serveur du blog (`postgresql-client`, `mysql-client` ou `mariadb-client`). Le fichier garde le nom `blog-DATE.db` pour la rotation et les envois, mais contient du SQL. Restauration : `psql "$DATABASE_URL" < blog-DATE.db` (PostgreSQL) ou `mysql … < blog-DATE.db` (MySQL), après déchiffrement. L'identifiant de connexion passe par l'environnement du processus, jamais par la ligne de commande.
- **Monétisation (module Amazon)** : ce module garde son propre petit fichier SQLite `data/affiliate.db` (cache de recommandations, compteurs de clics), car le générateur de site le lit de façon synchrone. Il est inclus dans les sauvegardes. Il n'est pas concerné par `DATABASE_URL`.
- **Génération du site** : elle lit les commentaires approuvés dans la base. Si la base distante est injoignable, la génération **s'arrête** et le site en ligne reste inchangé (publier quand même effacerait les commentaires affichés).
- **Casse des adresses e-mail** : elles sont toujours enregistrées en minuscules ; l'unicité ne tient pas compte de la casse sur les trois moteurs.
- **Supervision** : `/api/health` interroge la base et répond 503 si elle ne répond pas sous 3 secondes ; branchez-y votre outil de surveillance. Avec PostgreSQL, une requête est interrompue après 30 secondes.
- **Page Système** : affiche le moteur utilisé et la taille de la base.

## Tester

```sh
npm test                                                   # SQLite uniquement
TEST_PG_URL=postgres://u:p@127.0.0.1:5432/test_mdcms \
TEST_MYSQL_URL=mysql://u:p@127.0.0.1:3306/test_mdcms npm test
```

`tests/db.test.mjs` exécute le même contrat (types, upsert, contraintes, cascade, émojis, BLOB), pilote le vrai serveur de bout en bout (pages d'administration, commentaires, réactions simultanées, rejeu d'un code TOTP ou d'un lien de réinitialisation), contrôle la sauvegarde et la migration. **Les bases de `TEST_PG_URL` et `TEST_MYSQL_URL` sont vidées** : utilisez des bases de test dédiées.

## Pour les développeurs

Le code accède à la base uniquement par `server/db.mjs`, toujours en `await` :

```js
const row  = await db.get("SELECT * FROM users WHERE email = ?", email);      // une ligne ou undefined
const rows = await db.all("SELECT id FROM comments WHERE slug = ?", slug);     // tableau
const { changes, lastInsertRowid } = await db.run("INSERT INTO …", …);
```

Les requêtes s'écrivent une fois, en SQL portable avec `?` ; `adapt()` traduit `?` en `$1`, `LIKE` en `ILIKE`, `ON CONFLICT … DO UPDATE` en `ON DUPLICATE KEY UPDATE`, `INSERT OR IGNORE`, `RETURNING id`. Règles pour rester portable :

- pas de `rowid`, `MAX(a, b)`, `SUM(a = b)` ni `WHERE 1` : utilisez `CASE WHEN`, `1 = 1` ;
- colonne de cible qualifiée dans un upsert : `SET n = page_views.n + 1` (sinon ambigu en PostgreSQL) ;
- guillemets doubles pour un mot réservé (`"key"`) ;
- jamais de lecture puis d'écriture « confiante » : la base est asynchrone, deux requêtes peuvent s'entrelacer. Écrivez `UPDATE … WHERE condition` et vérifiez `changes === 1` (voir le contrôle du code TOTP) ;
- le schéma est décrit une seule fois dans `server/db.mjs` (`schema()`), décliné par moteur.
