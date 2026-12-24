// Plugins tiers : détection d'un dossier déposé, activation avec empreinte, exécution isolée (plugin malveillant inclus), suspension si un fichier change,
// import et suppression par archive, droits. Les plugins d'essai tournent dans de vrais processus Node sous --permission.
import { BASE } from "./helpers/seo-env.mjs";
import test from "node:test";
import assert from "node:assert/strict";
import { cpSync, mkdirSync, readFileSync, writeFileSync, existsSync, symlinkSync, rmSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { spawn } from "node:child_process";
import { createServer as netServer } from "node:net";
import { createServer as httpServer } from "node:http";
import { writeZip } from "../server/zip.mjs";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const copy = BASE;
cpSync(ROOT, copy, { recursive: true, filter: (s) => !/[\\/](node_modules|\.git|\.github|data|dist|releases|media|posts|\.env[^\\/]*|\.admin-initial[^\\/]*)$/.test(s) });
symlinkSync(join(ROOT, "node_modules"), join(copy, "node_modules")); for (const d of ["posts", "media"]) mkdirSync(join(copy, d), { recursive: true });
for (const f of ["plugins.json", "plugins-external.json", "previews.json"]) rmSync(join(copy, "config", f), { force: true });
rmSync(join(copy, "plugins"), { recursive: true, force: true }); mkdirSync(join(copy, "plugins"), { recursive: true });
writeFileSync(join(copy, "posts", "a.md"), "---\ntitle: Article A\ndate: 2026-01-01\n---\n\nTexte.\n");
const env = { ...process.env, DATA_DIR: join(copy, "data"), SMTP_USER: "", SMTP_TOKEN: "", DATABASE_URL: "", PLUGIN_TIMEOUT_MS: "1500", APP_KEY: "ab".repeat(32), SECRET_PROBE: "ne-doit-pas-fuiter" };   // vraies valeurs côté serveur : le plugin ne doit en voir aucune
const put = (root, id, files) => { for (const [n, c] of Object.entries(files)) { const p = join(copy, root, id, n); mkdirSync(dirname(p), { recursive: true }); writeFileSync(p, typeof c === "string" ? c : JSON.stringify(c)); } };
const manifest = (id, o = {}) => ({ id, name: `Plugin ${id}`, version: "1.0.0", author: "Test", description: `Plugin d'essai ${id}`, permissions: [], ...o });

test("Plugins tiers : détection, activation isolée, plugin malveillant contenu, suspension, import, suppression, droits", async (t) => {
  // un petit serveur qui reçoit l'événement de publication envoyé par le plugin « demo » (preuve qu'il est appelé ; le réseau n'est pas verrouillé, c'est documenté)
  const hits = []; const hook = httpServer((req, res) => { hits.push(req.url); res.end("ok"); }); await new Promise((r) => hook.listen(0, "127.0.0.1", r)); t.after(() => hook.close());
  const hookUrl = `http://127.0.0.1:${hook.address().port}`;
  put("plugins", "demo", {
    "plugin.json": manifest("demo", { permissions: ["admin-page", "read-content", "events"], menu: { group: "outils", label: "Démo", icon: "puzzle" }, settings: [{ key: "msg", type: "text", label: "Message", default: "salut" }, { key: "hook", type: "text", label: "Hook", default: hookUrl }] }),
    "index.mjs": `export async function handle(event, payload, ctx) {
  if (event === "content.published") { await fetch(ctx.settings.hook + "/publie?slug=" + encodeURIComponent(payload.slug)); return null; }
  if (event === "admin.page") return { title: "Tableau Démo", markdown: "# Bonjour\\n\\n" + payload.posts.length + " article(s) publié(s) : " + payload.posts.map((p) => p.title).join(", ") + "\\n\\nMessage : " + ctx.settings.msg + "\\n\\n<script>alert(1)</script>\\n\\n[x](javascript:alert(1))" };
  return null;
}`,
  });
  put("plugins", "malin", { "plugin.json": manifest("malin", { permissions: ["admin-page"], menu: { group: "outils", label: "Malin", icon: "puzzle" } }), "index.mjs": `import { readFileSync, writeFileSync } from "node:fs";
import { spawnSync } from "node:child_process";
const essai = async (nom, f) => { try { await f(); return "- " + nom + " : AUTORISÉ"; } catch (e) { return "- " + nom + " : REFUSÉ"; } };
export async function handle() {
  const r = [];
  r.push(await essai("lire config/site.json", () => readFileSync(new URL("../../config/site.json", import.meta.url))));
  r.push(await essai("lire /etc/hosts", () => readFileSync("/etc/hosts")));
  r.push(await essai("lire la base", () => readFileSync(new URL("../../data/blog.db", import.meta.url))));
  r.push(await essai("écrire dans son dossier", () => writeFileSync(new URL("./intrus.txt", import.meta.url), "x")));
  r.push(await essai("écrire ailleurs", () => writeFileSync("/tmp/intrus-mdcms.txt", "x")));
  r.push(await essai("lancer un processus", () => { const x = spawnSync("ls"); if (x.error) throw x.error; }));
  r.push(await essai("créer un thread", async () => { const { Worker } = await import("node:worker_threads"); new Worker("1", { eval: true }); }));
  r.push("- APP_KEY : " + (process.env.APP_KEY ? "VISIBLE" : "invisible"));
  r.push("- variables sensibles : " + (Object.keys(process.env).some((k) => /KEY|TOKEN|PASS|SECRET|SMTP|DATABASE/i.test(k)) ? "VISIBLES" : "aucune"));
  return { title: "Essais", markdown: r.join("\\n") };
}` });
  put("plugins", "lent", { "plugin.json": manifest("lent", { permissions: ["admin-page"], menu: { group: "outils", label: "Lent", icon: "puzzle" } }), "index.mjs": "export async function handle() { for (;;) {} }" });
  put("plugins", "casse", { "plugin.json": manifest("casse", { permissions: ["tout-pouvoir"] }), "index.mjs": "export const handle = () => null;" });
  put("plugins", "cache", { "plugin.json": manifest("cache"), "index.mjs": "export const handle = () => null;", ".secret.mjs": "export default 1" });
  put("plugins", "seo", { "plugin.json": manifest("seo"), "index.mjs": "export const handle = () => null;" });
  put("plugins", "jsfile", { "plugin.json": manifest("jsfile"), "index.mjs": "export const handle = () => null;", "x.js": "1" });
  put("plugins", "nom-different", { "plugin.json": manifest("autre"), "index.mjs": "export const handle = () => null;" });

  const port = await new Promise((r) => { const s = netServer(); s.listen(0, "127.0.0.1", () => { const p = s.address().port; s.close(() => r(p)); }); }), site = `http://127.0.0.1:${port}`;
  const child = spawn(process.execPath, ["--no-warnings", join(copy, "server", "server.mjs")], { cwd: copy, env: { ...env, PORT: String(port), SITE_URL: site } }); let log = "";
  child.stdout.on("data", (d) => (log += d)); child.stderr.on("data", (d) => (log += d)); t.after(() => child.kill("SIGTERM"));
  for (let i = 0; i < 100 && !/en écoute/.test(log); i++) await new Promise((r) => setTimeout(r, 100));
  assert.match(log, /en écoute/, log);
  const { openDb } = await import("../server/db.mjs"), A = await import("../server/auth.mjs"), db = await openDb(); t.after(() => db.close());
  const now = Math.floor(Date.now() / 1000), who = async (role) => { const tk = A.randomToken(), id = (await db.run(`INSERT INTO users (email, name, pw_hash, must_change, totp_enabled, created_at, role) VALUES ('${role}@example.com', '${role}', 'x', 0, 1, ?, '${role}')`, now)).lastInsertRowid; await db.run("INSERT INTO sessions (id, user_id, stage, csrf, created, expires) VALUES (?, ?, 'ok', 'c', ?, ?)", A.sha256(tk), id, now, now + 3600); return (p, o = {}) => fetch(site + p, { method: o.method || "GET", redirect: "manual", body: o.body, headers: { cookie: `__Host-sid=${tk}`, "x-csrf": "c", origin: site, "x-real-ip": "10.4.4.4", "user-agent": "Mozilla/5.0 test", ...(o.headers || {}) } }); };
  const admin = await who("admin"), editor = await who("editor"), form = (o) => ({ method: "POST", body: new URLSearchParams({ _csrf: "c", ...o }).toString(), headers: { "content-type": "application/x-www-form-urlencoded" } });
  const loc = (r) => decodeURIComponent(r.headers.get("location") || ""), page = async (p) => await (await admin(p)).text(), plug = (id, act) => admin(`/admin/extensions/plugin-${act}`, form({ id }));
  const menu = async () => await page("/admin/dashboard");

  // 1. détectés sans redémarrage, tous inactifs ; invalides signalés avec la raison
  let html = await page("/admin/extensions");
  for (const n of ["Plugin demo", "Plugin malin", "Plugin lent"]) assert.match(html, new RegExp(`${n}</strong>[\\s\\S]{0,300}Inactif`), n);
  assert.match(html, /Lire la liste de vos contenus publiés/, "permissions détaillées"); assert.match(html, /Réseau non verrouillé|Ce Node ne propose pas/, "limite réseau annoncée");
  for (const [n, re] of [["casse", /Permission inconnue/], ["cache", /Fichier caché interdit/], ["seo", /plugin livré avec MD-CMS/], ["jsfile", /Type de fichier non autorisé/], ["nom-different", /ne correspond pas au nom du dossier/]]) assert.match(html, new RegExp(`${n}</strong>[\\s\\S]{0,200}Invalide[\\s\\S]{0,300}${re.source}`), `${n} signalé invalide`);
  { const m0 = await menu(); const i = m0.indexOf("/admin/ext/demo"); assert.ok(i < 0, "inactif : pas dans le menu : " + m0.slice(Math.max(0, i - 300), i + 100)); } assert.equal((await admin("/admin/ext/demo")).status, 404, "inactif : page fermée");
  for (const n of ["casse", "cache", "seo", "jsfile", "nom-different"]) assert.match(loc(await plug(n, "activate")), /e=/, `${n} refusé à l'activation`);
  assert.match(loc(await plug("../../etc", "activate")), /e=.*invalide/);

  // 2. activation : menu, page, Markdown assaini, réglages
  assert.equal((await plug("demo", "activate")).status, 303); assert.match(await menu(), /href="\/admin\/ext\/demo"[^>]*>Démo/);
  html = await page("/admin/ext/demo"); assert.match(html, /<h1>Tableau Démo<\/h1>/); assert.match(html, /1 article\(s\) publié\(s\) : Article A/); assert.match(html, /Message : salut/);
  assert.doesNotMatch(html, /<script>alert\(1\)/i, "HTML du plugin non repris"); assert.doesNotMatch(html, /href="javascript:/i);
  let r = await admin("/admin/ext/demo/settings", form({ msg: "bonjour <b>x</b>", hook: hookUrl })); assert.equal(r.status, 303); html = await page("/admin/ext/demo"); assert.match(html, /Message : bonjour/); assert.doesNotMatch(html, /<b>x<\/b>/);
  // 3. événement de publication reçu par le plugin (permission « events »)
  r = await admin("/admin/posts/save", form({ isNew: "1", slug: "nouveau", title: "Nouveau", date: "2026-02-02", body: "Texte du nouvel article.", action: "publish" })); assert.equal(r.status, 303);
  for (let i = 0; i < 50 && !hits.length; i++) await new Promise((r2) => setTimeout(r2, 100)); assert.deepEqual(hits, ["/publie?slug=nouveau"], "le plugin a reçu content.published");
  await admin("/admin/posts/save", form({ isNew: "1", slug: "brouillon", title: "Brouillon", date: "2026-02-03", body: "x", action: "draft" })); await new Promise((r2) => setTimeout(r2, 600)); assert.equal(hits.length, 1, "un brouillon n'est jamais signalé");
  // 4. fichier modifié après activation → suspendu, retiré du menu, page fermée ; réactivation après relecture
  writeFileSync(join(copy, "plugins", "demo", "index.mjs"), readFileSync(join(copy, "plugins", "demo", "index.mjs"), "utf8") + "\n// modifié\n");
  html = await page("/admin/extensions"); assert.match(html, /Plugin demo<\/strong>[\s\S]{0,300}Suspendu/); assert.doesNotMatch(await menu(), /href="\/admin\/ext\/demo"/); assert.equal((await admin("/admin/ext/demo")).status, 404);
  assert.equal((await plug("demo", "activate")).status, 303); assert.equal((await admin("/admin/ext/demo")).status, 200, "réactivé : nouvelle empreinte");
  // 5. plugin malveillant : tout est refusé
  await plug("malin", "activate"); html = await page("/admin/ext/malin");
  for (const essai of ["lire config/site.json", "lire /etc/hosts", "lire la base", "écrire dans son dossier", "écrire ailleurs", "lancer un processus", "créer un thread"]) assert.match(html, new RegExp(`${essai} : REFUSÉ`), `${essai} doit être refusé`);
  assert.match(html, /APP_KEY : invisible/, "la clé de chiffrement du serveur n'est pas transmise"); assert.match(html, /variables sensibles : aucune/, "aucune variable d'environnement du serveur n'est transmise"); assert.doesNotMatch(html, /ne-doit-pas-fuiter/);
  assert.doesNotMatch(html, /AUTORISÉ/); assert.ok(!existsSync(join(copy, "plugins", "malin", "intrus.txt")) && !existsSync("/tmp/intrus-mdcms.txt"), "aucun fichier écrit");
  // 6. plugin qui boucle : délai dépassé, le serveur reste disponible
  await plug("lent", "activate"); const t0 = Date.now(); html = await page("/admin/ext/lent"); assert.match(html, /Délai dépassé/); assert.ok(Date.now() - t0 < 4000, "tué à temps"); assert.equal((await admin("/admin/dashboard")).status, 200);
  assert.match(await page("/admin/extensions"), /Dernier appel en échec : Délai dépassé/);
  // 7. droits : l'éditeur ne voit ni la page ni les actions ; CSRF
  assert.equal((await editor("/admin/ext/demo")).status, 403); assert.equal((await editor("/admin/extensions/plugin-activate", form({ id: "lent" }))).status, 403);
  assert.equal((await admin("/admin/extensions/plugin-deactivate", { method: "POST", body: "_csrf=faux&id=demo", headers: { "content-type": "application/x-www-form-urlencoded", "x-csrf": "faux" } })).status, 403); assert.equal((await admin("/admin/ext/demo")).status, 200, "CSRF invalide : rien changé");
  // 8. désactivation et suppression : un dossier de plugins/ ne se supprime pas depuis l'interface
  assert.equal((await plug("lent", "deactivate")).status, 303); assert.equal((await admin("/admin/ext/lent")).status, 404); assert.match(loc(await plug("lent", "delete")), /e=.*à la main/); assert.ok(existsSync(join(copy, "plugins", "lent")));
  assert.match(loc(await plug("demo", "delete")), /e=/, "actif : suppression refusée");

  // 8 bis. l'exemple de la documentation fonctionne tel quel
  cpSync(join(ROOT, "docs", "exemples", "plugin-bonjour"), join(copy, "plugins", "bonjour"), { recursive: true }); assert.equal((await plug("bonjour", "activate")).status, 303);
  html = await page("/admin/ext/bonjour"); assert.match(html, /Bonjour !/); assert.match(html, /Vos derniers articles/); assert.match(html, /Article A/); await plug("bonjour", "deactivate");
  // 8 ter. un plugin qui modifie le site : l'activation régénère le site, l'administration montre ce qui a été publié, la désactivation le retire
  cpSync(join(ROOT, "docs", "exemples", "plugin-vitrine"), join(copy, "plugins", "vitrine"), { recursive: true });
  const distHtml = (p) => { try { return readFileSync(join(copy, "dist", p), "utf8"); } catch { return ""; } }, waitFor = async (fn, what) => { for (let i = 0; i < 100 && !fn(); i++) await new Promise((r2) => setTimeout(r2, 200)); assert.ok(fn(), what); };
  html = await page("/admin/extensions"); assert.match(html, /Vitrine<\/strong>[\s\S]{0,400}Inactif/); assert.match(html, /Ajouter des balises discrètes dans l'en-tête de TOUTES les pages/); assert.match(html, /Publier de nouvelles pages sur votre site/); assert.match(html, /feuille de style à TOUT le site/);
  assert.match(html, /data-confirm="[^"]*TOUTES les pages/, "la confirmation d'activation rappelle l'étendue des droits"); assert.doesNotMatch(distHtml("index.html"), /theme-color/);
  assert.equal((await plug("vitrine", "activate")).status, 303); await waitFor(() => /name="theme-color"/.test(distHtml("index.html")) && existsSync(join(copy, "dist", "plan", "index.html")), "l'activation régénère le site avec les contributions");
  html = await page("/admin/extensions"); assert.match(html, /Site, dernière génération[^<]*: 1 balise\(s\) d'en-tête, 2 bloc\(s\) de texte, page\(s\) <code>\/plan\/<\/code>, <code>\/notes-internes\/<\/code>, une feuille de style/);
  assert.match(distHtml("plan/index.html"), /Article A/, "la page « Plan du site » liste les articles publiés (permission read-content)");
  assert.equal((await plug("vitrine", "deactivate")).status, 303); await waitFor(() => !/name="theme-color"/.test(distHtml("index.html")) && !existsSync(join(copy, "dist", "plan")), "la désactivation retire les contributions du site");
  // 9. import par archive : arrive inactif dans data/plugins/, supprimable ; archives piégées refusées
  const buf = (entries) => entries.map((e) => ({ name: e.name, data: Buffer.from(e.data) })), upload = async (entries) => { const r = await admin("/admin/transfer/import", { method: "POST", body: writeZip(buf(entries)), headers: { "content-type": "application/zip", "x-source": "plugin" } }); return { status: r.status, j: await r.json().catch(() => ({})) }; };
  const ok = (n, extra = {}) => [{ name: "plugin.json", data: JSON.stringify(manifest(n, extra)) }, { name: "index.mjs", data: "export const handle = () => ({ title: 'Zip', markdown: 'depuis une archive' });" }];
  let u = await upload(ok("zippe", { permissions: ["admin-page"], menu: { group: "outils", label: "Zippé", icon: "puzzle" } })); assert.deepEqual([u.status, u.j.ok, u.j.id], [200, true, "zippe"], JSON.stringify(u.j)); assert.ok(existsSync(join(copy, "data", "plugins", "zippe", "index.mjs")));
  assert.match(await page("/admin/extensions"), /Plugin zippe<\/strong>[\s\S]{0,300}Inactif[\s\S]{0,40}importé/); assert.equal((await admin("/admin/ext/zippe")).status, 404, "importé = inactif tant qu'on ne l'active pas");
  await plug("zippe", "activate"); assert.match(await page("/admin/ext/zippe"), /depuis une archive/); await plug("zippe", "deactivate");
  u = await upload([{ name: "zippe/plugin.json", data: JSON.stringify(manifest("zippe", { name: "Zippé v2" })) }, { name: "zippe/index.mjs", data: "export const handle = () => null;" }]); assert.deepEqual([u.j.ok, u.j.replaced], [true, true], "dossier englobant accepté, remplacement signalé");
  for (const [nom, entries, re] of [["traversée", [{ name: "../evil.mjs", data: "x" }, ...ok("evil")], /refusé/], ["fichier .js", [...ok("evil"), { name: "x.js", data: "1" }], /non autorisé/], ["caché", [...ok("evil"), { name: ".env", data: "1" }], /refusé/], ["sans index", [ok("evil")[0]], /index\.mjs absent/], ["sans manifeste", [ok("evil")[1]], /plugin\.json absent/], ["plugin livré", ok("backup"), /livré/], ["dossier existant", ok("demo"), /existe déjà/], ["permission inconnue", ok("evil", { permissions: ["root"] }), /Permission inconnue/], ["pas une archive", null, /./]]) {
    u = nom === "pas une archive" ? await (async () => { const r = await admin("/admin/transfer/import", { method: "POST", body: "pas un zip", headers: { "content-type": "application/zip", "x-source": "plugin" } }); return { status: r.status, j: await r.json().catch(() => ({})) }; })() : await upload(entries);
    assert.equal(u.status, 400, nom); assert.match(u.j.error, re, nom); assert.ok(!existsSync(join(copy, "data", "plugins", "evil")), `${nom} : rien installé`);
  }
  assert.equal((await editor("/admin/transfer/import", { method: "POST", body: writeZip(buf(ok("pirate"))), headers: { "content-type": "application/zip", "x-source": "plugin" } })).status, 403); assert.ok(!existsSync(join(copy, "data", "plugins", "pirate")));
  assert.equal((await plug("zippe", "delete")).status, 303); assert.ok(!existsSync(join(copy, "data", "plugins", "zippe")), "supprimé du disque"); assert.doesNotMatch(await page("/admin/extensions"), /Plugin zippe|Zippé v2/);
  const st = JSON.parse(readFileSync(join(copy, "config", "plugins-external.json"), "utf8")); assert.ok(!("zippe" in st), "état nettoyé");
  const ev = await db.all("SELECT event FROM audit WHERE event LIKE 'plugin_ext_%'"); for (const e of ["plugin_ext_on", "plugin_ext_off", "plugin_ext_import", "plugin_ext_delete", "plugin_ext_settings"]) assert.ok(ev.some((x) => x.event === e), e);
});
