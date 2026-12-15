# Politique de sécurité

## Signaler une vulnérabilité

Merci de **ne pas ouvrir d'issue publique** pour une faille de sécurité.

Utilisez le signalement privé de GitHub : onglet **Security → Report a vulnerability** de ce dépôt. Indiquez :

- la version ou le commit concerné ;
- les étapes pour reproduire ;
- l'impact estimé ;
- si possible, une proposition de correctif.

Vous recevrez un accusé de réception sous 7 jours. Le correctif est publié avant toute divulgation, et vous serez cité si vous le souhaitez.

## Périmètre

Sont concernés le code de ce dépôt (générateur, serveur d'administration, API publiques) et les fichiers de déploiement de `deploy/` : nginx, systemd, scripts root.

Ne sont pas concernés :

- une installation particulière de MD-CMS : contactez son administrateur ;
- les services tiers (reCAPTCHA, AdSense, CDN) ;
- les attaques par déni de service volumétrique.

## Versions prises en charge

Seule la dernière version de la branche `main` reçoit des correctifs de sécurité.
