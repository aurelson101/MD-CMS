// Plugins tiers (permissions « site-* ») avec le plugin Cache et CDN : la feuille de style d'un plugin est versionnée par son contenu (?v=),
// chaque régénération causée par un plugin (activation, réglages) purge le CDN, les pages d'administration des plugins ne sont jamais mises en cache,
// et sans le plugin Cache et CDN ni purge ni en-têtes de cache générés. Le CDN est un faux serveur Bunny local (EDGE_API_BUNNY).
import { BASE } from "./helpers/seo-env.mjs";
process.env.APP_KEY = "34".repeat(32);
import test from "node:test";
import assert from "node:assert/strict";
import { cpSync, mkdirSync, readFileSync, writeFileSync, existsSync, symlinkSync, rmSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { createServer as netServer } from "node:net";
import { createServer as httpServer } from "node:http";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const copy = BASE;
cpSync(ROOT, copy, { recursive: true, filter: (s) => !/[\\/](node_modules|\.git|\.github|data|dist|releases|media|posts|\.env[^\\/]*|\.admin-initial[^\\/]*)$/.test(s) });
symlinkSync(join(ROOT, "node_modules"), join(copy, "node_modules")); for (const d of ["posts", "media"]) mkdirSync(join(copy, d), { recursive: true });
for (const f of ["plugins.json", "plugins-external.json", "theme.json", "previews.json", "edge.json"]) rmSync(join(copy, "config", f), { force: true });
rmSync(join(copy, "plugins"), { recursive: true, force: true }); mkdirSync(join(copy, "plugins"), { recursive: true });
writeFileSync(join(copy, "posts", "a.md"), "---\ntitle: Article A\ndate: 2026-01-01\n---\n\nTexte.\n");
const pause = (ms) => new Promise((r) => setTimeout(r, ms));
const put = (id, files) => { for (const [n, c] of Object.entries(files)) { const p = join(copy, "plugins", id, n); mkdirSync(dirname(p), { recursive: true }); writeFileSync(p, typeof c === "string" ? c : JSON.stringify(c)); } };
put("teinte", {
  "plugin.json": { id: "teinte", name: "Teinte", version: "1.0.0", author: "Test", description: "Feuille de style réglable.", permissions: ["site-style"], settings: [{ key: "taille", type: "text", label: "Taille", default: "1rem" }] },
  "index.mjs": `export const handle = (e, p, ctx) => e === "site.build" ? { css: "body { font-size: " + String(ctx.settings.taille || "1rem").replace(/[^0-9a-z.%]/gi, "") + "; }" } : null;`,
});

test("Plugins tiers avec Cache et CDN : feuille versionnée, purge à chaque régénération, administration jamais en cache, rien sans le plugin", async (t) => {
  // faux CDN Bunny : compte les purges et vérifie le jeton
  const purges = []; const cdn = httpServer((req, res) => { purges.push({ url: req.url, key: req.headers.accesskey, method: req.method }); res.writeHead(204); res.end(); }); await new Promise((r) => cdn.listen(0, "127.0.0.1", r)); t.after(() => cdn.close());
  // réglages du CDN et jeton chiffré (même APP_KEY que le serveur)
  writeFileSync(join(copy, "config", "edge.json"), JSON.stringify({ nginx: { html: "cdn" }, cdn: { provider: "bunny", pullZoneId: "123", purgeOnBuild: true, sMaxAge: 3600 } }));
  const { setSecret } = await import("../edge/config.mjs"); setSecret("cdnToken", "jeton-de-test");
  const env = { ...process.env, DATA_DIR: join(copy, "data"), SMTP_USER: "", SMTP_TOKEN: "", DATABASE_URL: "", EDGE_API_BUNNY: `http://127.0.0.1:${cdn.address().port}` };
  const port = await new Promise((r) => { const s = netServer(); s.listen(0, "127.0.0.1", () => { const p = s.address().port; s.close(() => r(p)); }); }), site = `http://127.0.0.1:${port}`;
  let log = ""; const child = spawn(process.execPath, ["--no-warnings", join(copy, "server", "server.mjs")], { cwd: copy, env: { ...env, PORT: String(port), SITE_URL: site } });
  child.stdout.on("data", (d) => (log += d)); child.stderr.on("data", (d) => (log += d)); t.after(() => child.kill("SIGKILL"));
  for (let i = 0; i < 100 && !/en écoute/.test(log); i++) await pause(100); assert.match(log, /en écoute/, log);
  const { openDb } = await import("../server/db.mjs"), A = await import("../server/auth.mjs"), db = await openDb(); t.after(() => db.close());
  const now = Math.floor(Date.now() / 1000), tk = A.randomToken(), uid = (await db.run("INSERT INTO users (email, name, pw_hash, must_change, totp_enabled, created_at, role) VALUES ('admin@example.com', 'admin', 'x', 0, 1, ?, 'admin')", now)).lastInsertRowid;
  await db.run("INSERT INTO sessions (id, user_id, stage, csrf, created, expires) VALUES (?, ?, 'ok', 'c', ?, ?)", A.sha256(tk), uid, now, now + 3600);
  const admin = (p, o = {}) => fetch(site + p, { method: o.method || "GET", redirect: "manual", body: o.body, headers: { cookie: `__Host-sid=${tk}`, "x-csrf": "c", origin: site, "x-real-ip": "10.8.8.8", "user-agent": "Mozilla/5.0 test", ...(o.headers || {}) } });
  const form = (o) => ({ method: "POST", body: new URLSearchParams({ _csrf: "c", ...o }).toString(), headers: { "content-type": "application/x-www-form-urlencoded" } });
  const dist = (p) => { try { return readFileSync(join(copy, "dist", p), "utf8"); } catch { return ""; } };
  const waitFor = async (fn, what, n = 100) => { for (let i = 0; i < n && !fn(); i++) await pause(200); assert.ok(fn(), what); };
  const cssHash = () => /href="\/plugins\/teinte\.css\?v=([0-9a-f]{8})"/.exec(dist("index.html"))?.[1];

  // 1. Cache et CDN actif par défaut : une publication purge le CDN (jeton et identifiant de zone corrects)
  assert.match(await (await admin("/admin/extensions")).text(), /Cache et CDN[\s\S]{0,300}Actif/);
  assert.equal((await admin("/admin/publish", form({}))).status, 303);
  await waitFor(() => purges.length >= 1, "purge après la publication", 100);
  assert.deepEqual([purges[0].method, purges[0].url, purges[0].key], ["POST", "/pullzone/123/purgeCache", "jeton-de-test"]);
  const apresPublication = purges.length;

  // 2. un plugin qui modifie le site : la régénération qu'il provoque purge le CDN, la feuille est versionnée par son contenu
  assert.equal((await admin("/admin/extensions/plugin-activate", form({ id: "teinte" }))).status, 303);
  await waitFor(() => cssHash() && existsSync(join(copy, "dist", "plugins", "teinte.css")), "feuille du plugin publiée");
  const v1 = cssHash(), css1 = dist("plugins/teinte.css"); assert.match(css1, /font-size: 1rem/); assert.equal(createHash("md5").update(css1).digest("hex").slice(0, 8), v1, "?v= = empreinte du contenu publié");
  await waitFor(() => purges.length > apresPublication, "purge après l'activation du plugin", 100);
  const apresActivation = purges.length;
  const ht = dist(".htaccess"); assert.match(ht, /s-maxage=3600/, "en-têtes de cache générés (mode CDN)"); assert.match(ht, /\(css\|js\)\$[\s\S]{0,60}max-age=31536000, immutable/, "feuilles : un an, immuables (sûr car l'adresse change avec le contenu)");
  // 3. réglage modifié : nouvelle adresse ?v=, contenu à jour, nouvelle purge
  assert.equal((await admin("/admin/ext/teinte/settings", form({ taille: "2rem" }))).status, 303);
  await waitFor(() => cssHash() && cssHash() !== v1, "nouvelle empreinte après changement de réglage");
  const v2 = cssHash(), css2 = dist("plugins/teinte.css"); assert.match(css2, /font-size: 2rem/); assert.equal(createHash("md5").update(css2).digest("hex").slice(0, 8), v2); assert.notEqual(v1, v2, "l'ancienne adresse n'est plus référencée");
  await waitFor(() => purges.length > apresActivation, "purge après le changement de réglage", 100);
  // 4. l'administration d'un plugin n'est jamais mise en cache (ni navigateur, ni CDN)
  for (const p of ["/admin/extensions", "/admin/dashboard"]) { const r = await admin(p); assert.match(r.headers.get("cache-control") || "", /no-store/, `${p} : no-store`); await r.text(); }

  // 5. sans le plugin Cache et CDN : plus d'en-têtes de cache générés et plus de purge, même si un plugin régénère le site
  assert.equal((await admin("/admin/extensions/toggle", form({ id: "cache", active: "0" }))).status, 303);
  await pause(1500); const avant = purges.length;
  cpSync(join(ROOT, "docs", "exemples", "plugin-vitrine"), join(copy, "plugins", "vitrine"), { recursive: true });
  assert.equal((await admin("/admin/extensions/plugin-activate", form({ id: "vitrine" }))).status, 303);
  await waitFor(() => /name="theme-color"/.test(dist("index.html")), "site régénéré avec le plugin Cache et CDN désactivé");
  await waitFor(() => !/Cache-Control/.test(dist(".htaccess")), "plus d'en-têtes de cache dans .htaccess");
  await pause(12_000); assert.equal(purges.length, avant, "aucune purge quand le plugin Cache et CDN est désactivé");
  assert.match(dist("index.html"), new RegExp(`/plugins/teinte\\.css\\?v=${v2}`), "les contributions des plugins restent servies sans le plugin de cache");
});
