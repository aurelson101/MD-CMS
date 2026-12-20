# Configuration

MD-CMS se configure à deux endroits :

- **`.env`** : les secrets et ce qui dépend du serveur. Ce fichier est lu au démarrage et n'est jamais versionné.
- **L'administration** : tout le reste (apparence, commentaires, newsletter, sécurité, WAF, cache, sauvegardes). Ces réglages sont enregistrés dans `config/*.json` ou chiffrés dans `data/`.

## Fichier `.env`

Partez de [`.env.example`](../.env.example), avec les droits `600`. En production, systemd le charge via `EnvironmentFile`.

> systemd ne retire pas les commentaires en fin de ligne : écrivez **une variable par ligne, sans commentaire derrière la valeur**.

### Indispensable

| Variable | Rôle |
| --- | --- |
| `APP_KEY` | 64 caractères hexadécimaux (`openssl rand -hex 32`). Chiffre les secrets au repos : secrets TOTP, jeton SMTP, clés d'API. **Ne jamais la perdre ni la changer** ; gardez-en une copie hors du serveur. |
| `SITE_URL` | URL publique, sans barre finale. Elle sert aux liens des e-mails, au contrôle d'origine et de RP ID pour les passkeys. |
| `PORT` | Port local du serveur d'administration (3100 par défaut). |
| `DATA_DIR` | Dossier des données (par défaut `./data`). |
| `SERVE_STATIC` | `1` : Node sert aussi le site public (`dist/`) : hébergement mutualisé ou petit serveur sans nginx. Laisser vide derrière nginx. |
| `TRUST_PROXY` | `1` : l'adresse du visiteur vient du dernier élément de `X-Forwarded-For` (proxy d'un hébergeur). À ne jamais activer si le serveur est joignable sans proxy : l'en-tête serait falsifiable. |
| `HOST` | Adresse d'écoute (`127.0.0.1` par défaut). |
| `DATABASE_URL` | *Facultatif.* Vide : base SQLite `DATA_DIR/blog.db`. Sinon `postgres://…` ou `mysql://…` (pilote `pg` ou `mysql2` à installer) : voir [BASE-DE-DONNEES.md](BASE-DE-DONNEES.md). `DB_POOL_MAX` règle le nombre de connexions (10 par défaut). |

### E-mails

| Variable | Rôle |
| --- | --- |
| `SMTP_HOST`, `SMTP_PORT`, `SMTP_USER` | Serveur d'envoi. STARTTLS obligatoire (port 587) et certificat vérifié. |
| `SMTP_TOKEN` | Mot de passe d'application. Enregistrez-le avec `node scripts/set-smtp-token.mjs` (saisie masquée) plutôt qu'à la main. |
| `ADMIN_NOTIFY` | Destinataire des alertes : commentaires à modérer, santé du serveur, sauvegardes, WAF. |

Sans SMTP, le blog fonctionne, mais aucun e-mail ne part : ni la réinitialisation de mot de passe, ni la newsletter, ni les alertes. Pour être délivrés, les e-mails exigent des enregistrements **SPF, DKIM et DMARC** pour le domaine de `SMTP_USER` ; la page **Système** les contrôle.

### Sauvegardes

| Variable | Rôle |
| --- | --- |
| `BACKUP_GIT_REMOTE`, `BACKUP_GIT_KEY`, `BACKUP_PASSPHRASE` | Sauvegarde nocturne dans un dépôt Git **privé** : contenu en clair, base et secrets chiffrés (AES-256-GCM). |
| `BACKUP_REMOTE`, `BACKUP_SSH_KEY` | Sauvegarde hors site par SSH. |

La mise en place et la restauration sont décrites dans [CACHE-BACKUP.md](CACHE-BACKUP.md).

### Facultatif

| Variable | Rôle |
| --- | --- |
| `MISTRAL_API_KEY`, `MISTRAL_MODEL` | Traduction anglaise assistée depuis l'éditeur. |
| `INDEXNOW` | `0` désactive la notification IndexNow à la publication. |
| `STATS_LOG` | Journal d'accès nginx lu pour les statistiques. |
| `AFFILIATE_*`, `AMAZON_*` | Moteur d'affiliation, désactivé par défaut (voir [AFFILIATE.md](AFFILIATE.md)). |

## Réglages de l'administration

| Rubrique | Contenu |
| --- | --- |
| **Réglages** | Titre, description, auteur, couleur d'accent, liens sociaux, pagination, bandeau d'annonce, mode maintenance, redirections, glossaire. |
| **Menu**, **Widgets** | Navigation et barres latérales (récents, archives, tags, newsletter, texte…). |
| **Commentaires** | Modération, fermeture après N jours, mots bannis, approbation automatique, reCAPTCHA v3. |
| **Newsletter**, **E-mails** | Abonnés, envois, modèles et couleurs des e-mails. |
| **Utilisateurs** | Invitations et rôles : administrateur, éditeur, modérateur. |
| **Sécurité** | Adresse d'administration personnalisée, liste blanche d'IP, passkeys. |
| **WAF** | Pare-feu applicatif nginx (voir [WAF.md](WAF.md)). |
| **Cache et CDN**, **Sauvegardes** | Voir [CACHE-BACKUP.md](CACHE-BACKUP.md). |
| **Langues** | Traduction de l'interface publique (voir [LANGUES-SECURITE.md](LANGUES-SECURITE.md)). |

reCAPTCHA et la publicité AdSense sont **désactivés par défaut**. Une fois activés, ils ne se chargent qu'après le consentement du visiteur, et la CSP publique s'élargit automatiquement à leurs domaines (script `blog-csp-apply`).

Pensez à adapter les pages `pages/mentions-legales.md` et `pages/confidentialite.md`. Ce sont des **modèles** : complétez les éléments entre crochets.
