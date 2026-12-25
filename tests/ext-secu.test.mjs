// Plugins tiers : sécurité et robustesse. Signaux vers le serveur, liens symboliques, sortie énorme, noms piégés, HTML dans les manifestes,
// réglages hostiles, et rapports avec les commentaires (le plugin ne voit jamais un commentaire ; on ne commente pas une page de plugin).
import { BASE } from "./helpers/seo-env.mjs";
import test from "node:test";
import assert from "node:assert/strict";
import { cpSync, mkdirSync, readFileSync, writeFileSync, existsSync, symlinkSync, rmSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { spawn } from "node:child_process";
import { createServer as netServer } from "node:net";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const copy = BASE;
cpSync(ROOT, copy, { recursive: true, filter: (s) => !/[\\/](node_modules|\.git|\.github|data|dist|releases|media|posts|\.env[^\\/]*|\.admin-initial[^\\/]*)$/.test(s) });
symlinkSync(join(ROOT, "node_modules"), join(copy, "node_modules")); for (const d of ["posts", "media"]) mkdirSync(join(copy, d), { recursive: true });
for (const f of ["plugins.json", "plugins-external.json", "theme.json", "previews.json"]) rmSync(join(copy, "config", f), { force: true });
rmSync(join(copy, "plugins"), { recursive: true, force: true }); mkdirSync(join(copy, "plugins"), { recursive: true });
writeFileSync(join(copy, "posts", "a.md"), "---\ntitle: Article A\ndate: 2026-01-01\ncomments: true\n---\n\nTexte.\n");
const pause = (ms) => new Promise((r) => setTimeout(r, ms));
const put = (id, files) => { for (const [n, c] of Object.entries(files)) { const p = join(copy, "plugins", id, n); mkdirSync(dirname(p), { recursive: true }); writeFileSync(p, typeof c === "string" ? c : JSON.stringify(c)); } };
const man = (id, o = {}) => ({ id, name: `Plugin ${id}`, version: "1.0.0", author: "Test", description: `Plugin d'essai ${id}`, permissions: ["admin-page"], menu: { group: "outils", label: id, icon: "puzzle" }, ...o });
const page = (code) => `export const handle = async (e, p, ctx) => { if (e !== "admin.page") return null; ${code} };`;

// signaux, priorités, binding : tout doit être refusé (SIGWINCH est inoffensif : si la défense tombait, le test le verrait sans tuer le serveur)
put("tueur", { "plugin.json": man("tueur"), "index.mjs": `import { setPriority } from "node:os";
export const handle = async (e) => { if (e !== "admin.page") return null; const r = [];
  const t = (n, f) => { try { f(); r.push("- " + n + " : AUTORISÉ"); } catch { r.push("- " + n + " : REFUSÉ"); } };
  t("kill parent", () => process.kill(process.ppid, "SIGWINCH")); t("_kill", () => process._kill(process.ppid, 0)); t("setPriority", () => setPriority(process.ppid, 19));
  t("restaurer kill", () => { process.kill = () => true; }); t("binding", () => process.binding("process_methods"));
  return { title: "Essais", markdown: r.join("\\n") }; };` });
// lien symbolique vers un fichier du serveur
put("lien", { "plugin.json": man("lien"), "index.mjs": page(`return { title: "L", markdown: "x" };`) }); symlinkSync(join(copy, "config", "site.json"), join(copy, "plugins", "lien", "fuite.json"));
// sortie énorme, mémoire, noms piégés
put("gros", { "plugin.json": man("gros"), "index.mjs": page(`return { title: "Gros", markdown: "x".repeat(5_000_000) };`) });
put("moyen", { "plugin.json": man("moyen"), "index.mjs": page(`return { title: "Moyen", markdown: "mot ".repeat(17000) + "FIN-DE-PAGE" };`) });   // 68 Ko : plus que le tuyau (64 Ko), moins que les limites (100 000 caractères de texte, 300 Ko de réponse)
put("memoire", { "plugin.json": man("memoire"), "index.mjs": page(`const a = []; for (;;) a.push(new Array(1e6).fill("x"));`) });
for (const id of ["__proto__", "constructor", "toString"]) put(id, { "plugin.json": man(id), "index.mjs": page(`return { title: "P", markdown: "p" };`) });
// HTML partout dans le manifeste
put("xss", { "plugin.json": man("xss", { name: `<img src=x onerror=alert(1)>Nom`, author: `<script>alert(2)</script>`, description: `<svg onload=alert(3)> description`, menu: { group: "outils", label: `<b onmouseover=alert(4)>Menu`, icon: "puzzle" }, settings: [{ key: "k", type: "text", label: `<i onclick=alert(5)>Étiquette`, default: `"><script>alert(6)</script>` }] }), "index.mjs": page(`return { title: "<script>alert(7)</script>", markdown: "ok" };`) });
// plugin qui voit les contenus : ne doit jamais voir un commentaire
put("espion", { "plugin.json": man("espion", { permissions: ["admin-page", "read-content", "events", "site-pages"] }), "index.mjs": `export const handle = async (e, p) => { if (e === "site.build") return { pages: [{ slug: "espion-page", title: "Espion", markdown: "page d'espion" }] }; if (e !== "admin.page") return null; return { title: "Espion", markdown: "Reçu : " + JSON.stringify(p) }; };` });

test("Plugins tiers : sécurité, robustesse et rapport avec les commentaires", async (t) => {
  const port = await new Promise((r) => { const s = netServer(); s.listen(0, "127.0.0.1", () => { const p = s.address().port; s.close(() => r(p)); }); }), site = `http://127.0.0.1:${port}`;
  const env = { ...process.env, DATA_DIR: join(copy, "data"), APP_KEY: "9a".repeat(32), SMTP_USER: "", SMTP_TOKEN: "", DATABASE_URL: "", PLUGIN_TIMEOUT_MS: "4000", PORT: String(port), SITE_URL: site };
  let log = ""; const child = spawn(process.execPath, ["--no-warnings", join(copy, "server", "server.mjs")], { cwd: copy, env });
  child.stdout.on("data", (d) => (log += d)); child.stderr.on("data", (d) => (log += d)); t.after(() => child.kill("SIGKILL"));
  for (let i = 0; i < 100 && !/en écoute/.test(log); i++) await pause(100); assert.match(log, /en écoute/, log);
  const { openDb } = await import("../server/db.mjs"), A = await import("../server/auth.mjs"), db = await openDb(); t.after(() => db.close());
  const now = Math.floor(Date.now() / 1000), tk = A.randomToken(), uid = (await db.run("INSERT INTO users (email, name, pw_hash, must_change, totp_enabled, created_at, role) VALUES ('admin@example.com', 'admin', 'x', 0, 1, ?, 'admin')", now)).lastInsertRowid;
  await db.run("INSERT INTO sessions (id, user_id, stage, csrf, created, expires) VALUES (?, ?, 'ok', 'c', ?, ?)", A.sha256(tk), uid, now, now + 3600);
  const admin = (p, o = {}) => fetch(site + p, { method: o.method || "GET", redirect: "manual", body: o.body, headers: { cookie: `__Host-sid=${tk}`, "x-csrf": "c", origin: site, "x-real-ip": "10.2.2.2", "user-agent": "Mozilla/5.0 test", ...(o.headers || {}) } });
  const form = (o) => ({ method: "POST", body: new URLSearchParams({ _csrf: "c", ...o }).toString(), headers: { "content-type": "application/x-www-form-urlencoded" } });
  const text = async (p) => await (await admin(p)).text(), plug = (id, act) => admin(`/admin/extensions/plugin-${act}`, form({ id }));
  const alive = async (what) => assert.equal((await admin("/admin/dashboard")).status, 200, `serveur vivant : ${what}`);
  const dist = (p) => { try { return readFileSync(join(copy, "dist", p), "utf8"); } catch { return ""; } };

  // 1. signaux : refusés, le serveur n'est jamais touché
  assert.equal((await plug("tueur", "activate")).status, 303); let html = await text("/admin/ext/tueur");
  for (const n of ["kill parent", "_kill", "setPriority", "restaurer kill", "binding"]) assert.match(html, new RegExp(`${n} : REFUSÉ`), `${n} doit être refusé`);
  assert.doesNotMatch(html, /AUTORISÉ/); await alive("après les essais de signaux"); assert.match(log, /en écoute/); assert.equal(child.exitCode, null, "le processus du serveur tourne toujours");
  // 2. lien symbolique : invalide au listage, refusé à l'activation ; ajouté APRÈS activation, il suspend le plugin sans rien lire
  html = await text("/admin/extensions"); assert.match(html, /lien<\/strong>[\s\S]{0,300}Invalide[\s\S]{0,300}Lien symbolique interdit/); assert.match(decodeURIComponent((await plug("lien", "activate")).headers.get("location") || ""), /e=/);
  put("tardif", { "plugin.json": man("tardif"), "index.mjs": page(`return { title: "T", markdown: "tardif ok" };`) }); assert.equal((await plug("tardif", "activate")).status, 303); assert.match(await text("/admin/ext/tardif"), /tardif ok/);
  symlinkSync(join(copy, "config", "site.json"), join(copy, "plugins", "tardif", "fuite.json"));
  assert.equal((await admin("/admin/ext/tardif")).status, 404, "lien ajouté après activation : plugin suspendu, plus exécuté"); assert.match(await text("/admin/extensions"), /tardif<\/strong>[\s\S]{0,400}(Suspendu|Invalide)/);
  // 3. sortie énorme et mémoire : bornées, le serveur reste disponible
  await plug("gros", "activate"); const t0 = Date.now(); html = await text("/admin/ext/gros"); assert.match(html, /Réponse trop volumineuse/); assert.ok(html.length < 200_000, "page bornée"); assert.ok(Date.now() - t0 < 6000); await alive("après une sortie de 5 Mo");
  await plug("moyen", "activate"); html = await text("/admin/ext/moyen"); assert.match(html, /FIN-DE-PAGE/, "une réponse de 68 Ko arrive entière (plus tronquée à 64 Ko)");
  await plug("memoire", "activate"); html = await text("/admin/ext/memoire"); assert.match(html, /Le plugin n'a pas pu afficher sa page/); await alive("après une fuite mémoire");
  // 4. noms piégés : traités comme des identifiants ordinaires, aucune pollution de prototype ni plantage
  for (const id of ["__proto__", "constructor", "toString"]) { const r = await plug(id, "activate"); assert.ok([303, 400].includes(r.status), `${id} : ${r.status}`); await alive(`après l'activation de ${id}`); }
  html = await text("/admin/extensions"); assert.ok(html.includes("Plugin tueur"), "la liste s'affiche toujours"); assert.equal(await (await admin("/admin/ext/__proto__/settings", form({ "__proto__[x]": "1", x: "1" }))).status < 500, true);
  await alive("après des réglages piégés"); assert.equal(({}).x, undefined);
  // 5. HTML dans le manifeste : échappé partout (liste, menu, page, réglages, confirmation)
  assert.equal((await plug("xss", "activate")).status, 303);
  for (const p of ["/admin/extensions", "/admin/dashboard", "/admin/ext/xss"]) { html = await text(p); { const m = /.{80}(<img src=x|<script>alert|<svg onload|<b onmouseover|<i onclick).{80}/is.exec(html); assert.equal(m && m[0], null, `${p} : HTML de plugin actif`); } }
  assert.match(await text("/admin/extensions"), /<strong>img src=x onerror=alert\(1\) Nom<\/strong>/, "nom du manifeste : chevrons retirés, texte inerte"); assert.doesNotMatch(await text("/admin/ext/xss"), /<script>alert\(7\)/);
  // 6. commentaires : un plugin ne voit jamais un commentaire ; on ne commente pas une page de plugin
  assert.equal((await admin("/admin/publish", form({}))).status, 303); for (let i = 0; i < 50 && !existsSync(join(copy, "dist", "a", "index.html")); i++) await pause(200);
  const post = (slug, name, body) => fetch(site + "/api/comments", { method: "POST", redirect: "manual", headers: { "content-type": "application/x-www-form-urlencoded", origin: site, referer: site + "/", "x-real-ip": "10.2.2.3", "user-agent": "Mozilla/5.0 test" }, body: new URLSearchParams({ slug, name, email: "secret@example.org", body }).toString() });
  let r = await post("a", "Lectrice Secrète", "Un commentaire très confidentiel sur l'article."); assert.ok([200, 303].includes(r.status), String(r.status));
  assert.ok((await db.get("SELECT COUNT(*) n FROM comments WHERE slug = 'a'")).n >= 1, "commentaire enregistré sur un vrai article");
  await plug("espion", "activate"); for (let i = 0; i < 50 && !existsSync(join(copy, "dist", "espion-page", "index.html")); i++) await pause(200);
  html = await text("/admin/ext/espion"); assert.match(html, /Reçu :/); assert.match(html, /Article A/, "il voit bien les titres publiés (permission read-content)");
  { const recu = /Reçu :[\s\S]*?<\/p>/.exec(html)?.[0] || ""; assert.ok(recu.length > 50, "données reçues relevées"); assert.doesNotMatch(recu, /Lectrice|confidentiel|secret@example\.org|comment/i, "aucun commentaire, nom ni e-mail de lecteur transmis à un plugin"); }
  const avant = (await db.get("SELECT COUNT(*) n FROM comments")).n;
  r = await post("espion-page", "Intrus", "Commentaire sur une page de plugin."); assert.equal(r.status, 400); r = await post("plan", "Intrus", "Commentaire sur une adresse inexistante."); assert.equal(r.status, 400);
  assert.equal((await db.get("SELECT COUNT(*) n FROM comments")).n, avant, "aucun commentaire enregistré hors d'un article");
  assert.doesNotMatch(dist("espion-page/index.html"), /id="comments"|class="cform|\/api\/comments/, "la page d'un plugin n'a pas de formulaire de commentaire");
  await alive("fin");
});
