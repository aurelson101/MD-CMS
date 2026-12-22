// Copie chiffrée des sauvegardes vers un autre serveur (le chiffrement se fait ici, avant l'envoi).
// Configuration (dans .env, jamais dans une commande) :
//   BACKUP_REMOTE=utilisateur@serveur:/chemin/sauvegardes     destination (SSH, clé sans mot de passe)
//   BACKUP_SSH_KEY=/home/mdcms/.ssh/backup_ed25519               clé SSH dédiée (facultatif)
//   BACKUP_PASSPHRASE=…                                         phrase de chiffrement (à conserver aussi hors du serveur !)
// Restauration : node scripts/decrypt-backup.mjs fichier.enc fichier-sortie  (avec la même phrase dans BACKUP_PASSPHRASE)
import { readdirSync, readFileSync, writeFileSync, mkdirSync, rmSync, statSync, chmodSync } from "node:fs";
import { execFileSync } from "node:child_process";
import { randomBytes, scryptSync, createCipheriv } from "node:crypto";
import { join } from "node:path";
import { DATA } from "../lib/config.mjs";
import { isActive } from "../lib/plugins.mjs";
// Plugin Sauvegardes désactivé (Extensions) : rien n'est créé ni envoyé. --force pour passer outre en ligne de commande.
if (!isActive("backup") && !process.argv.includes("--force")) { console.log("Plugin Sauvegardes désactivé : rien à faire."); process.exit(0); }

const remote = process.env.BACKUP_REMOTE || "", pass = process.env.BACKUP_PASSPHRASE || "";
if (!/^[\w.-]+@[\w.-]+:\/[\w./-]+$/.test(remote)) { console.error("BACKUP_REMOTE absent ou invalide (attendu : utilisateur@serveur:/chemin)."); process.exit(2); }
if (pass.length < 16) { console.error("BACKUP_PASSPHRASE absente ou trop courte (16 caractères minimum)."); process.exit(2); }
const dir = join(DATA, "backups"), out = join(DATA, "backups-enc");
mkdirSync(out, { recursive: true, mode: 0o700 });
const latest = readdirSync(dir).filter((f) => /^(blog|content)-\d{4}-\d{2}-\d{2}\.(db|tar\.gz)$/.test(f)).sort().slice(-2);
if (!latest.length) { console.error("Aucune sauvegarde à copier."); process.exit(1); }
for (const f of latest) {
  const salt = randomBytes(16), iv = randomBytes(12), key = scryptSync(pass, salt, 32);
  const c = createCipheriv("aes-256-gcm", key, iv), body = Buffer.concat([c.update(readFileSync(join(dir, f))), c.final()]);
  const file = join(out, f + ".enc");
  writeFileSync(file, Buffer.concat([Buffer.from("BKP1"), salt, iv, c.getAuthTag(), body]), { mode: 0o600 }); chmodSync(file, 0o600);
}
const ssh = `ssh -o BatchMode=yes -o StrictHostKeyChecking=yes${process.env.BACKUP_SSH_KEY ? ` -i ${process.env.BACKUP_SSH_KEY}` : ""}`;
execFileSync("rsync", ["-a", "--chmod=F600", "-e", ssh, ...readdirSync(out).map((f) => join(out, f)), remote + "/"], { stdio: "inherit" });
for (const f of readdirSync(out)) if (Date.now() - statSync(join(out, f)).mtimeMs > 3 * 86400_000) rmSync(join(out, f));
console.log(`Copie chiffrée envoyée : ${latest.length} fichier(s) vers ${remote.split(":")[0]}`);
