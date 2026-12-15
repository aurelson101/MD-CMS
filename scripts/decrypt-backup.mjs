// Déchiffre une sauvegarde produite par backup-offsite.mjs : node scripts/decrypt-backup.mjs entrée.enc sortie
import { readFileSync, writeFileSync, chmodSync } from "node:fs";
import { scryptSync, createDecipheriv } from "node:crypto";
const [inp, outp] = process.argv.slice(2), pass = process.env.BACKUP_PASSPHRASE || "";
if (!inp || !outp || !pass) { console.error("Usage : BACKUP_PASSPHRASE=… node scripts/decrypt-backup.mjs entrée.enc sortie"); process.exit(2); }
const b = readFileSync(inp);
if (b.subarray(0, 4).toString() !== "BKP1") { console.error("Format inconnu."); process.exit(1); }
const salt = b.subarray(4, 20), iv = b.subarray(20, 32), tag = b.subarray(32, 48), d = createDecipheriv("aes-256-gcm", scryptSync(pass, salt, 32), iv);
d.setAuthTag(tag);
try { writeFileSync(outp, Buffer.concat([d.update(b.subarray(48)), d.final()]), { mode: 0o600 }); chmodSync(outp, 0o600); console.log("Déchiffré :", outp); }
catch { console.error("Échec : phrase de chiffrement incorrecte ou fichier altéré."); process.exit(1); }
