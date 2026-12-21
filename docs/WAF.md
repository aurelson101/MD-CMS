# WAF du blog

Pare-feu applicatif au niveau nginx, piloté depuis **Admin → Sécurité → Pare-feu (WAF)** (administrateur uniquement).

## Fonctionnement
1. L'administration enregistre les réglages (`config/waf.json`) et les listes d'adresses (`data/waf/lists.json`), puis génère `data/waf/waf-http.conf` (variables nginx `map`/`geo`).
2. `md-cms-waf.path` détecte le changement et lance `/usr/local/sbin/blog-waf-apply` (root) : **validation stricte** (grammaire fermée : toute ligne inattendue est rejetée), `nginx -t`, rechargement, restauration automatique en cas d'échec. Résultat dans `data/waf/apply-status.json`.
3. Le vhost inclut `snippets/blog-waf-server.conf` (journal `blog-waf.log` + refus 403/444).
4. `md-cms-waf-events.timer` (chaque minute) résume le journal dans `data/waf/events.json` ; le serveur en déduit le bannissement automatique.

## Modes
`off` (neutre), `detect` (journalise sans bloquer), `block` (403 ou 444). Démarrer en détection quelques jours.

## Règles
Scanners (User-Agent), chemins de scanners, injections SQL/XSS/traversée/RCE/Log4Shell dans l'URL, méthodes HTTP inhabituelles, clients scriptés (optionnel), User-Agent vide (optionnel), sous-chaînes personnalisées (littérales). `/.well-known/acme-challenge/` n'est jamais bloqué. Liste blanche prioritaire sur tout.
Limite : le WAF n'inspecte pas le corps des requêtes ; fail2ban et les protections de l'application restent en place.

## Exceptions et alertes
- **Exceptions** (WAF → Règles) : ignorer une règle (ou toutes les règles d'URL) pour les adresses qui commencent par un chemin. Bouton « Exception » dans l'onglet Événements pour partir d'un événement réel.
- **IPv6** : comptage et bannissement par réseau `/64`.
- **Alertes e-mail** : bannissement automatique ou pic d'événements, au plus une par heure.

## Escalade fail2ban
WAF → Règles → « Escalade vers fail2ban » : une adresse refusée en rafale (par défaut 15 refus en 10 min, uniquement en mode Blocage) est bannie par ufw, 24 h doublées à chaque récidive. Filtre `deploy/fail2ban/filter.d/blog-waf.conf` (installé dans `/etc/fail2ban/filter.d/`), jail générée par `blog-waf-apply` (`/etc/fail2ban/jail.d/blog-waf.local`, mêmes adresses exclues que `blog.local`). Les adresses en liste blanche sont journalisées « allowed » et jamais comptées.

## Robots d'IA et aspirateurs SEO
Trois catégories (désactivées par défaut) : entraînement d'IA, recherche/assistants d'IA, aspirateurs SEO. Les robots refusés sont aussi déclarés `Disallow: /` dans `robots.txt` (jetons `Google-Extended` et `Applebot-Extended` inclus, gérables seulement par robots.txt).

## Urgence
`sudo blog-waf-apply off` neutralise le WAF (réglages conservés). Retour : enregistrer un mode dans l'admin.

## Installation
```
sudo install -m 755 deploy/blog-waf-apply.sh /usr/local/sbin/blog-waf-apply
sudo install -m 644 deploy/blog-waf-server.conf /etc/nginx/snippets/
sudo install -m 644 deploy/md-cms-waf*.{path,service,timer} /etc/systemd/system/
sudo systemctl daemon-reload && sudo /usr/local/sbin/blog-waf-apply
# ajouter dans le server HTTPS du vhost : include /etc/nginx/snippets/blog-waf-server.conf;
sudo systemctl enable --now md-cms-waf.path md-cms-waf-events.timer
```
Pour protéger un autre site : y inclure le même snippet (les variables sont globales).
