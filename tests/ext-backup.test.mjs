// Plugins tiers et sauvegarde : une restauration sur une machine neuve (code redéployé, sauvegarde extraite) retrouve les plugins importés par archive,
// leurs réglages, l'état actif et les thèmes importés ; un plugin déposé à la main dans plugins/ (code redéployé par vos soins) se réactive tout seul
// quand son dossier revient à l'identique, et son absence ne casse rien.
import { BASE } from "./helpers/seo-env.mjs";
import test from "node:test";
import assert from "node:assert/strict";
import { cpSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync, existsSync, symlinkSync, rmSync, realpathSync, readdirSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { spawn, execFileSync } from "node:child_process";
import { createServer as netServer } from "node:net";
import { writeZip } from "../server/zip.mjs";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const pause = (ms) => new Promise((r) => setTimeout(r, ms));
const SKIP = /[\\/](node_modules|\.git|\.github|data|dist|releases|media|posts|\.env[^\\/]*|\.admin-initial[^\\/]*)$/;
const prepare = (dir) => {
  cpSync(ROOT, dir, { recursive: true, filter: (s) => !SKIP.test(s) }); symlinkSync(join(ROOT, "node_modules"), join(dir, "node_modules"));
  for (const d of ["posts", "media", "data"]) mkdirSync(join(dir, d), { recursive: true });
  for (const f of ["plugins.json", "plugins-external.json", "theme.json", "previews.json", "edge.json", "backup.json"]) rmSync(join(dir, "config", f), { force: true });
  rmSync(join(dir, "plugins"), { recursive: true, force: true }); mkdirSync(join(dir, "plugins"), { recursive: true });
};
const A = BASE, B = realpathSync(mkdtempSync(join(tmpdir(), "mdcms-restore-")));
prepare(A); prepare(B);
writeFileSync(join(A, "posts", "a.md"), "---\ntitle: Article A\ndate: 2026-01-01\n---\n\nTexte.\n");
const put = (root, id, files) => { for (const [n, c] of Object.entries(files)) { const p = join(root, "plugins", id, n); mkdirSync(dirname(p), { recursive: true }); writeFileSync(p, typeof c === "string" ? c : JSON.stringify(c)); } };
put(A, "teinte", {
  "plugin.json": { id: "teinte", name: "Teinte", version: "1.0.0", author: "Test", description: "Feuille de style réglable.", permissions: ["site-style"], settings: [{ key: "taille", type: "text", label: "Taille", default: "1rem" }] },
  "index.mjs": `export const handle = (e, p, ctx) => e === "site.build" ? { css: "body { font-size: " + String(ctx.settings.taille || "1rem").replace(/[^0-9a-z.%]/gi, "") + "; }" } : null;`,
});
const theme = join(A, "data", "themes", "maison"); mkdirSync(theme, { recursive: true });
writeFileSync(join(theme, "theme.json"), JSON.stringify({ id: "maison", name: "Maison", version: "1.0.0", author: "Test", description: "Thème importé." }));
writeFileSync(join(theme, "layout.html"), '<div class="wrap">{{{nav}}}<main id="main">{{{content}}}</main><footer>{{{footer}}}</footer></div>'); writeFileSync(join(theme, "style.css"), "body{max-width:50rem;margin:auto}");

const serve = async (root, t) => {
  const port = await new Promise((r) => { const s = netServer(); s.listen(0, "127.0.0.1", () => { const p = s.address().port; s.close(() => r(p)); }); }), site = `http://127.0.0.1:${port}`;
  const env = { ...process.env, DATA_DIR: join(root, "data"), APP_KEY: "56".repeat(32), SMTP_USER: "", SMTP_TOKEN: "", DATABASE_URL: "", PORT: String(port), SITE_URL: site }; delete env.BACKUP_DIR;
  let log = ""; const child = spawn(process.execPath, ["--no-warnings", join(root, "server", "server.mjs")], { cwd: root, env });
  child.stdout.on("data", (d) => (log += d)); child.stderr.on("data", (d) => (log += d)); t.after(() => child.kill("SIGKILL"));
  for (let i = 0; i < 100 && !/en écoute/.test(log); i++) await pause(100); assert.match(log, /en écoute/, log);
  const { openDb } = await import("../server/db.mjs"), Au = await import("../server/auth.mjs");
  // le module de base de données lit DATA_DIR au chargement : on ouvre directement le fichier de CETTE instance
  const { DatabaseSync } = await import("node:sqlite"); const db = new DatabaseSync(join(root, "data", "blog.db"));
  const now = Math.floor(Date.now() / 1000), tk = Au.randomToken();
  const uid = db.prepare("INSERT INTO users (email, name, pw_hash, must_change, totp_enabled, created_at, role) VALUES ('admin@example.com', 'admin', 'x', 0, 1, ?, 'admin')").run(now).lastInsertRowid;
  db.prepare("INSERT INTO sessions (id, user_id, stage, csrf, created, expires) VALUES (?, ?, 'ok', 'c', ?, ?)").run(Au.sha256(tk), uid, now, now + 3600); db.close();
  void openDb;
  const admin = (p, o = {}) => fetch(site + p, { method: o.method || "GET", redirect: "manual", body: o.body, headers: { cookie: `__Host-sid=${tk}`, "x-csrf": "c", origin: site, "x-real-ip": "10.9.9.9", "user-agent": "Mozilla/5.0 test", ...(o.headers || {}) } });
  const form = (o) => ({ method: "POST", body: new URLSearchParams({ _csrf: "c", ...o }).toString(), headers: { "content-type": "application/x-www-form-urlencoded" } });
  return { admin, form, child, text: async (p) => await (await admin(p)).text(), stop: () => new Promise((r) => { child.once("exit", r); child.kill("SIGTERM"); }), dist: (p) => { try { return readFileSync(join(root, "dist", p), "utf8"); } catch { return ""; } } };
};

test("Plugins tiers et sauvegarde : restauration sur une machine neuve", async (t) => {
  // ---------- machine A : plugins et thème installés, puis sauvegarde ----------
  const a = await serve(A, t);
  const waitFor = async (fn, what) => { for (let i = 0; i < 100 && !fn(); i++) await pause(200); assert.ok(fn(), what); };
  const zip = writeZip([{ name: "plugin.json", data: Buffer.from(JSON.stringify({ id: "importe", name: "Importé", version: "1.0.0", author: "Test", description: "Installé par archive.", permissions: ["admin-page"], menu: { group: "outils", label: "Importé", icon: "puzzle" }, settings: [{ key: "msg", type: "text", label: "Message", default: "défaut" }] })) }, { name: "index.mjs", data: Buffer.from(`export const handle = (e, p, ctx) => e === "admin.page" ? { title: "Importé", markdown: "Message : " + ctx.settings.msg } : null;`) }]);
  assert.equal((await a.admin("/admin/transfer/import", { method: "POST", body: zip, headers: { "content-type": "application/zip", "x-source": "plugin" } })).status, 200);
  for (const id of ["importe", "teinte"]) assert.equal((await a.admin("/admin/extensions/plugin-activate", a.form({ id }))).status, 303, id);
  assert.equal((await a.admin("/admin/ext/importe/settings", a.form({ msg: "réglage à retrouver" }))).status, 303);
  assert.equal((await a.admin("/admin/ext/teinte/settings", a.form({ taille: "2rem" }))).status, 303);
  assert.equal((await a.admin("/admin/themes/activate", a.form({ id: "maison" }))).status, 303);
  await waitFor(() => /themes\/maison\/style\.css/.test(a.dist("index.html")) && /font-size: 2rem/.test(a.dist("plugins/teinte.css")), "site A généré");
  await a.stop();
  const sauve = execFileSync(process.execPath, ["--no-warnings", "--input-type=module", "-e", "const m = await import('./backup/run.mjs'); console.log(JSON.stringify(m.createLocalSet('2026-12-20').files.map((f) => f.name)));"], { cwd: A, env: { ...process.env, DATA_DIR: join(A, "data"), APP_KEY: "56".repeat(32), BACKUP_DIR: "" } }).toString();
  const names = JSON.parse(sauve.trim().split("\n").at(-1)); for (const n of ["content-2026-12-20.tar.gz", "extras-2026-12-20.tar.gz", "manifest-2026-12-20.json"]) assert.ok(names.includes(n), `${n} dans le jeu : ${names}`);
  const bak = join(A, "data", "backups");

  // ---------- machine B : code redéployé (sans plugins/ ni données), puis restauration de la sauvegarde ----------
  execFileSync("tar", ["xzf", join(bak, "content-2026-12-20.tar.gz"), "-C", B]);
  execFileSync("tar", ["xzf", join(bak, "extras-2026-12-20.tar.gz"), "-C", join(B, "data")]);
  const b = await serve(B, t);
  let html = await b.text("/admin/extensions");
  assert.match(html, /Importé<\/strong>[\s\S]{0,300}Actif/, "le plugin importé par archive est restauré et actif");
  assert.match(await b.text("/admin/ext/importe"), /Message : réglage à retrouver/, "ses réglages sont restaurés et il s'exécute");
  assert.match(await b.text("/admin/themes"), /Maison<\/strong>[\s\S]{0,300}Actif/, "le thème importé est restauré et actif"); assert.equal(JSON.parse(readFileSync(join(B, "config", "theme.json"), "utf8")).active, "maison");
  assert.doesNotMatch(html, /Teinte<\/strong>[\s\S]{0,300}Actif/, "plugin déposé dans plugins/ et non redéployé : pas actif, sans erreur");
  assert.equal((await b.admin("/admin/dashboard")).status, 200);
  // le dossier déposé revient à l'identique (redéploiement) : il se réactive tout seul, avec ses réglages
  cpSync(join(A, "plugins", "teinte"), join(B, "plugins", "teinte"), { recursive: true });
  assert.match(await b.text("/admin/extensions"), /Teinte<\/strong>[\s\S]{0,300}Actif/, "dossier revenu à l'identique : actif");
  assert.equal((await b.admin("/admin/publish", b.form({}))).status, 303);
  await waitFor(() => /themes\/maison\/style\.css/.test(b.dist("index.html")) && /font-size: 2rem/.test(b.dist("plugins/teinte.css")), "site B généré avec le thème importé et le réglage restauré");
});
