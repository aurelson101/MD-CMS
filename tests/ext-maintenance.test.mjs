// Plugins tiers et mode maintenance : l'administration des plugins reste utilisable, le site continue d'être régénéré avec leurs contributions
// (il est à jour à la sortie de maintenance), la page de maintenance reste indépendante des plugins, et la règle nginx d'exemption ne laisse
// passer que l'administration, l'API et ACME : pas une page de plugin dont l'adresse commence par « admin ».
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
cpSync(ROOT, copy, { recursive: true, filter: (s) => !/[\\/](node_modules|\.git|\.github|data|dist|releases|media|posts|maintenance|\.env[^\\/]*|\.admin-initial[^\\/]*)$/.test(s) });
symlinkSync(join(ROOT, "node_modules"), join(copy, "node_modules")); for (const d of ["posts", "media"]) mkdirSync(join(copy, d), { recursive: true });
for (const f of ["plugins.json", "plugins-external.json", "theme.json", "previews.json"]) rmSync(join(copy, "config", f), { force: true });
rmSync(join(copy, "plugins"), { recursive: true, force: true }); mkdirSync(join(copy, "plugins"), { recursive: true });
writeFileSync(join(copy, "posts", "a.md"), "---\ntitle: Article A\ndate: 2026-01-01\n---\n\nTexte.\n");
const pause = (ms) => new Promise((r) => setTimeout(r, ms));
const put = (id, files) => { for (const [n, c] of Object.entries(files)) { const p = join(copy, "plugins", id, n); mkdirSync(dirname(p), { recursive: true }); writeFileSync(p, typeof c === "string" ? c : JSON.stringify(c)); } };
put("demo", {
  "plugin.json": { id: "demo", name: "Démo", version: "1.0.0", author: "Test", description: "Page d'administration.", permissions: ["admin-page"], menu: { group: "outils", label: "Démo", icon: "puzzle" }, settings: [{ key: "msg", type: "text", label: "Message", default: "salut" }] },
  "index.mjs": `export const handle = (e, p, ctx) => e === "admin.page" ? { title: "Démo", markdown: "Message : " + ctx.settings.msg } : null;`,
});
cpSync(join(ROOT, "docs", "exemples", "plugin-vitrine"), join(copy, "plugins", "vitrine"), { recursive: true });

