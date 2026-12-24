// Plugins Monétisation et Cache/CDN (actifs par défaut) : menu, rubriques fermées en 404 une fois désactivés, effet réel sur le site généré.
import { BASE } from "./helpers/seo-env.mjs";
import test from "node:test";
import assert from "node:assert/strict";
import { cpSync, mkdirSync, readFileSync, writeFileSync, existsSync, symlinkSync, rmSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { spawn, spawnSync } from "node:child_process";
import { createServer } from "node:net";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const copy = BASE;
cpSync(ROOT, copy, { recursive: true, filter: (s) => !/[\\/](node_modules|\.git|\.github|data|dist|releases|media|posts|\.env[^\\/]*|\.admin-initial[^\\/]*)$/.test(s) });
symlinkSync(join(ROOT, "node_modules"), join(copy, "node_modules")); for (const d of ["posts", "media"]) mkdirSync(join(copy, d), { recursive: true });
for (const f of ["plugins.json", "affiliate.json", "edge.json", "previews.json"]) rmSync(join(copy, "config", f), { force: true });
writeFileSync(join(copy, "posts", "a.md"), "---\ntitle: A\ndate: 2026-01-01\n---\n\nTexte de l'article A sur les serveurs Linux et le réseau.\n");
const env = { ...process.env, DATA_DIR: join(copy, "data"), SMTP_USER: "", SMTP_TOKEN: "", DATABASE_URL: "" };
test.after(() => rmSync(copy, { recursive: true, force: true }));
const build = () => { const r = spawnSync(process.execPath, ["--no-warnings", join(copy, "build.mjs")], { cwd: copy, env, encoding: "utf8" }); assert.equal(r.status, 0, r.stderr || r.stdout); };
const dist = (p) => { try { return readFileSync(join(copy, "dist", p), "utf8"); } catch { return ""; } };
const setPlugins = (active) => writeFileSync(join(copy, "config", "plugins.json"), JSON.stringify({ active }));

test("Génération : la boutique d'affiliation n'existe que si le plugin Monétisation est actif ; l'.htaccess perd ses en-têtes de cache sans le plugin Cache et CDN", () => {
  writeFileSync(join(copy, "config", "affiliate.json"), JSON.stringify({ enabled: true, firstActivationValidated: true, amazon: { enabled: true, partnerTag: "test-21" }, shop: { enabled: true }, placements: { end: true } }));
  writeFileSync(join(copy, "config", "edge.json"), JSON.stringify({ hosting: "shared" }));
  setPlugins({}); build();
  assert.ok(existsSync(join(copy, "dist", "boutique", "index.html")), "actif par défaut : boutique générée");
  assert.match(dist("a/index.html"), /class="aff/, "encart dans l'article"); assert.match(dist(".htaccess"), /Cache-Control/, "en-têtes de cache présents");
  setPlugins({ monetisation: false, cache: false }); build();
  assert.ok(!existsSync(join(copy, "dist", "boutique", "index.html")), "plugin désactivé : plus de boutique");
  assert.doesNotMatch(dist("a/index.html"), /class="aff|amazon\./i, "plus aucun encart ni lien d'affiliation");
  assert.doesNotMatch(dist("programme-affiliation-amazon/index.html"), /./, "plus de page de mention d'affiliation");
  assert.doesNotMatch(dist("index.html"), /Programme Amazon/, "plus de lien dans le pied de page");
  assert.doesNotMatch(dist(".htaccess"), /Cache-Control/, "plugin Cache et CDN désactivé : plus d'en-têtes de cache");
  setPlugins({});
});

test("Administration : Monétisation et Cache/CDN actifs par défaut, listés en plugins (plus parmi les modules du cœur) ; désactivés = 404, menu retiré, comptage de clics fermé ; réactivés", async (t) => {
  rmSync(join(copy, "config", "affiliate.json"), { force: true }); setPlugins({});
  const port = await new Promise((r) => { const s = createServer(); s.listen(0, "127.0.0.1", () => { const p = s.address().port; s.close(() => r(p)); }); }), site = `http://127.0.0.1:${port}`;
  const child = spawn(process.execPath, ["--no-warnings", join(copy, "server", "server.mjs")], { cwd: copy, env: { ...env, PORT: String(port), SITE_URL: site } }); let log = "";
  child.stdout.on("data", (d) => (log += d)); child.stderr.on("data", (d) => (log += d)); t.after(() => child.kill("SIGTERM"));
  for (let i = 0; i < 100 && !/en écoute/.test(log); i++) await new Promise((r) => setTimeout(r, 100));
  assert.match(log, /en écoute/, log);
  const { openDb } = await import("../server/db.mjs"), A = await import("../server/auth.mjs"), db = await openDb(); t.after(() => db.close());
  const now = Math.floor(Date.now() / 1000), tk = A.randomToken(), id = (await db.run("INSERT INTO users (email, name, pw_hash, must_change, totp_enabled, created_at, role) VALUES ('a@example.com', 'a', 'x', 0, 1, ?, 'admin')", now)).lastInsertRowid;
  await db.run("INSERT INTO sessions (id, user_id, stage, csrf, created, expires) VALUES (?, ?, 'ok', 'c', ?, ?)", A.sha256(tk), id, now, now + 3600);
  const admin = (p, o = {}) => fetch(site + p, { method: o.method || "GET", redirect: "manual", body: o.body, headers: { cookie: `__Host-sid=${tk}`, "x-csrf": "c", origin: site, "x-real-ip": "10.4.4.4", "user-agent": "Mozilla/5.0 test", ...(o.headers || {}) } });
  const form = (o) => ({ method: "POST", body: new URLSearchParams({ _csrf: "c", ...o }).toString(), headers: { "content-type": "application/x-www-form-urlencoded" } });
  const toggle = (pid, on) => admin("/admin/extensions/toggle", form({ id: pid, active: on ? "1" : "0" }));
  const click = () => fetch(`${site}/api/aff`, { method: "POST", headers: { "content-type": "application/json", origin: site, "x-real-ip": "10.5.5.5" }, body: JSON.stringify({ i: "0123456789ab" }) });
  let html = await (await admin("/admin/extensions")).text();
  for (const n of ["Monétisation", "Cache et CDN"]) assert.match(html, new RegExp(`${n}</strong>[\\s\\S]{0,200}class="pill ok">Actif`), n);
  assert.doesNotMatch(html, /<a href="\/admin\/(monetisation|cache)">[^<]*<\/a> <span class="muted">/, "plus listés parmi les modules du cœur");
  const dash = async () => await (await admin("/admin/dashboard")).text();
  assert.match(await dash(), /href="\/admin\/monetisation"/); assert.match(await dash(), /href="\/admin\/cache"/);
  assert.equal((await admin("/admin/monetisation")).status, 200); assert.equal((await admin("/admin/cache")).status, 200); assert.equal((await click()).status, 204);
  // désactivation
  assert.equal((await toggle("monetisation", false)).status, 303); assert.equal((await toggle("cache", false)).status, 303);
  for (const p of ["/admin/monetisation", "/admin/monetisation/catalog", "/admin/cache", "/admin/cache/cdn"]) assert.equal((await admin(p)).status, 404, p);
  const off = await dash(); assert.doesNotMatch(off, /href="\/admin\/monetisation"/); assert.doesNotMatch(off, /href="\/admin\/cache"/);
  assert.equal((await click()).status, 404, "comptage de clics fermé");
  assert.match(await (await admin("/admin/extensions")).text(), /Monétisation<\/strong>[\s\S]{0,200}class="pill warn"/);
  // réactivation
  await toggle("monetisation", true); await toggle("cache", true);
  assert.equal((await admin("/admin/monetisation")).status, 200); assert.equal((await admin("/admin/cache")).status, 200); assert.equal((await click()).status, 204);
  const ev = await db.all("SELECT event, detail FROM audit WHERE event LIKE 'plugin_%'"); assert.ok(ev.some((e) => e.event === "plugin_off" && e.detail === "monetisation") && ev.some((e) => e.event === "plugin_on" && e.detail === "cache"));
});
