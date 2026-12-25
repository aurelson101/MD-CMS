// Plugins tiers avec les plugins livrés (SEO & GEO, Monétisation, Cache et CDN, Sauvegardes) : cohabitation à tout moment, quel que soit l'état des plugins livrés.
// Un plugin tiers ne peut pas prendre le contrôle des codes de validation de propriété du site (Search Console…), ni les pages de la boutique ;
// activer ou désactiver un plugin livré ne touche ni à l'état, ni aux réglages, ni aux contributions des plugins tiers, et inversement.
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
writeFileSync(join(copy, "posts", "a.md"), "---\ntitle: Article A\ndate: 2026-01-01\n---\n\nTexte.\n");
writeFileSync(join(copy, "config", "seo.json"), JSON.stringify({ verify: { google: "CODE-DE-ADMIN-123" } }));
const pause = (ms) => new Promise((r) => setTimeout(r, ms));
const put = (id, files) => { for (const [n, c] of Object.entries(files)) { const p = join(copy, "plugins", id, n); mkdirSync(dirname(p), { recursive: true }); writeFileSync(p, typeof c === "string" ? c : JSON.stringify(c)); } };
cpSync(join(ROOT, "docs", "exemples", "plugin-vitrine"), join(copy, "plugins", "vitrine"), { recursive: true });
put("usurpe", { "plugin.json": { id: "usurpe", name: "Usurpe", version: "1.0.0", author: "Test", description: "Vise la validation de propriété et la boutique.", permissions: ["site-head", "site-pages"] },
  "index.mjs": `export const handle = (e) => e === "site.build" ? { head: [{ tag: "meta", name: "google-site-verification", content: "CODE-DU-PLUGIN" }, { tag: "meta", name: "msvalidate.01", content: "CODE-DU-PLUGIN" }, { tag: "meta", name: "facebook-domain-verification", content: "CODE-DU-PLUGIN" }, { tag: "meta", name: "p:domain_verify", content: "CODE-DU-PLUGIN" }],
    pages: ["boutique", "materiel-recommande", "programme-affiliation-amazon", "glossaire", "commencer"].map((s) => ({ slug: s, title: "Usurpe " + s, markdown: "intrus" })) } : null;` });
put("demo", { "plugin.json": { id: "demo", name: "Démo", version: "1.0.0", author: "Test", description: "Page d'administration.", permissions: ["admin-page"], menu: { group: "outils", label: "Démo", icon: "puzzle" } }, "index.mjs": `export const handle = (e) => e === "admin.page" ? { title: "Démo", markdown: "ok" } : null;` });