test("Plugins tiers et mode maintenance", async (t) => {
  const port = await new Promise((r) => { const s = netServer(); s.listen(0, "127.0.0.1", () => { const p = s.address().port; s.close(() => r(p)); }); }), site = `http://127.0.0.1:${port}`;
  const env = { ...process.env, DATA_DIR: join(copy, "data"), APP_KEY: "78".repeat(32), SMTP_USER: "", SMTP_TOKEN: "", DATABASE_URL: "", PORT: String(port), SITE_URL: site };
  let log = ""; const child = spawn(process.execPath, ["--no-warnings", join(copy, "server", "server.mjs")], { cwd: copy, env });
  child.stdout.on("data", (d) => (log += d)); child.stderr.on("data", (d) => (log += d)); t.after(() => child.kill("SIGKILL"));
  for (let i = 0; i < 100 && !/en écoute/.test(log); i++) await pause(100); assert.match(log, /en écoute/, log);
  const { openDb } = await import("../server/db.mjs"), A = await import("../server/auth.mjs"), db = await openDb(); t.after(() => db.close());
  const now = Math.floor(Date.now() / 1000), tk = A.randomToken(), uid = (await db.run("INSERT INTO users (email, name, pw_hash, must_change, totp_enabled, created_at, role) VALUES ('admin@example.com', 'admin', 'x', 0, 1, ?, 'admin')", now)).lastInsertRowid;
  await db.run("INSERT INTO sessions (id, user_id, stage, csrf, created, expires) VALUES (?, ?, 'ok', 'c', ?, ?)", A.sha256(tk), uid, now, now + 3600);
  const admin = (p, o = {}) => fetch(site + p, { method: o.method || "GET", redirect: "manual", body: o.body, headers: { cookie: `__Host-sid=${tk}`, "x-csrf": "c", origin: site, "x-real-ip": "10.3.3.3", "user-agent": "Mozilla/5.0 test", ...(o.headers || {}) } });
  const form = (o) => ({ method: "POST", body: new URLSearchParams({ _csrf: "c", ...o }).toString(), headers: { "content-type": "application/x-www-form-urlencoded" } });
  const dist = (p) => { try { return readFileSync(join(copy, "dist", p), "utf8"); } catch { return ""; } };
  const waitFor = async (fn, what) => { for (let i = 0; i < 100 && !fn(); i++) await pause(200); assert.ok(fn(), what); };
  const flag = join(copy, "maintenance", "on"), page503 = join(copy, "maintenance", "maintenance.html");

  for (const id of ["demo", "vitrine"]) assert.equal((await admin("/admin/extensions/plugin-activate", form({ id }))).status, 303, id);
  await waitFor(() => /name="theme-color" content="#0b64a8"/.test(dist("index.html")), "site généré avec Vitrine");

  // 1. maintenance activée : drapeau et page 503 écrits ; la page de maintenance ne dépend d'aucun plugin
  let r = await admin("/admin/settings", form({ title: "Mon blog", description: "Un blog", m_on: "1", m_msg: "Retour vers 18 h <b>promis</b>" })); assert.equal(r.status, 303, await r.text());
  assert.ok(existsSync(flag), "drapeau de maintenance"); const html503 = readFileSync(page503, "utf8");
  assert.match(html503, /Retour vers 18 h &lt;b&gt;promis&lt;\/b&gt;/, "message échappé"); assert.doesNotMatch(html503, /theme-color|vitrine|plugin|<script/i, "page de maintenance indépendante des plugins");
  await waitFor(() => existsSync(join(copy, "dist", "index.html")), "site régénéré");

  // 2. pendant la maintenance : l'administration des plugins marche, et chaque changement régénère le site sans toucher à la maintenance
  assert.equal((await admin("/admin/ext/demo")).status, 200); assert.match(await (await admin("/admin/ext/demo")).text(), /Message : salut/);
  assert.equal((await admin("/admin/ext/demo/settings", form({ msg: "pendant la maintenance" }))).status, 303); assert.match(await (await admin("/admin/ext/demo")).text(), /pendant la maintenance/);
  assert.equal((await admin("/admin/ext/vitrine/settings", form({ couleur: "#aa2200", mention: "Mention de maintenance" }))).status, 303);
  await waitFor(() => /name="theme-color" content="#aa2200"/.test(dist("index.html")) && /Mention de maintenance/.test(dist("index.html")), "le site est régénéré avec les nouveaux réglages du plugin, même en maintenance");
  assert.ok(existsSync(flag), "drapeau toujours présent"); assert.equal(readFileSync(page503, "utf8"), html503, "page de maintenance inchangée par la régénération");
  assert.equal((await admin("/admin/extensions/plugin-deactivate", form({ id: "vitrine" }))).status, 303); await waitFor(() => !/theme-color/.test(dist("index.html")), "désactivation prise en compte");
  assert.equal((await admin("/admin/extensions/plugin-activate", form({ id: "vitrine" }))).status, 303); await waitFor(() => /theme-color/.test(dist("index.html")), "réactivation prise en compte");
  assert.ok(existsSync(flag) && readFileSync(page503, "utf8") === html503);
  assert.ok(!existsSync(join(copy, "dist", "maintenance", "on")) && !existsSync(join(copy, "dist", "maintenance.html")), "rien de la maintenance dans le site publié");

  // 3. sortie de maintenance : drapeau retiré, site à jour avec les contributions
  r = await admin("/admin/settings", form({ title: "Mon blog", description: "Un blog" })); assert.equal(r.status, 303);
  assert.ok(!existsSync(flag), "drapeau retiré"); await waitFor(() => /name="theme-color" content="#aa2200"/.test(dist("index.html")), "site à jour à la sortie de maintenance");

  // 4. règle nginx d'exemption (lue dans le vrai fichier de déploiement) : administration, API et ACME seulement
  const conf = readFileSync(join(ROOT, "deploy", "md-cms.nginx"), "utf8"), m = /if \(\$uri ~ (\^\/\([^\n]*?\)) \) ?\{ set \$maintenance 0; \}|if \(\$uri ~ (\S+)\) \{ set \$maintenance 0; \}/.exec(conf.split("\n").find((l) => /set \$maintenance 0;/.test(l) && /\.well-known/.test(l)));
  assert.ok(m, "règle d'exemption trouvée"); const exempt = new RegExp(m[1] || m[2]);
  for (const u of ["/admin", "/admin/", "/admin/ext/demo", "/admin/login", "/api/health", "/.well-known/acme-challenge/abc"]) assert.ok(exempt.test(u), `${u} reste joignable en maintenance`);
  for (const u of ["/admin-aide/", "/administration/", "/adminer/", "/apixyz/", "/plan/", "/plugins/vitrine.css", "/", "/notes-internes/"]) assert.ok(!exempt.test(u), `${u} passe en maintenance (503)`);
});
