# Installation

MD-CMS s'installe en **une commande guidée**, sur un hébergement mutualisé comme sur un serveur dédié.

| Votre hébergement | Parcours | Durée |
| --- | --- | --- |
| **Mutualisé** (cPanel, Plesk, o2switch, PlanetHoster… avec « application Node.js ») | [Installation rapide](#installation-rapide) puis [Hébergement mutualisé](#hébergement-mutualisé) | ~10 min |
| **Serveur dédié / VPS** (Debian, Ubuntu) | [Installation rapide](#installation-rapide) puis [Serveur dédié](#serveur-dédié--vps-nginx-et-systemd) | ~20 min |
| **Votre ordinateur** (essai) | [Installation rapide](#installation-rapide), mode `local` | 2 min |

**Prérequis communs** : Node.js **22.13 ou plus** et un accès terminal (SSH) ou le terminal de votre panneau d'hébergement. Aucune base de données à installer : SQLite est intégré ([PostgreSQL ou MySQL](BASE-DE-DONNEES.md) sont possibles).

## Installation rapide

```sh
git clone https://github.com/aurelson101/MD-CMS.git
cd MD-CMS
npm ci --omit=dev
node scripts/install.mjs
```

L'assistant pose quelques questions (type d'hébergement, adresse du blog, votre e-mail) puis, en une fois : crée `.env` avec une clé de chiffrement aléatoire (droits `600`), prépare la base, crée votre compte administrateur, génère le premier site et affiche **la suite précise pour votre type d'hébergement**. Vous pouvez le relancer sans risque : `.env` est complété, jamais écrasé, et un compte existant est conservé.

Sans question (scripts, automatisation) :

```sh
node scripts/install.mjs --mode shared --url https://blog.exemple.fr --email moi@exemple.fr --name "Mon nom" --yes
# options : --db postgres://… | mysql://…   --port 3100   --no-build
```

> **Notez le mot de passe temporaire affiché** (une seule fois) et **sauvegardez `APP_KEY`** (dans `.env`) hors du serveur : sans elle, les secrets chiffrés (double authentification, jetons) sont perdus.

## Hébergement mutualisé

Dans ce mode (`--mode shared`), **une seule application Node sert tout** : pages publiques, administration, API (commentaires, newsletter). Il n'y a rien à configurer côté Apache ou nginx. L'assistant active pour cela `SERVE_STATIC=1` (Node sert le site) et `TRUST_PROXY=1` (l'adresse des visiteurs est lue derrière le proxy de l'hébergeur, indispensable pour les limites anti-abus).

1. **Obtenir le code** sur l'hébergement : `git clone` en SSH, ou envoi d'une archive ZIP par le gestionnaire de fichiers puis décompression, dans un dossier **hors** de `public_html` (par exemple `~/md-cms`).
2. **Terminal** (SSH ou terminal du panneau), avec Node 22 : sur cPanel, activez d'abord l'application (étape 3) puis copiez la commande « Enter the virtual environment » qu'il affiche. Puis : `cd ~/md-cms && npm ci --omit=dev && node scripts/install.mjs`.
3. **Créer l'application Node.js** dans le panneau (cPanel : *Setup Node.js App* ; Plesk : *Node.js*) :
   - version de Node.js : **22 ou plus** (si votre hébergeur n'en propose pas, il ne peut pas faire fonctionner MD-CMS : demandez-lui ou choisissez un VPS) ;
   - mode : *Production* ; racine de l'application : le dossier d'installation ;
   - URL de l'application : votre domaine (racine) ;
   - fichier de démarrage : **`app.cjs`**.
4. **Démarrer** l'application et ouvrez `https://votre-domaine/admin`.
5. **Tâches planifiées** (recommandé) : l'hébergeur arrête les applications inactives, et il n'y a pas de minuteries système. Dans *Tâches cron* du panneau :

   ```
   */5 * * * *  curl -fsS https://votre-domaine/api/health >/dev/null
   5 0 * * *    cd ~/md-cms && node --no-warnings build.mjs
   30 3 * * *   cd ~/md-cms && node --no-warnings scripts/backup.mjs --now
   ```

   La première garde l'application éveillée (envois de newsletter programmés), la deuxième publie les articles programmés, la troisième sauvegarde. Si `node` n'est pas dans le PATH des tâches cron, utilisez son chemin complet (`which node` dans le terminal activé).

**Mise à jour** : `cd ~/md-cms && git pull && npm ci --omit=dev`, puis redémarrez l'application dans le panneau (et `node build.mjs`).

**Ce qui n'est pas disponible en mutualisé** : les fonctions qui pilotent nginx ou le système (pare-feu applicatif **WAF**, **cache et CDN nginx**, adresse d'administration personnalisée au niveau nginx, **fail2ban**, statistiques tirées des journaux nginx). Leurs pages d'administration restent affichées mais sans effet ; la limitation des tentatives de connexion, la double authentification, les passkeys, les sauvegardes chiffrées, la newsletter et les commentaires fonctionnent normalement. Le site est servi sans la CSP générée par nginx (en-têtes de base uniquement).

**Si ça ne démarre pas** : le journal de l'application (panneau → application Node.js → *Logs*, ou `stderr.log`) affiche la raison, par exemple `[db] …` pour la base ou `APP_KEY manquante`. Vérifiez aussi que l'URL de l'application correspond à `SITE_URL` du `.env`, en `https://`.

## Serveur dédié / VPS (nginx et systemd)

Après `node scripts/install.mjs --mode server` (ou en répondant « serveur »), l'assistant **prépare dans `deploy/generated/` tous les fichiers de déploiement** avec votre domaine, votre dossier et votre compte déjà substitués, et affiche les commandes à exécuter. Il remplace les `sed` de l'ancien guide : il vous reste les étapes qui exigent root (ci-dessous), le certificat TLS et fail2ban.

Si vous préférez tout faire à la main, le détail complet suit.

---

# Détail de l'installation sur serveur dédié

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
curl -s https://blog.example.com/api/health          # {"ok":true}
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
