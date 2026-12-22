// Sauvegarde quotidienne du blog dans un dépôt Git PRIVÉ (hors du serveur).
//
// Contenu envoyé :
//   posts/, pages/, config/ (sans previews.json), media/, historique des versions, avatars et logo  -> en clair
//   la base de données (commentaires, abonnés, comptes) et data/secrets.json                       -> CHIFFRÉS (AES-256-GCM)
// Jamais envoyés : .env, liens de relecture, clés SSH.
//
// Configuration dans .env (jamais dans une commande) :
//   BACKUP_GIT_REMOTE=git@github.com:utilisateur/depot.git
//   BACKUP_GIT_KEY=/home/mdcms/.ssh/blog_backup_ed25519     clé de déploiement (accès en écriture à ce seul dépôt)
//   BACKUP_PASSPHRASE=…                                    16 caractères minimum ; à conserver AUSSI hors du serveur
// Restauration : voir le fichier LISEZMOI.md généré à la racine du dépôt.
import { execFileSync } from "node:child_process";
import { cpSync, existsSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync, chmodSync } from "node:fs";
import { dumpDatabase } from "../server/dbdump.mjs";
import { randomBytes, scryptSync, createCipheriv, createHash } from "node:crypto";
import { join } from "node:path";
import { tmpdir, homedir } from "node:os";
import { ROOT, DATA } from "../lib/config.mjs";
import { isActive } from "../lib/plugins.mjs";
// Plugin Sauvegardes désactivé (Extensions) : rien n'est créé ni envoyé. --force pour passer outre en ligne de commande.
if (!isActive("backup") && !process.argv.includes("--force")) { console.log("Plugin Sauvegardes désactivé : rien à faire."); process.exit(0); }

const statusFile = join(DATA, "git-backup-status.json");
const writeStatus = (o) => { try { writeFileSync(statusFile, JSON.stringify({ at: new Date().toISOString(), ...o })); } catch { /* statut facultatif */ } };
const fail = (msg) => { console.error("Échec de la sauvegarde Git :", msg); writeStatus({ ok: false, error: String(msg).slice(0, 300) }); process.exit(1); };

const remote = process.env.BACKUP_GIT_REMOTE || "", pass = process.env.BACKUP_PASSPHRASE || "";
const key = process.env.BACKUP_GIT_KEY || join(homedir(), ".ssh", "blog_backup_ed25519");
const isSsh = /^git@[\w.-]+:[\w./-]+$/.test(remote), isLocal = !isSsh && existsSync(remote); // dépôt local : tests uniquement
if (!isSsh && !isLocal) fail("BACKUP_GIT_REMOTE absent ou invalide (attendu : git@github.com:utilisateur/depot.git).");
if (pass.length < 16) fail("BACKUP_PASSPHRASE absente ou trop courte (16 caractères minimum).");

const work = join(DATA, "git-backup"), known = join(DATA, "git-known-hosts");
// Clés d'hôte GitHub publiées (https://docs.github.com/fr/authentication/keeping-your-account-and-data-secure/githubs-ssh-key-fingerprints)
if (!existsSync(known)) writeFileSync(known, "github.com ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAIOMqqnkVzrm0SdG6UOoqKLsabgH5C9okWi0dh2l9GKJl\n", { mode: 0o600 });
const env = { ...process.env, GIT_TERMINAL_PROMPT: "0", GIT_SSH_COMMAND: `ssh -i ${key} -o IdentitiesOnly=yes -o BatchMode=yes -o StrictHostKeyChecking=yes -o UserKnownHostsFile=${known}` };
const git = (...args) => execFileSync("git", args, { cwd: work, env, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] });

