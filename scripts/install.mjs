// Assistant d'installation : configuration, base de données, premier administrateur, génération du site.
//   node scripts/install.mjs                       questions guidées
//   node scripts/install.mjs --mode shared --url https://blog.exemple.fr --email moi@exemple.fr --name "Mon nom" --yes
// Modes : shared (hébergement mutualisé, Node sert tout) · server (VPS : nginx + systemd) · local (essai sur votre machine).
// Options : --db <postgres://… | mysql://…>   --port 3100   --no-build   --yes (aucune question)   --help
// Relançable sans risque : un .env existant est complété, jamais écrasé ; un compte existant est conservé.
import { existsSync, readFileSync, writeFileSync, chmodSync, mkdirSync, readdirSync, statSync, rmSync } from "node:fs";
import { join, dirname, relative } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { execFileSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import { createInterface } from "node:readline/promises";
import { userInfo } from "node:os";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const MODES = { shared: "Hébergement mutualisé (cPanel, Plesk, o2switch… « application Node.js »)", server: "Serveur dédié / VPS (nginx + systemd, toutes les fonctions)", local: "Essai sur mon ordinateur" };

// ---------- Utilitaires (exportés pour les tests) ----------
export function parseArgs(argv) {
  const o = { flags: new Set() };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (!a.startsWith("--")) continue;
    const [k, v] = a.slice(2).split("=");
    if (["yes", "no-build", "help", "no-install"].includes(k)) o.flags.add(k); else o[k] = v ?? argv[++i];
  }
  return o;
}
export const validUrl = (u) => { try { const x = new URL(u); return /^https?:$/.test(x.protocol) && !x.pathname.replace(/\/$/, "") && !x.search; } catch { return false; } };
export const validEmail = (e) => /^[^\s@<>]+@[^\s@<>]+\.[^\s@<>]+$/.test(e);

// Ajoute à .env les clés absentes ; ne touche jamais à une valeur déjà renseignée. Renvoie le nouveau texte.
export function mergeEnv(current, wanted) {
  const have = new Map(); for (const l of current.split("\n")) { const m = /^\s*([A-Z0-9_]+)\s*=(.*)$/.exec(l); if (m) have.set(m[1], m[2].trim()); }
  let out = current;
  for (const [k, v] of Object.entries(wanted)) {
    if (v === undefined || v === null) continue;
    if (have.has(k) && have.get(k) !== "" && !/example\.(com|org)/.test(have.get(k)) && !(k === "PORT" && have.get(k) === "3100" && current.includes("blog.example.com"))) continue;   // déjà renseignée (hors valeur d'exemple du modèle) : on respecte
    if (have.has(k)) out = out.replace(new RegExp(`^\\s*${k}\\s*=.*$`, "m"), `${k}=${v}`);
    else if (new RegExp(`^#\\s*${k}\\s*=`, "m").test(out)) out = out.replace(new RegExp(`^#\\s*${k}\\s*=.*$`, "m"), `${k}=${v}`);   // ligne d'exemple commentée
    else out += `${out.endsWith("\n") || !out ? "" : "\n"}${k}=${v}\n`;
  }
  return out;
}

// Copie deploy/ vers deploy/generated/ en remplaçant domaine, dossier et compte système (remplace les « sed » de l'ancien guide).
export function generateDeploy({ root, domain, user }) {
  const src = join(root, "deploy"), dst = join(root, "deploy", "generated"), files = [];
  rmSync(dst, { recursive: true, force: true });
  const walk = (d) => { for (const n of readdirSync(d)) { const p = join(d, n); if (p === dst) continue; if (statSync(p).isDirectory()) walk(p); else files.push(p); } };
  walk(src);
  for (const f of files) {
    const to = join(dst, relative(src, f)); mkdirSync(dirname(to), { recursive: true });
    let t = readFileSync(f, "utf8");
    t = t.replaceAll("blog.example.com", domain).replaceAll("/home/mdcms/md-cms", root).replaceAll("mdcms:mdcms", `${user}:${user}`).replace(/^User=mdcms$/gm, `User=${user}`).replace(/^Group=mdcms$/gm, `Group=${user}`);
    if (user !== "mdcms") t = t.replaceAll("/home/mdcms", dirname(root));
    writeFileSync(to, t, { mode: statSync(f).mode & 0o777 });
  }
  return dst;
}

