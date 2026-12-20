# Politique de sécurité

## Signaler une vulnérabilité

Merci de **ne pas ouvrir d'issue publique** pour une faille de sécurité.

Utilisez le signalement privé de GitHub : onglet **Security → Report a vulnerability** de ce dépôt. Indiquez :

- la version ou le commit concerné ;
- les étapes pour reproduire ;
- l'impact estimé ;
- si possible, une proposition de correctif.

Vous recevrez un accusé de réception sous 7 jours. Le correctif est publié avant toute divulgation, et vous serez cité si vous le souhaitez.

## Mesures en place

Résumé ; le détail est dans [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md#5-sécurité).

- Authentification : scrypt, TOTP obligatoire (anti-rejeu atomique), passkeys avec vérification utilisateur, sessions `__Host-` `SameSite=Strict`, CSRF et `Sec-Fetch-Site`.
- Entrées non fiables : Markdown sans HTML, URL filtrées, images vérifiées par leurs octets et réencodées, ZIP borné (entrées, taille, CRC), import d'images protégé du SSRF au moment de la connexion.
- Processus : unités systemd sans privilège, système de fichiers en lecture seule, réseau restreint ; scripts root à grammaire fermée ; secrets chiffrés au repos (AES-256-GCM).
- Chaîne : trois dépendances en versions exactes, `npm audit` et tests sur trois moteurs de base de données à chaque push, Dependabot.

## Périmètre

Sont concernés le code de ce dépôt (générateur, serveur d'administration, API publiques) et les fichiers de déploiement de `deploy/` : nginx, systemd, scripts root.

Ne sont pas concernés :

- une installation particulière de MD-CMS : contactez son administrateur ;
- les services tiers (reCAPTCHA, AdSense, CDN) ;
- les attaques par déni de service volumétrique ;
- la sécurité de votre serveur de base de données (PostgreSQL, MySQL) : compte dédié aux droits limités, connexion TLS hors machine locale, voir [docs/BASE-DE-DONNEES.md](docs/BASE-DE-DONNEES.md).

## Versions prises en charge

Seule la dernière version de la branche `main` reçoit des correctifs de sécurité.