// Jusqu'à 3 tentatives (45 s puis 90 s d'attente) : une coupure réseau ou un refus passager de GitHub ne doit pas déclencher d'alerte
for (let attempt = 1; ; attempt++) try {
  if (!existsSync(join(work, ".git"))) {
    mkdirSync(work, { recursive: true, mode: 0o700 });
    execFileSync("git", ["clone", "--quiet", remote, work], { env, stdio: ["ignore", "pipe", "pipe"] });
  } else git("fetch", "--quiet", "origin");
  let hasRemoteMain = true;
  try { git("rev-parse", "--verify", "--quiet", "origin/main"); } catch { hasRemoteMain = false; }
  git("checkout", "--quiet", "-B", "main", ...(hasRemoteMain ? ["origin/main"] : []));

  // Contenu en clair
  for (const d of ["posts", "pages", "config", "media", "history", "avatars", "site-assets", "documentation"]) rmSync(join(work, d), { recursive: true, force: true });
  for (const d of ["posts", "pages", "media"]) if (existsSync(join(ROOT, d))) cpSync(join(ROOT, d), join(work, d), { recursive: true });
  if (existsSync(join(ROOT, "config"))) cpSync(join(ROOT, "config"), join(work, "config"), { recursive: true, filter: (src) => !src.endsWith("previews.json") });
  if (existsSync(join(DATA, "history"))) cpSync(join(DATA, "history"), join(work, "history"), { recursive: true });
  if (existsSync(join(DATA, "avatars"))) cpSync(join(DATA, "avatars"), join(work, "avatars"), { recursive: true });
  // Code du blog (sans secrets : .env, data/ et node_modules ne sont jamais copiés)
  for (const d of ["server", "lib", "admin", "static", "deploy", "scripts", "affiliate", "waf", "edge", "backup", "tests"]) if (existsSync(join(ROOT, d))) cpSync(join(ROOT, d), join(work, "code", d), { recursive: true });
  for (const f of ["build.mjs", "package.json", "package-lock.json"]) if (existsSync(join(ROOT, f))) cpSync(join(ROOT, f), join(work, "code", f));
  for (const doc of ["README.md", "ARCHITECTURE.md", "AFFILIATE.md", "WAF.md", "CACHE-BACKUP.md", "LANGUES-SECURITE.md"]) if (existsSync(join(ROOT, doc))) cpSync(join(ROOT, doc), join(work, doc));
  mkdirSync(join(work, "site-assets"), { recursive: true });
  for (const f of readdirSync(DATA)) if (/^logo(\.[a-z]+)?$/.test(f)) cpSync(join(DATA, f), join(work, "site-assets", f));

  // Contenu chiffré : base de données (copie cohérente) et secrets
  const encrypt = (buf) => { const salt = randomBytes(16), iv = randomBytes(12), c = createCipheriv("aes-256-gcm", scryptSync(pass, salt, 32), iv), body = Buffer.concat([c.update(buf), c.final()]); return Buffer.concat([Buffer.from("BKP1"), salt, iv, c.getAuthTag(), body]); };
  mkdirSync(join(work, "chiffre"), { recursive: true });
  const tmp = join(tmpdir(), `blog-backup-${process.pid}.db`);
  rmSync(tmp, { force: true });
  const dumped = dumpDatabase(tmp);   // SQLite : copie cohérente ; PostgreSQL / MySQL : export SQL
  const dbName = dumped.kind === "sqlite" ? "blog.db" : "blog.sql";
  // Le chiffrement utilise un sel aléatoire : on ne réécrit le fichier que si le contenu a changé (sinon un commit inutile chaque nuit).
  let prev = {}; try { prev = JSON.parse(readFileSync(statusFile, "utf8")).hashes || {}; } catch { /* premier passage */ }
  const hashes = {};
  const put = (name, plainPath) => {
    const buf = readFileSync(plainPath), h = createHash("sha256").update(buf).digest("hex"), out = join(work, "chiffre", name + ".enc");
    hashes[name] = h;
    if (!(prev[name] === h && existsSync(out))) writeFileSync(out, encrypt(buf));
  };
  put(dbName, tmp); rmSync(tmp, { force: true });
  if (existsSync(join(DATA, "secrets.json"))) put("secrets.json", join(DATA, "secrets.json"));
  if (existsSync(join(DATA, "waf", "lists.json"))) put("waf-lists.json", join(DATA, "waf", "lists.json"));   // listes d'adresses du WAF (adresses personnelles : chiffrées)
  for (const f of ["edge-secrets.json", "backup-secrets.json"]) if (existsSync(join(DATA, f))) put(f, join(DATA, f));   // jeton CDN, mot de passe Redis, accès aux destinations de sauvegarde (déjà chiffrés par APP_KEY, re-chiffrés ici)
  if (existsSync(join(DATA, "affiliate-secrets.json"))) put("affiliate-secrets.json", join(DATA, "affiliate-secrets.json"));   // credentials Amazon / IA (déjà chiffrés par APP_KEY, re-chiffrés ici)

  writeFileSync(join(work, "LISEZMOI.md"), `# Sauvegarde du blog

Dépôt privé alimenté chaque nuit par \`scripts/backup-git.mjs\`.

- \`posts/\`, \`pages/\`, \`config/\`, \`media/\`, \`history/\` : contenu du blog, en clair.
- \`chiffre/blog.db.enc\` (SQLite) ou \`chiffre/blog.sql.enc\` (PostgreSQL / MySQL) : base de données (commentaires, abonnés, comptes), chiffrée.
- \`chiffre/secrets.json.enc\` : secrets applicatifs, chiffrés.

## Restauration

1. Cloner ce dépôt, puis copier \`posts\`, \`pages\`, \`config\` et \`media\` à la racine du projet du blog.
2. Déchiffrer la base : \`BACKUP_PASSPHRASE=… node scripts/decrypt-backup.mjs chiffre/blog.db.enc data/blog.db\` (export SQL : \`chiffre/blog.sql.enc\` → \`blog.sql\`, à rejouer avec psql ou mysql)
   (de même pour \`secrets.json.enc\` vers \`data/secrets.json\`).
3. Recréer le fichier \`.env\` (non sauvegardé : conservez-le dans un gestionnaire de mots de passe), puis lancer \`node build.mjs\`.
`);

  git("add", "-A");
  const changed = git("status", "--porcelain").trim();
  if (!changed) { console.log("Rien de nouveau depuis la dernière sauvegarde."); writeStatus({ ok: true, commit: git("rev-parse", "--short", "HEAD").trim(), unchanged: true, hashes }); process.exit(0); }
  const day = new Date().toLocaleDateString("sv-SE", { timeZone: "Europe/Paris" });
  git("-c", "user.name=Blog backup", "-c", "user.email=backup@blog.example.com", "commit", "--quiet", "-m", `Sauvegarde du ${day}`);
  git("push", "--quiet", "origin", "main");
  const commit = git("rev-parse", "--short", "HEAD").trim();
  console.log(`Sauvegarde Git envoyée (${commit}) : ${changed.split("\n").length} fichier(s) modifié(s).`);
  writeStatus({ ok: true, commit, files: changed.split("\n").length, hashes });
  break;
} catch (e) {
  const msg = String(e.stderr || e.message || e).replace(/\s+/g, " ").replace(/(ghp_|github_pat_)\w+/g, "***");
  if (attempt < 3 && /Permission denied|Could not resolve|Connection (?:reset|refused|closed|timed out)|timed out|unable to access|hung up|early EOF|RPC failed|Temporary failure|Network is unreachable/i.test(msg)) {
    console.error(`Tentative ${attempt} échouée (${msg.slice(0, 120)}), nouvelle tentative…`);
    await new Promise((r) => setTimeout(r, 45_000 * attempt));
    continue;
  }
  fail(msg);
}