// ---------- Programme ----------
async function main() {
  const a = parseArgs(process.argv.slice(2)), yes = a.flags.has("yes") || !process.stdin.isTTY;
  if (a.flags.has("help")) { console.log(readFileSync(fileURLToPath(import.meta.url), "utf8").split("\n").slice(0, 8).join("\n").replaceAll("// ", "").replaceAll("//", "")); return; }
  const [maj, min] = process.versions.node.split(".").map(Number);
  if (maj < 22 || (maj === 22 && min < 13)) { console.error(`✘ Node.js 22.13 ou plus est requis (version actuelle : ${process.versions.node}).`); process.exit(1); }
  const rl = yes ? null : createInterface({ input: process.stdin, output: process.stdout });
  const ask = async (q, def = "", ok = () => true, err = "Valeur invalide.") => {
    for (;;) { const r = (yes ? "" : (await rl.question(`${q}${def ? ` [${def}]` : ""} : `)).trim()) || def; if (ok(r)) return r; if (yes) { console.error(`✘ ${q} : ${err}`); process.exit(2); } console.log("  " + err); }
  };
  console.log("\nMD-CMS : installation\n");

  let mode = a.mode;
  if (!MODES[mode]) {
    if (yes) { console.error("✘ --mode shared|server|local est requis en mode non interactif."); process.exit(2); }
    const keys = Object.keys(MODES); keys.forEach((k, i) => console.log(`  ${i + 1}. ${MODES[k]}`));
    mode = keys[Number(await ask("Votre type d'hébergement (1-3)", "1", (x) => /^[123]$/.test(x))) - 1];
  }
  const local = mode === "local", def = local ? "http://localhost:3100" : "";
  const url = (await ask("Adresse du blog (ex. https://blog.exemple.fr)", a.url || def, validUrl, "Adresse invalide (http(s)://domaine, sans chemin).")).replace(/\/$/, "");
  if (!local && !url.startsWith("https://")) console.log("  ⚠ Sans HTTPS, la connexion à l'administration (cookies sécurisés) ne fonctionnera pas.");
  const email = (await ask("E-mail de l'administrateur", a.email || "", validEmail, "E-mail invalide.")).toLowerCase();
  const name = await ask("Votre nom", a.name || "Administrateur", (x) => x.length > 0 && x.length <= 60, "1 à 60 caractères.");
  const port = Number(await ask("Port local", a.port || "3100", (x) => /^\d{2,5}$/.test(x) && x < 65536, "Port invalide."));
  const db = yes ? (a.db || "") : (a.db ?? (await ask("Base de données : laissez vide pour SQLite (recommandé), ou collez postgres://… / mysql://…", "", (x) => !x || /^(postgres(ql)?|mysql|mariadb):\/\//.test(x), "Adresse non reconnue.")));
  rl?.close();

  // 1. Dépendances
  if (!existsSync(join(ROOT, "node_modules", "nodemailer")) && !a.flags.has("no-install")) {
    console.log("• Installation des dépendances (npm ci)…");
    execFileSync("npm", existsSync(join(ROOT, "package-lock.json")) ? ["ci", "--omit=dev"] : ["install", "--omit=dev"], { cwd: ROOT, stdio: "inherit" });
  }
  if (db) {
    const drv = /^postgres/.test(db) ? "pg" : "mysql2";
    if (!existsSync(join(ROOT, "node_modules", drv))) { console.log(`• Installation du pilote ${drv}…`); execFileSync("npm", ["install", "--no-save", "--omit=dev", drv], { cwd: ROOT, stdio: "inherit" }); }
  }

  // 2. .env (complété, jamais écrasé)
  const envFile = join(ROOT, ".env"), fresh = !existsSync(envFile);
  let env = fresh ? readFileSync(join(ROOT, ".env.example"), "utf8") : readFileSync(envFile, "utf8");
  env = mergeEnv(env, {
    APP_KEY: randomBytes(32).toString("hex"), SITE_URL: url, PORT: String(port), ADMIN_NOTIFY: email, DATABASE_URL: db || undefined,
    ...(mode === "shared" ? { SERVE_STATIC: "1", TRUST_PROXY: "1" } : {}), ...(mode === "local" ? { SERVE_STATIC: "1" } : {}),
  });
  if (!fresh) { for (const k of ["SITE_URL", "PORT"]) { const m = new RegExp(`^${k}=(.*)$`, "m").exec(env); if (m && m[1] !== (k === "PORT" ? String(port) : url)) console.log(`  ℹ ${k} déjà défini dans .env (${m[1]}) : conservé.`); } }
  writeFileSync(envFile, env, { mode: 0o600 }); try { chmodSync(envFile, 0o600); } catch { /* Windows */ }
  console.log(`• .env ${fresh ? "créé" : "complété"} (droits 600). Sauvegardez APP_KEY hors du serveur : sans elle, les secrets chiffrés sont perdus.`);

  // 3. Base + administrateur
  const out = join(ROOT, `.admin-initial-${process.pid}.txt`);
  try {
    execFileSync(process.execPath, ["--no-warnings", join(ROOT, "scripts", "create-admin.mjs"), email, name, out], { cwd: ROOT, stdio: ["ignore", "pipe", "pipe"] });
    const pw = /Mot de passe temporaire : (\S+)/.exec(readFileSync(out, "utf8"))?.[1];
    console.log(`• Compte administrateur créé : ${email}\n    Mot de passe temporaire (affiché une seule fois) : ${pw}\n    Il sera à changer à la première connexion, avec activation de la double authentification.`);
  } catch (e) {
    const msg = String(e.stderr || e.message);
    if (/existe déjà/.test(msg)) console.log(`• Le compte ${email} existe déjà : conservé (pour le réinitialiser : node scripts/create-admin.mjs ${email} "${name}" fichier.txt --reset).`);
    else { console.error("✘ Création du compte impossible :\n" + msg.trim()); process.exit(1); }
  } finally { rmSync(out, { force: true }); }

  // 4. Premier site
  if (!a.flags.has("no-build")) {
    console.log("• Génération du site…");
    try { execFileSync(process.execPath, ["--no-warnings", join(ROOT, "build.mjs")], { cwd: ROOT, stdio: "inherit" }); }
    catch { console.error("✘ La génération a échoué (voir ci-dessus). L'installation est enregistrée ; corrigez puis relancez : node build.mjs"); process.exit(1); }
  }

  // 5. Suite, selon le mode
  const host = new URL(url).hostname;
  console.log("\n✔ Installation terminée.\n");
  if (mode === "local") console.log(`Démarrez : node --no-warnings server/server.mjs\nPuis ouvrez ${url}/admin (le blog est servi sur ${url}/).`);
  if (mode === "shared") console.log(`Dernière étape, dans le panneau de votre hébergeur :
  1. « Configurer une application Node.js » (cPanel : Setup Node.js App ; Plesk : Node.js) → Créer
     • Version de Node.js : 22 ou plus      • Mode : Production
     • Racine de l'application : ${ROOT}
     • URL de l'application : ${host} (la racine du domaine)
     • Fichier de démarrage : app.cjs
  2. Démarrer (ou redémarrer) l'application, puis ouvrez ${url}/admin.
  Le blog entier (pages publiques, administration, commentaires) est servi par cette seule application : aucune configuration Apache ou nginx.
  Limites du mutualisé : voir docs/INSTALLATION.md (tâches planifiées, WAF et cache nginx indisponibles).`);
  if (mode === "server") {
    const user = userInfo().username, gen = generateDeploy({ root: ROOT, domain: host, user }), rel = relative(ROOT, gen);
    console.log(`Fichiers de déploiement prêts pour ${host} (compte « ${user} », dossier ${ROOT}) : ${rel}/
Installez-les avec ces commandes (droits root), détaillées dans docs/INSTALLATION.md :

  for s in admin csp edge waf; do sudo install -m 755 ${rel}/blog-$s-apply.sh /usr/local/sbin/blog-$s-apply; done
  sudo install -m 644 ${rel}/blog-rate-limit.conf /etc/nginx/conf.d/
  sudo install -m 644 ${rel}/blog-headers.conf ${rel}/blog-proxy.conf ${rel}/blog-waf-server.conf /etc/nginx/snippets/
  sudo install -m 644 ${rel}/md-cms.nginx /etc/nginx/sites-available/md-cms && sudo ln -sf /etc/nginx/sites-available/md-cms /etc/nginx/sites-enabled/md-cms
  sudo install -m 644 ${rel}/md-cms*.service ${rel}/md-cms*.timer ${rel}/md-cms*.path /etc/systemd/system/
  sudo systemctl daemon-reload && sudo systemctl enable --now md-cms md-cms-rebuild.timer md-cms-backup.timer

Puis le certificat TLS (certbot) et fail2ban : étapes 6 et 8 de docs/INSTALLATION.md.`);
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) main().catch((e) => { console.error("✘", e.message); process.exit(1); });
