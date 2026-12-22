// Déchiffre une sauvegarde produite par le moteur de sauvegarde : BACKUP_PASSPHRASE=… node scripts/decrypt-backup.mjs entrée.enc sortie
// Lecture par blocs : fonctionne quelle que soit la taille du fichier. N'a besoin que de Node (utilisable seul, après un sinistre).
import { decryptTo } from "../backup/crypto.mjs";
const [inp, outp] = process.argv.slice(2), pass = process.env.BACKUP_PASSPHRASE || "";
if (!inp || !outp || !pass) { console.error("Usage : BACKUP_PASSPHRASE=… node scripts/decrypt-backup.mjs entrée.enc sortie"); process.exit(2); }
try { decryptTo(inp, outp, pass); console.log("Déchiffré :", outp); }
catch (e) { console.error("Échec :", e.message); process.exit(1); }
