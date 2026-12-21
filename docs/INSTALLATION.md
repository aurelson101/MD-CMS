# Installation

MD-CMS s'installe sur un **serveur Linux** (Debian 12+ ou Ubuntu 24.04+) avec nginx, systemd, Let's Encrypt et fail2ban, en une commande guidée pour la partie applicative, puis quelques commandes root. Comptez 20 minutes.

**Prérequis** : un serveur avec accès root (`sudo`), un nom de domaine dont le DNS pointe déjà vers lui, et Node.js **22.13 ou plus**. Aucune base de données à installer : SQLite est intégré ([PostgreSQL ou MySQL](BASE-DE-DONNEES.md) sont possibles).

## Installation rapide

```sh
sudo apt update && sudo apt install -y nginx certbot python3-certbot-nginx fail2ban git
curl -fsSL https://deb.nodesource.com/setup_22.x | sudo -E bash - && sudo apt install -y nodejs
sudo useradd --system --create-home --home-dir /home/mdcms --shell /usr/sbin/nologin mdcms
sudo -u mdcms git clone https://github.com/aurelson101/MD-CMS.git /home/mdcms/md-cms
cd /home/mdcms/md-cms && sudo -u mdcms npm ci --omit=dev
sudo -u mdcms node scripts/install.mjs --mode server
```

L'assistant pose quelques questions (adresse du blog, votre e-mail), puis en une fois : crée `.env` avec une clé de chiffrement aléatoire (droits `600`), prépare la base, crée votre compte administrateur, génère le premier site et **prépare dans `deploy/generated/` tous les fichiers de déploiement** avec votre domaine, votre dossier et votre compte déjà substitués. Il affiche enfin les commandes root à exécuter (étapes 5 à 8 ci-dessous, avec `deploy/generated/` à la place de `deploy/`), le certificat TLS et fail2ban.

Relançable sans risque : `.env` est complété, jamais écrasé, et un compte existant est conservé. Sans question : `--mode server --url https://blog.exemple.fr --email moi@exemple.fr --name "Mon nom" --yes` (options : `--db postgres://…`, `--port`, `--no-build`).

> **Notez le mot de passe temporaire affiché** (une seule fois) et **sauvegardez `APP_KEY`** (dans `.env`) hors du serveur : sans elle, les secrets chiffrés (double authentification, jetons) sont perdus.