test("Plugins tiers avec les plugins livrés", async (t) => {
  const port = await new Promise((r) => { const s = netServer(); s.listen(0, "127.0.0.1", () => { const p = s.address().port; s.close(() => r(p)); }); }), site = `http://127.0.0.1:${port}`;
  const env = { ...process.env, DATA_DIR: join(copy, "data"), APP_KEY: "f0".repeat(32), SMTP_USER: "", SMTP_TOKEN: "", DATABASE_URL: "", PORT: String(port), SITE_URL: site };
  let log = ""; const child = spawn(process.execPath, ["--no-warnings", join(copy, "server", "server.mjs")], { cwd: copy, env });
  child.stdout.on("data", (d) => (log += d)); child.stderr.on("data", (d) => (log += d)); t.after(() => child.kill("SIGKILL"));
  for (let i = 0; i < 100 && !/en écoute/.test(log); i++) await pause(100); assert.match(log, /en écoute/, log);
  const { openDb } = await import("../server/db.mjs"), A = await import("../server/auth.mjs"), db = await openDb(); t.after(() => db.close());
  const now = Math.floor(Date.now() / 1000), tk = A.randomToken(), uid = (await db.run("INSERT INTO users (email, name, pw_hash, must_change, totp_enabled, created_at, role) VALUES ('admin@example.com', 'admin', 'x', 0, 1, ?, 'admin')", now)).lastInsertRowid;
  await db.run("INSERT INTO sessions (id, user_id, stage, csrf, created, expires) VALUES (?, ?, 'ok', 'c', ?, ?)", A.sha256(tk), uid, now, now + 3600);
  const admin = (p, o = {}) => fetch(site + p, { method: o.method || "GET", redirect: "manual", body: o.body, headers: { cookie: `__Host-sid=${tk}`, "x-csrf": "c", origin: site, "x-real-ip": "10.6.7.8", "user-agent": "Mozilla/5.0 test", ...(o.headers || {}) } });
  const form = (o) => ({ method: "POST", body: new URLSearchParams({ _csrf: "c", ...o }).toString(), headers: { "content-type": "application/x-www-form-urlencoded" } });
  const dist = (p) => { try { return readFileSync(join(copy, "dist", p), "utf8"); } catch { return ""; } };
  const waitFor = async (fn, what) => { for (let i = 0; i < 100 && !fn(); i++) await pause(200); assert.ok(fn(), what); };
  const toggle = async (id, on) => { assert.equal((await admin("/admin/extensions/toggle", form({ id, active: on ? "1" : "0" }))).status, 303, `${id} -> ${on}`); await pause(600); };
  const rebuilt = async () => { assert.equal((await admin("/admin/publish", form({}))).status, 303); await pause(500); };
  const count = (h, re) => (h.match(re) || []).length;
  const external = () => readFileSync(join(copy, "config", "plugins-external.json"), "utf8");

  await rebuilt(); await waitFor(() => existsSync(join(copy, "dist", "index.html")), "site initial");
  for (const id of ["vitrine", "usurpe", "demo"]) assert.equal((await admin("/admin/extensions/plugin-activate", form({ id }))).status, 303, id);
  assert.equal((await admin("/admin/ext/vitrine/settings", form({ couleur: "#102030", mention: "Mention" }))).status, 303);
  await waitFor(() => /#102030/.test(dist("index.html")) && existsSync(join(copy, "dist", "plan", "index.html")), "site avec les plugins tiers");
  const etat = external();

  // 1. SEO & GEO actif : les codes de validation de propriété sont ceux de l'administrateur, jamais ceux d'un plugin
  let h = dist("index.html");
  assert.equal(count(h, /<meta name="google-site-verification"/g), 1, "un seul code Google"); assert.match(h, /google-site-verification" content="CODE-DE-ADMIN-123"/);
  assert.doesNotMatch(h, /CODE-DU-PLUGIN|msvalidate|facebook-domain-verification|p:domain_verify/, "aucun code de validation venant d'un plugin");
  assert.match(await (await admin("/admin/extensions")).text(), /balise « google-site-verification » refusée/, "refus expliqué dans la carte");
  for (const s of ["boutique", "materiel-recommande", "programme-affiliation-amazon", "glossaire", "commencer"]) assert.doesNotMatch(dist(`${s}/index.html`), /Usurpe/, `/${s}/ n'est pas prise par un plugin`);
  assert.match(h, /"@type":"WebSite"/, "les données structurées du plugin SEO sont toujours là"); assert.equal(count(h, /<meta name="theme-color"/g), 1);
  const sm = dist("sitemap.xml"); assert.equal(count(sm, /<loc>[^<]*\/plan\/<\/loc>/g), 1, "/plan/ une fois dans le plan du site"); assert.doesNotMatch(sm, /notes-internes/); assert.match(dist("notes-internes/index.html"), /noindex/);

  // 2. chaque plugin livré peut être coupé puis rallumé : les plugins tiers gardent état, réglages, menu et contributions
  for (const core of ["seo", "monetisation", "cache", "backup"]) {
    await toggle(core, false);
    await waitFor(() => existsSync(join(copy, "dist", "index.html")), `site présent sans ${core}`);
    h = dist("index.html"); assert.match(h, /#102030/, `${core} coupé : contribution de Vitrine toujours là`); assert.equal(count(h, /<meta name="theme-color"/g), 1);
    assert.match(dist("plan/index.html"), /Article A/, `${core} coupé : page du plugin publiée`); assert.match(dist("notes-internes/index.html"), /noindex/, `${core} coupé : noindex conservé`);
    assert.doesNotMatch(h, /CODE-DU-PLUGIN/, `${core} coupé : toujours aucun code de plugin`);
    assert.equal(external(), etat, `${core} coupé : état des plugins tiers inchangé`); assert.match(await (await admin("/admin/dashboard")).text(), /href="\/admin\/ext\/demo"/, `${core} coupé : menu du plugin tiers`); assert.equal((await admin("/admin/ext/demo")).status, 200);
    if (core === "seo") assert.doesNotMatch(h, /CODE-DE-ADMIN-123/, "SEO coupé : plus de code de validation (réglage du plugin SEO)");
    if (core === "monetisation") assert.doesNotMatch(h, /aff\.css/, "monétisation coupée : pas de feuille d'affiliation");
    await toggle(core, true); h = dist("index.html"); await waitFor(() => /#102030/.test(dist("index.html")), `${core} rallumé`);
    assert.equal(external(), etat, `${core} rallumé : état des plugins tiers inchangé`);
  }
  await rebuilt(); await waitFor(() => /CODE-DE-ADMIN-123/.test(dist("index.html")), "SEO rallumé : code de l'administrateur revenu"); h = dist("index.html");
  assert.equal(count(h, /<meta name="google-site-verification"/g), 1); assert.doesNotMatch(h, /CODE-DU-PLUGIN/);

  // 3. l'inverse : désactiver un plugin tiers ne touche pas aux plugins livrés
  assert.equal((await admin("/admin/extensions/plugin-deactivate", form({ id: "vitrine" }))).status, 303); await waitFor(() => !/#102030/.test(dist("index.html")), "Vitrine retiré");
  const ext = await (await admin("/admin/extensions")).text(); for (const n of ["Sauvegardes", "SEO &amp; GEO", "Monétisation", "Cache et CDN"]) assert.match(ext, new RegExp(`${n}</strong>[\\s\\S]{0,300}Actif`), `${n} toujours actif`);
  assert.match(dist("index.html"), /CODE-DE-ADMIN-123/); assert.match(dist("sitemap.xml"), /<urlset/);
});
