// Plugins tiers et redémarrage du serveur : l'état (actif, réglages, empreintes) vit sur disque et doit survivre à un arrêt, y compris brutal.
// Les plugins actifs le restent, leur menu et leurs contributions au site aussi ; un fichier modifié pendant l'arrêt suspend le plugin ;
// un dossier déposé pendant l'arrêt est détecté (inactif) ; un plugin actif dont le dossier a disparu ne casse rien.
import { BASE } from "./helpers/seo-env.mjs";
import test from "node:test";
import assert from "node:assert/strict";
import { cpSync, mkdirSync, readFileSync, writeFileSync, existsSync, symlinkSync, rmSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { spawn } from "node:child_process";
import { createServer as netServer } from "node:net";
import { writeZip } from "../server/zip.mjs";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const copy = BASE;
cpSync(ROOT, copy, { recursive: true, filter: (s) => !/[\\/](node_modules|\.git|\.github|data|dist|releases|media|posts|\.env[^\\/]*|\.admin-initial[^\\/]*)$/.test(s) });
symlinkSync(join(ROOT, "node_modules"), join(copy, "node_modules")); for (const d of ["posts", "media"]) mkdirSync(join(copy, d), { recursive: true });
for (const f of ["plugins.json", "plugins-external.json", "previews.json"]) rmSync(join(copy, "config", f), { force: true });
rmSync(join(copy, "plugins"), { recursive: true, force: true }); mkdirSync(join(copy, "plugins"), { recursive: true });
writeFileSync(join(copy, "posts", "a.md"), "---\ntitle: Article A\ndate: 2026-01-01\n---\n\nTexte.\n");
const env = { ...process.env, DATA_DIR: join(copy, "data"), SMTP_USER: "", SMTP_TOKEN: "", DATABASE_URL: "", APP_KEY: "cd".repeat(32) };
const put = (id, files) => { for (const [n, c] of Object.entries(files)) { const p = join(copy, "plugins", id, n); mkdirSync(dirname(p), { recursive: true }); writeFileSync(p, typeof c === "string" ? c : JSON.stringify(c)); } };
const manifest = (id, o = {}) => ({ id, name: `Plugin ${id}`, version: "1.0.0", author: "Test", description: `Plugin d'essai ${id}`, permissions: [], ...o });
const pause = (ms) => new Promise((r) => setTimeout(r, ms));

test("Plugins tiers : après un redémarrage (propre ou brutal) tout est retrouvé, rien n'est réactivé ni perdu", async (t) => {
  const port = await new Promise((r) => { const s = netServer(); s.listen(0, "127.0.0.1", () => { const p = s.address().port; s.close(() => r(p)); }); }), site = `http://127.0.0.1:${port}`;
  let child = null;
  const start = async () => {
    let log = ""; child = spawn(process.execPath, ["--no-warnings", join(copy, "server", "server.mjs")], { cwd: copy, env: { ...env, PORT: String(port), SITE_URL: site } });
    child.stdout.on("data", (d) => (log += d)); child.stderr.on("data", (d) => (log += d));
    for (let i = 0; i < 100 && !/en écoute/.test(log); i++) await pause(100); assert.match(log, /en écoute/, log); return () => log;
  };
  const stop = async (sig) => { const c = child; if (!c || c.exitCode !== null) return; await new Promise((r) => { c.once("exit", r); c.kill(sig); }); };
  t.after(() => child?.kill("SIGKILL"));

  put("demo", {
    "plugin.json": manifest("demo", { permissions: ["admin-page", "read-content"], menu: { group: "outils", label: "Démo", icon: "puzzle" }, settings: [{ key: "msg", type: "text", label: "Message", default: "salut" }] }),
    "index.mjs": `export async function handle(event, payload, ctx) { if (event === "admin.page") return { title: "Tableau Démo", markdown: "Message : " + ctx.settings.msg + " (" + payload.posts.length + " article)" }; return null; }`,
  });
  put("modifie", { "plugin.json": manifest("modifie", { permissions: ["admin-page"], menu: { group: "outils", label: "Modifié", icon: "puzzle" } }), "index.mjs": `export const handle = (e) => e === "admin.page" ? { title: "Modifié", markdown: "version d'origine" } : null;` });
  put("disparu", { "plugin.json": manifest("disparu", { permissions: ["admin-page"], menu: { group: "outils", label: "Disparu", icon: "puzzle" } }), "index.mjs": `export const handle = (e) => e === "admin.page" ? { title: "Disparu", markdown: "ici" } : null;` });
  cpSync(join(ROOT, "docs", "exemples", "plugin-vitrine"), join(copy, "plugins", "vitrine"), { recursive: true });

  await start();
  const { openDb } = await import("../server/db.mjs"), A = await import("../server/auth.mjs"), db = await openDb(); t.after(() => db.close());
  const now = Math.floor(Date.now() / 1000), tk = A.randomToken(), uid = (await db.run("INSERT INTO users (email, name, pw_hash, must_change, totp_enabled, created_at, role) VALUES ('admin@example.com', 'admin', 'x', 0, 1, ?, 'admin')", now)).lastInsertRowid;
  await db.run("INSERT INTO sessions (id, user_id, stage, csrf, created, expires) VALUES (?, ?, 'ok', 'c', ?, ?)", A.sha256(tk), uid, now, now + 3600);
  const admin = (p, o = {}) => fetch(site + p, { method: o.method || "GET", redirect: "manual", body: o.body, headers: { cookie: `__Host-sid=${tk}`, "x-csrf": "c", origin: site, "x-real-ip": "10.5.5.5", "user-agent": "Mozilla/5.0 test", ...(o.headers || {}) } });
  const form = (o) => ({ method: "POST", body: new URLSearchParams({ _csrf: "c", ...o }).toString(), headers: { "content-type": "application/x-www-form-urlencoded" } });
  const page = async (p) => await (await admin(p)).text(), plug = (id, act) => admin(`/admin/extensions/plugin-${act}`, form({ id }));
  const dist = (p) => { try { return readFileSync(join(copy, "dist", p), "utf8"); } catch { return ""; } };
  const waitFor = async (fn, what) => { for (let i = 0; i < 100 && !fn(); i++) await pause(200); assert.ok(fn(), what); };

  // avant l'arrêt : trois plugins actifs, un importé par archive, des réglages changés, le site modifié par Vitrine
  for (const id of ["demo", "modifie", "disparu", "vitrine"]) assert.equal((await plug(id, "activate")).status, 303, id);
  assert.equal((await admin("/admin/ext/demo/settings", form({ msg: "réglage durable" }))).status, 303);
  const zip = writeZip([{ name: "plugin.json", data: Buffer.from(JSON.stringify(manifest("zippe", { permissions: ["admin-page"], menu: { group: "outils", label: "Zippé", icon: "puzzle" } }))) }, { name: "index.mjs", data: Buffer.from(`export const handle = (e) => e === "admin.page" ? { title: "Zip", markdown: "depuis une archive" } : null;`) }]);
  assert.equal((await admin("/admin/transfer/import", { method: "POST", body: zip, headers: { "content-type": "application/zip", "x-source": "plugin" } })).status, 200);
  assert.equal((await plug("zippe", "activate")).status, 303);
  await waitFor(() => /name="theme-color"/.test(dist("index.html")), "site modifié par Vitrine avant l'arrêt");
  assert.match(await page("/admin/ext/demo"), /Message : réglage durable/);
  const stateAvant = readFileSync(join(copy, "config", "plugins-external.json"), "utf8");

  // pendant l'arrêt : un fichier est modifié, un dossier disparaît, un autre est déposé
  await stop("SIGTERM");
  writeFileSync(join(copy, "plugins", "modifie", "index.mjs"), readFileSync(join(copy, "plugins", "modifie", "index.mjs"), "utf8") + "\n// modifié pendant l'arrêt\n");
  rmSync(join(copy, "plugins", "disparu"), { recursive: true, force: true });
  put("nouveau", { "plugin.json": manifest("nouveau", { permissions: ["admin-page"], menu: { group: "outils", label: "Nouveau", icon: "puzzle" } }), "index.mjs": `export const handle = () => ({ title: "N", markdown: "n" });` });

  const log1 = await start();
  assert.doesNotMatch(log1(), /Error|TypeError|ENOENT|uncaught/i, "démarrage propre malgré un dossier disparu : " + log1());
  assert.equal((await admin("/admin/dashboard")).status, 200, "la session survit au redémarrage");
  const html = await page("/admin/extensions");
  assert.match(html, /Plugin demo<\/strong>[\s\S]{0,300}Actif/, "demo reste actif"); assert.match(html, /Vitrine<\/strong>[\s\S]{0,300}Actif/, "Vitrine reste actif"); assert.match(html, /Plugin zippe<\/strong>[\s\S]{0,300}Actif/, "le plugin importé par archive reste actif");
  assert.match(html, /Plugin modifie<\/strong>[\s\S]{0,300}Suspendu/, "fichier modifié pendant l'arrêt : suspendu");
  assert.match(html, /Plugin nouveau<\/strong>[\s\S]{0,300}Inactif/, "dossier déposé pendant l'arrêt : détecté, jamais activé tout seul");
  assert.doesNotMatch(html, /Plugin disparu<\/strong>[\s\S]{0,300}Actif/, "dossier disparu : plus actif");
  const m = await page("/admin/dashboard");
  assert.match(m, /href="\/admin\/ext\/demo"[^>]*>Démo/, "menu de demo rétabli"); assert.match(m, /href="\/admin\/ext\/zippe"/, "menu du plugin importé rétabli");
  assert.doesNotMatch(m, /href="\/admin\/ext\/(modifie|nouveau|disparu)"/, "ni suspendu, ni inactif, ni disparu dans le menu");
  assert.match(await page("/admin/ext/demo"), /Message : réglage durable \(1 article\)/, "réglages conservés, plugin exécuté après redémarrage");
  assert.match(await page("/admin/ext/zippe"), /depuis une archive/);
  for (const id of ["modifie", "nouveau", "disparu"]) assert.equal((await admin(`/admin/ext/${id}`)).status, 404, `${id} : page fermée`);
  const stateApres = JSON.parse(readFileSync(join(copy, "config", "plugins-external.json"), "utf8")); assert.ok(stateApres.vitrine?.active || stateApres.vitrine?.enabled || JSON.stringify(stateApres).includes("vitrine"), "état de Vitrine conservé");
  assert.ok(JSON.stringify(stateApres).includes("zippe") && stateAvant.includes("demo"), "état toujours sur disque");

  // le site publié est toujours modifié par Vitrine, et une nouvelle publication reconstruit avec ses contributions
  assert.match(dist("index.html"), /name="theme-color"/, "contributions toujours présentes dans le site");
  assert.equal((await admin("/admin/posts/save", form({ isNew: "1", slug: "apres-redemarrage", title: "Après redémarrage", date: "2026-03-03", body: "Texte.", action: "publish" }))).status, 303);
  await waitFor(() => /Après redémarrage/.test(dist("plan/index.html")), "la page Plan du site de Vitrine est reconstruite après redémarrage avec le nouvel article");
  assert.match(dist("apres-redemarrage/index.html"), /Merci de votre lecture/, "bloc de fin d'article appliqué au nouvel article");

  // arrêt BRUTAL (SIGKILL, comme une coupure) : même résultat ; puis la suspension se lève par une réactivation volontaire
  await stop("SIGKILL"); await start();
  assert.match(await page("/admin/extensions"), /Plugin demo<\/strong>[\s\S]{0,300}Actif/, "arrêt brutal : demo reste actif");
  assert.match(await page("/admin/ext/demo"), /réglage durable/); assert.equal((await admin("/admin/ext/modifie")).status, 404, "toujours suspendu, jamais réactivé tout seul");
  assert.equal((await plug("modifie", "activate")).status, 303); assert.match(await page("/admin/ext/modifie"), /version d'origine/, "réactivation volontaire : nouvelle empreinte");
  await stop("SIGTERM"); await start(); assert.match(await page("/admin/ext/modifie"), /version d'origine/, "et elle survit à un nouveau redémarrage");
});
