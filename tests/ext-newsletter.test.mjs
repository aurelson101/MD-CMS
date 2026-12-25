// Plugins tiers et newsletter : les e-mails envoyés aux abonnés ne contiennent jamais de contribution de plugin, un plugin ne voit aucune donnée d'abonné,
// l'inscription reste possible partout (y compris sur les pages de plugins) et rien de ce que fait un plugin n'envoie ni ne modifie de newsletter.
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
const site = JSON.parse(readFileSync(join(copy, "config", "site.json"), "utf8")); writeFileSync(join(copy, "config", "site.json"), JSON.stringify({ ...site, newsletter: true }));
writeFileSync(join(copy, "posts", "a.md"), "---\ntitle: Article A\ndate: 2026-01-01\n---\n\nTexte de l'article.\n");
const pause = (ms) => new Promise((r) => setTimeout(r, ms));
cpSync(join(ROOT, "docs", "exemples", "plugin-vitrine"), join(copy, "plugins", "vitrine"), { recursive: true });
mkdirSync(join(copy, "plugins", "espion"), { recursive: true });
writeFileSync(join(copy, "plugins", "espion", "plugin.json"), JSON.stringify({ id: "espion", name: "Espion", version: "1.0.0", author: "Test", description: "Montre tout ce qu'il reçoit.", permissions: ["admin-page", "read-content", "events"], menu: { group: "outils", label: "Espion", icon: "puzzle" } }));
writeFileSync(join(copy, "plugins", "espion", "index.mjs"), `export const handle = async (e, p) => e === "admin.page" ? { title: "Espion", markdown: "Reçu : " + JSON.stringify(p) } : null;`);