<a id="essai-en-local"></a>
**Essai sur votre ordinateur** : `node scripts/install.mjs --mode local`, puis `node --no-warnings server/server.mjs` (blog et administration sur http://localhost:3100).

> **Migrer depuis WordPress (bêta)** : le plugin **Import WordPress** est livré désactivé ; activez-le dans **Extensions** après l'installation, puis suivez [MIGRATION-WORDPRESS.md](MIGRATION-WORDPRESS.md). Il est en bêta et **cherche des testeurs** : un essai local suffit, retours par [issue GitHub](https://github.com/aurelson101/MD-CMS/issues/new/choose).

---

# Détail de l'installation pas à pas

Ce guide installe MD-CMS sur un serveur Linux (Debian 12+ ou Ubuntu 24.04+) avec nginx, systemd, Let's Encrypt et fail2ban. Comptez environ 30 minutes.

Les fichiers de `deploy/` supposent :

- un compte système **`mdcms`** ;
- le projet installé dans **`/home/mdcms/md-cms`** ;
- le domaine **`blog.example.com`**.

Si vous choisissez d'autres valeurs, `node scripts/install.mjs --mode server` génère des copies adaptées dans `deploy/generated/` (utilisez-les à la place de `deploy/` dans les commandes ci-dessous), ou adaptez-les en une fois (étape 2).

## 1. Prérequis

```sh
sudo apt update
sudo apt install -y nginx certbot python3-certbot-nginx fail2ban git
# Node.js 22.13 ou plus, par exemple depuis NodeSource :
curl -fsSL https://deb.nodesource.com/setup_22.x | sudo -E bash -
sudo apt install -y nodejs
node --version    # doit afficher v22.13 ou plus
```

Le DNS du domaine doit déjà pointer vers le serveur (enregistrements A et, si possible, AAAA).

## 2. Compte et code

```sh
sudo useradd --system --create-home --home-dir /home/mdcms --shell /usr/sbin/nologin mdcms
sudo -u mdcms git clone https://github.com/aurelson101/MD-CMS.git /home/mdcms/md-cms
cd /home/mdcms/md-cms
sudo -u mdcms npm ci --omit=dev
```

**Autre domaine ou autre dossier ?** Remplacez les valeurs par défaut dans les fichiers de déploiement avant de les installer :

```sh
sudo -u mdcms sh -c 'grep -rl "blog.example.com" deploy scripts | xargs sed -i "s/blog\.example\.com/votre-domaine.fr/g"'
# seulement si vous n'utilisez pas /home/mdcms/md-cms :
sudo -u mdcms sh -c 'grep -rl "/home/mdcms/md-cms" deploy | xargs sed -i "s#/home/mdcms/md-cms#/votre/chemin#g"'
```

## 3. Configuration `.env`

```sh
sudo -u mdcms cp .env.example .env
sudo -u mdcms chmod 600 .env
sudo -u mdcms sed -i "s/^APP_KEY=.*/APP_KEY=$(openssl rand -hex 32)/" .env
sudo -u mdcms nano .env      # SITE_URL, SMTP_*, ADMIN_NOTIFY
```

Puis enregistrez le mot de passe SMTP sans qu'il apparaisse dans l'historique du shell :

```sh
sudo -u mdcms node scripts/set-smtp-token.mjs
```

> **Conservez une copie de `APP_KEY` hors du serveur** (gestionnaire de mots de passe). Sans elle, les secrets chiffrés (TOTP, jetons) sont perdus.

Toutes les variables sont décrites dans [CONFIGURATION.md](CONFIGURATION.md).

## 4. Premier administrateur et première génération

```sh
sudo -u mdcms node scripts/create-admin.mjs vous@example.com "Votre nom" /home/mdcms/admin-initial.txt
sudo cat /home/mdcms/admin-initial.txt     # mot de passe temporaire, puis :
sudo rm /home/mdcms/admin-initial.txt
sudo -u mdcms node build.mjs
```

## 5. Scripts root

L'application ne tourne jamais en root. Quand elle doit modifier nginx (WAF, CSP, cache, adresse d'administration), elle écrit un fichier dans `data/`. Une unité systemd `.path` détecte le changement et lance un petit script root. Ce script valide le contenu avec une grammaire fermée, exécute `nginx -t`, recharge nginx et restaure l'ancienne configuration en cas d'échec.

```sh
for s in admin csp edge waf; do sudo install -m 755 deploy/blog-$s-apply.sh /usr/local/sbin/blog-$s-apply; done
```

## 6. nginx

```sh
sudo install -m 644 deploy/blog-rate-limit.conf /etc/nginx/conf.d/
sudo install -m 644 deploy/blog-headers.conf deploy/blog-proxy.conf deploy/blog-waf-server.conf /etc/nginx/snippets/
sudo install -m 644 deploy/md-cms.nginx /etc/nginx/sites-available/md-cms
sudo ln -s /etc/nginx/sites-available/md-cms /etc/nginx/sites-enabled/md-cms
```

Le vhost inclut des fragments produits par l'application (`blog-admin-server.conf`, `blog-edge-server.conf`, `blog-csp.conf`, `conf.d/blog-waf.conf`). Créez-les une première fois avec leurs valeurs neutres. Le mode `off` écrit le fragment même si `nginx -t` échoue encore, d'où le `|| true` :

```sh
for s in waf edge admin; do sudo /usr/local/sbin/blog-$s-apply off || true; done
```

### Certificat TLS

Le vhost fait référence au certificat Let's Encrypt. Pour la toute première émission, mettez temporairement le bloc `server { listen 443 … }` en commentaire dans `/etc/nginx/sites-available/md-cms`, puis :

