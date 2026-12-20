// Fichier de démarrage pour les hébergements « application Node.js » (cPanel, Plesk, o2switch, Passenger…).
// Indiquez ce fichier comme « fichier de démarrage » : il charge le serveur (module ES) sans rien configurer d'autre.
// La configuration vient de .env (créé par `node scripts/install.mjs`).
import("./server/server.mjs").catch((e) => { console.error(e); process.exit(1); });
