// Sauvegarde quotidienne : jeu local (base SQLite cohérente + contenu + secrets + manifeste d'empreintes), contrôles d'intégrité,
// puis envoi chiffré vers les destinations activées dans l'administration (Sauvegardes). Rétention réglable (locale et par destination).
// Le fichier .env (APP_KEY, SMTP) n'est PAS inclus : conservez-le dans votre gestionnaire de mots de passe.
// Usage : node scripts/backup.mjs [--now] [--only=<id destination>]
import { runAll } from "../backup/run.mjs";
import { isActive } from "../lib/plugins.mjs";
// Plugin Sauvegardes désactivé (Extensions) : rien n'est créé ni envoyé. --force pour passer outre en ligne de commande.
if (!isActive("backup") && !process.argv.includes("--force")) { console.log("Plugin Sauvegardes désactivé : rien à faire."); process.exit(0); }
const only = (process.argv.find((a) => a.startsWith("--only=")) || "").slice(7);
const r = await runAll({ only, force: process.argv.includes("--now") });
if (!r.ok) console.error("Sauvegarde en échec :", r.error || r.msg || JSON.stringify(Object.entries(r.targets || {}).filter(([, v]) => !v.ok)));
else console.log(`Sauvegarde ${r.set} : ${r.files?.length} fichier(s), ${Math.round((r.bytes || 0) / 1e6)} Mo, ${Object.keys(r.targets).length} destination(s).`);
process.exit(r.ok ? 0 : 1);