```sh
sudo nginx -t && sudo systemctl reload nginx
sudo certbot certonly --webroot -w /home/mdcms/md-cms/dist -d blog.example.com
```

Retirez ensuite la mise en commentaire. Générez la CSP publique : ce script restaure l'ancienne version si `nginx -t` échoue, il ne fonctionne donc qu'une fois la configuration complète. Puis rechargez :

```sh
sudo /usr/local/sbin/blog-csp-apply
sudo nginx -t && sudo systemctl reload nginx
```

nginx (utilisateur `www-data`) doit pouvoir lire `dist/` et `maintenance/` :

```sh
sudo chmod 711 /home/mdcms /home/mdcms/md-cms
```

Le dossier `data/` reste privé (`0700`).

## 7. Services systemd

```sh
sudo install -m 644 deploy/md-cms*.service deploy/md-cms*.timer deploy/md-cms*.path /etc/systemd/system/
sudo systemctl daemon-reload
sudo systemctl enable --now md-cms md-cms-rebuild.timer md-cms-backup.timer md-cms-stats.timer \
  md-cms-admin.path md-cms-csp.path md-cms-edge.path md-cms-waf.path md-cms-waf-events.timer
```

Facultatif, une fois configurés (voir [CACHE-BACKUP.md](CACHE-BACKUP.md)) :

```sh
sudo systemctl enable --now md-cms-gitbackup.timer md-cms-offsite.timer
```

| Unité | Rôle |
| --- | --- |
| `md-cms` | Serveur d'administration et API (127.0.0.1:3100) |
| `md-cms-rebuild.timer` | Régénération quotidienne à 00h05 (publications programmées) |
| `md-cms-backup.timer` | Sauvegarde locale quotidienne |
| `md-cms-gitbackup.timer` | Sauvegarde chiffrée dans un dépôt Git privé |
| `md-cms-offsite.timer` | Sauvegarde hors site par SSH |
| `md-cms-stats.timer` | Statistiques à partir des journaux nginx |
| `md-cms-*.path` | Application des réglages nginx par les scripts root |
| `md-cms-waf-events.timer` | Résumé du journal du WAF (chaque minute) |

## 8. fail2ban

```sh
sudo cp deploy/fail2ban/filter.d/*.conf /etc/fail2ban/filter.d/
sudo cp deploy/fail2ban/jail.d/blog.local /etc/fail2ban/jail.d/
sudo nano /etc/fail2ban/jail.d/blog.local   # ajoutez vos IP d'administration à ignoreip
sudo systemctl restart fail2ban
```

## 9. Vérification

```sh
curl -sI https://blog.example.com | head -1          # HTTP/2 200
curl -s https://blog.example.com/api/health          # {"ok":true} (503 si la base de données ne répond pas)
systemctl is-active md-cms
journalctl -u md-cms -n 50 --no-pager
```

Connectez-vous ensuite sur `https://blog.example.com/admin`. Changez le mot de passe temporaire, puis activez la double authentification. Dans l'administration, ouvrez :

- **Système** : contrôlez le certificat, le disque et les enregistrements SPF, DKIM et DMARC ;
- **Sécurité** : choisissez une adresse d'administration personnalisée et, si possible, une liste blanche d'IP ;
- **WAF** : démarrez en mode *détection* quelques jours avant de passer en *blocage*.

## Mise à jour

```sh
cd /home/mdcms/md-cms
sudo -u mdcms git pull
sudo -u mdcms npm ci --omit=dev
sudo systemctl restart md-cms
sudo -u mdcms node build.mjs
```

Si des fichiers de `deploy/` ont changé, réinstallez-les comme aux étapes 5 à 7.

## Retour arrière

Chaque génération est écrite dans `releases/<horodatage>/`, puis le lien `dist` y est basculé de façon atomique. Les trois dernières versions sont conservées. Pour revenir en arrière :

```sh
ls releases/
sudo -u mdcms ln -sfn releases/<horodatage> dist
```