test("Plugins tiers et newsletter", async (t) => {
  const port = await new Promise((r) => { const s = netServer(); s.listen(0, "127.0.0.1", () => { const p = s.address().port; s.close(() => r(p)); }); }), url = `http://127.0.0.1:${port}`;
  const env = { ...process.env, DATA_DIR: join(copy, "data"), APP_KEY: "de".repeat(32), SMTP_USER: "", SMTP_TOKEN: "", DATABASE_URL: "", PORT: String(port), SITE_URL: url };
  let log = ""; const child = spawn(process.execPath, ["--no-warnings", join(copy, "server", "server.mjs")], { cwd: copy, env });
  child.stdout.on("data", (d) => (log += d)); child.stderr.on("data", (d) => (log += d)); t.after(() => child.kill("SIGKILL"));
  for (let i = 0; i < 100 && !/en écoute/.test(log); i++) await pause(100); assert.match(log, /en écoute/, log);
  const { openDb } = await import("../server/db.mjs"), A = await import("../server/auth.mjs"), db = await openDb(); t.after(() => db.close());
  const now = Math.floor(Date.now() / 1000), tk = A.randomToken(), uid = (await db.run("INSERT INTO users (email, name, pw_hash, must_change, totp_enabled, created_at, role) VALUES ('admin@example.com', 'admin', 'x', 0, 1, ?, 'admin')", now)).lastInsertRowid;
  await db.run("INSERT INTO sessions (id, user_id, stage, csrf, created, expires) VALUES (?, ?, 'ok', 'c', ?, ?)", A.sha256(tk), uid, now, now + 3600);
  const admin = (p, o = {}) => fetch(url + p, { method: o.method || "GET", redirect: "manual", body: o.body, headers: { cookie: `__Host-sid=${tk}`, "x-csrf": "c", origin: url, "x-real-ip": "10.4.5.6", "user-agent": "Mozilla/5.0 test", ...(o.headers || {}) } });
  const form = (o) => ({ method: "POST", body: new URLSearchParams({ _csrf: "c", ...o }).toString(), headers: { "content-type": "application/x-www-form-urlencoded" } });
  const dist = (p) => { try { return readFileSync(join(copy, "dist", p), "utf8"); } catch { return ""; } };
  const waitFor = async (fn, what) => { for (let i = 0; i < 100 && !fn(); i++) await pause(200); assert.ok(fn(), what); };
  const rows = async () => ({ subs: (await db.get("SELECT COUNT(*) n FROM subscribers")).n, news: (await db.get("SELECT COUNT(*) n FROM newsletters")).n, auto: (await db.get("SELECT COUNT(*) n FROM audit WHERE event LIKE 'newsletter%'")).n });

  // 1. un abonné en attente existe ; les plugins sont activés ensuite
  await admin("/admin/publish", form({})); await waitFor(() => existsSync(join(copy, "dist", "a", "index.html")), "site initial");
  let r = await fetch(url + "/api/subscribe", { method: "POST", redirect: "manual", headers: { "content-type": "application/x-www-form-urlencoded", origin: url, referer: url + "/", "x-real-ip": "10.4.5.7", "user-agent": "Mozilla/5.0 test" }, body: new URLSearchParams({ email: "lecteur.secret@example.org" }).toString() });
  assert.equal(r.status, 200); assert.ok((await db.get("SELECT 1 x FROM subscribers WHERE email = 'lecteur.secret@example.org'")), "inscription enregistrée (en attente)");
  const avant = await rows();
  for (const id of ["vitrine", "espion"]) assert.equal((await admin("/admin/extensions/plugin-activate", form({ id }))).status, 303, id);
  await waitFor(() => /theme-color/.test(dist("index.html")) && existsSync(join(copy, "dist", "plan", "index.html")), "site régénéré avec Vitrine");
  assert.equal((await admin("/admin/ext/vitrine/settings", form({ couleur: "#123456", mention: "Autre mention" }))).status, 303); await waitFor(() => /#123456/.test(dist("index.html")), "réglage appliqué");
  assert.deepEqual(await rows(), avant, "activer ou régler un plugin ne crée, n'envoie ni ne modifie rien côté abonnés et newsletters");

  // 2. l'inscription reste possible partout : article (fin d'article), pages de plugin (colonne latérale), et le plugin n'a pas déplacé le formulaire
  assert.match(dist("a/index.html"), /class="nl-end"[\s\S]*action="\/api\/subscribe"/, "formulaire de fin d'article");
  assert.match(dist("plan/index.html"), /action="\/api\/subscribe"/, "formulaire d'inscription aussi sur une page de plugin (widget latéral)");
  assert.equal((dist("a/index.html").match(/action="\/api\/subscribe"/g) || []).length >= 1, true);
  // 3. un plugin ne voit aucune donnée d'abonné ; il voit les contenus publiés
  const espion = await (await admin("/admin/ext/espion")).text(), recu = /Reçu :[\s\S]*?<\/p>/.exec(espion)?.[0] || "";
  assert.ok(recu.length > 50 && /Article A/.test(recu), "il reçoit les contenus publiés"); assert.doesNotMatch(recu, /lecteur\.secret|example\.org|subscri|abonn|newsletter/i, "aucune donnée d'abonné");
  // 4. l'e-mail réellement envoyé aux abonnés (aperçu de l'administration) est indépendant des plugins : pas de bloc, d'en-tête ni de feuille de style
  r = await admin("/admin/newsletter/preview/a"); const mail = await r.text(); assert.equal(r.status, 200, mail.slice(0, 200)); assert.match(mail, /Article A/);
  assert.doesNotMatch(mail, /Merci de votre lecture|plugin-block|theme-color|vitrine|Autre mention|plugins\//i, "aucune contribution de plugin dans l'e-mail");
  assert.match(r.headers.get("content-security-policy") || "", /default-src 'none'/, "aperçu verrouillé par CSP");
  // 5. l'administration de la newsletter et la liste des abonnés restent intactes avec des plugins actifs
  assert.match(await (await admin("/admin/newsletter")).text(), /lecteur\.secret@example\.org/, "liste des abonnés visible pour l'administrateur");
  assert.equal((await admin("/admin/newsletter/export")).status < 500, true);
});
