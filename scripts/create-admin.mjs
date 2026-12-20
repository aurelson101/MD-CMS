// Crée (ou réinitialise avec --reset) un compte admin. Le mot de passe temporaire est écrit
// dans un fichier 600, jamais affiché. Usage : node scripts/create-admin.mjs <email> <nom> <fichier-sortie> [--reset]
import { writeFileSync, chmodSync } from "node:fs";
import { randomInt } from "node:crypto";
import "../lib/config.mjs";
import { openDb } from "../server/db.mjs";
import { hashPassword } from "../server/auth.mjs";

const [email, name, out, flag] = process.argv.slice(2);
if (!email || !name || !out) { console.error("Usage: create-admin.mjs <email> <nom> <fichier-sortie> [--reset]"); process.exit(2); }
const alphabet = "ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz23456789-_!";
const password = Array.from({ length: 24 }, () => alphabet[randomInt(alphabet.length)]).join("");
const db = await openDb().catch((e) => { console.error(e.message); process.exit(1); });
const existing = await db.prepare("SELECT id FROM users WHERE email = ?").get(email.toLowerCase());
const hash = await hashPassword(password);
if (existing && flag !== "--reset") { console.error("Le compte existe déjà (utiliser --reset)."); await db.close(); process.exit(1); }
if (existing) (await db.prepare("UPDATE users SET pw_hash = ?, must_change = 1, totp_secret = NULL, totp_enabled = 0, totp_last_step = 0, recovery = '[]', failed = 0, locked_until = 0 WHERE id = ?").run(hash, existing.id)), (await db.prepare("DELETE FROM sessions WHERE user_id = ?").run(existing.id));
else await db.prepare("INSERT INTO users (email, name, pw_hash, created_at) VALUES (?, ?, ?, ?)").run(email.toLowerCase(), name, hash, Math.floor(Date.now() / 1000));
writeFileSync(out, `Blog admin\nURL : ${process.env.SITE_URL || "https://blog.example.com"}/admin\nIdentifiant : ${email}\nMot de passe temporaire : ${password}\n\nChangement du mot de passe et activation du MFA obligatoires à la première connexion.\n`, { mode: 0o600 });
try { chmodSync(out, 0o600); } catch { /* Windows */ }
console.log(`Compte ${existing ? "réinitialisé" : "créé"} : ${email}. Identifiants écrits dans ${out}`);
await db.close();   // sans cela, le pool PostgreSQL / MySQL garde le processus ouvert
