// Thèmes déposés à la main dans un dossier (comme WordPress) : détectés à l'affichage, activables, supprimables ; thèmes cassés ou hostiles signalés et jamais activés.
import { BASE } from "./helpers/seo-env.mjs";
import test from "node:test";
import assert from "node:assert/strict";
import { cpSync, mkdirSync, readFileSync, writeFileSync, existsSync, symlinkSync, rmSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { spawn } from "node:child_process";
import { createServer } from "node:net";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const copy = BASE;
cpSync(ROOT, copy, { recursive: true, filter: (s) => !/[\\/](node_modules|\.git|\.github|data|dist|releases|media|posts|\.env[^\\/]*|\.admin-initial[^\\/]*)$/.test(s) });
symlinkSync(join(ROOT, "node_modules"), join(copy, "node_modules")); for (const d of ["posts", "media"]) mkdirSync(join(copy, d), { recursive: true });
for (const f of ["plugins.json", "theme.json", "previews.json"]) rmSync(join(copy, "config", f), { force: true });
writeFileSync(join(copy, "posts", "a.md"), "---\ntitle: A\ndate: 2026-01-01\n---\n\nTexte.\n");
const env = { ...process.env, DATA_DIR: join(copy, "data"), SMTP_USER: "", SMTP_TOKEN: "", DATABASE_URL: "" };
const drop = (root, id, edit = (m) => m, extra = {}) => { // copie du thème Aérien sous un autre identifiant
  const dir = join(copy, root, id); rmSync(dir, { recursive: true, force: true }); cpSync(join(copy, "themes", "aerien"), dir, { recursive: true });
  const m = JSON.parse(readFileSync(join(dir, "theme.json"), "utf8")); writeFileSync(join(dir, "theme.json"), JSON.stringify(edit({ ...m, id, name: `Thème ${id}` })));
  for (const [f, c] of Object.entries(extra)) writeFileSync(join(dir, f), c); return dir;
};
test("Thèmes déposés dans un dossier : détection, activation, génération, suppression ; cassés ou hostiles refusés", async (t) => {
  const port = await new Promise((r) => { const s = createServer(); s.listen(0, "127.0.0.1", () => { const p = s.address().port; s.close(() => r(p)); }); }), site = `http://127.0.0.1:${port}`;
  const child = spawn(process.execPath, ["--no-warnings", join(copy, "server", "server.mjs")], { cwd: copy, env: { ...env, PORT: String(port), SITE_URL: site } }); let log = "";
  child.stdout.on("data", (d) => (log += d)); child.stderr.on("data", (d) => (log += d)); t.after(() => child.kill("SIGTERM"));
  for (let i = 0; i < 100 && !/en écoute/.test(log); i++) await new Promise((r) => setTimeout(r, 100));
  const { openDb } = await import("../server/db.mjs"), A = await import("../server/auth.mjs"), db = await openDb(); t.after(() => db.close());
  const now = Math.floor(Date.now() / 1000), tk = A.randomToken(), id = (await db.run("INSERT INTO users (email, name, pw_hash, must_change, totp_enabled, created_at, role) VALUES ('a@example.com', 'a', 'x', 0, 1, ?, 'admin')", now)).lastInsertRowid;
  await db.run("INSERT INTO sessions (id, user_id, stage, csrf, created, expires) VALUES (?, ?, 'ok', 'c', ?, ?)", A.sha256(tk), id, now, now + 3600);
  const admin = (p, o = {}) => fetch(site + p, { method: o.method || "GET", redirect: "manual", body: o.body, headers: { cookie: `__Host-sid=${tk}`, "x-csrf": "c", origin: site, "x-real-ip": "10.4.4.4", "user-agent": "Mozilla/5.0 test", ...(o.headers || {}) } });
  const form = (o) => ({ method: "POST", body: new URLSearchParams({ _csrf: "c", ...o }).toString(), headers: { "content-type": "application/x-www-form-urlencoded" } });
  const page = async () => await (await admin("/admin/themes")).text(), loc = (r) => decodeURIComponent(r.headers.get("location") || "");
  const dist = (p) => { try { return readFileSync(join(copy, "dist", p), "utf8"); } catch { return ""; } };
  const wait = async (fn, what) => { for (let i = 0; i < 100; i++) { if (fn()) return; await new Promise((r) => setTimeout(r, 200)); } assert.fail(what); };

  // 1. dossier déposé dans data/themes/ : détecté sans redémarrage, comme un thème importé
  let html = await page(); assert.doesNotMatch(html, /Thème mon-theme/);
  drop("data/themes", "mon-theme"); html = await page(); assert.match(html, /Thème mon-theme/, "détecté dès l'affichage suivant");
  assert.match(html, /Thème mon-theme<\/strong>[\s\S]{0,400}(?!Livré)/);
  // 2. activation → le site est régénéré avec ce thème
  let r = await admin("/admin/themes/activate", form({ id: "mon-theme" })); assert.equal(r.status, 303); assert.equal(JSON.parse(readFileSync(join(copy, "config", "theme.json"), "utf8")).active, "mon-theme");
  await wait(() => existsSync(join(copy, "dist", "themes", "mon-theme", "style.css")) && /themes\/mon-theme\/style\.css/.test(dist("index.html")), "génération avec le thème déposé");
  // 3. thème actif : suppression refusée ; un autre thème activé, elle réussit et le dossier disparaît
  r = await admin("/admin/themes/delete", form({ id: "mon-theme" })); assert.match(loc(r), /e=.*actif/); assert.ok(existsSync(join(copy, "data", "themes", "mon-theme")));
  await admin("/admin/themes/activate", form({ id: "classic" })); r = await admin("/admin/themes/delete", form({ id: "mon-theme" })); assert.equal(r.status, 303); assert.ok(!existsSync(join(copy, "data", "themes", "mon-theme")), "dossier supprimé"); assert.doesNotMatch(await page(), /Thème mon-theme/);
  // 4. dossier déposé dans themes/ (dossier des thèmes livrés) : détecté et activable, mais compté comme livré (non supprimable depuis l'interface)
  drop("themes", "depose"); html = await page(); assert.match(html, /Thème depose/); r = await admin("/admin/themes/activate", form({ id: "depose" })); assert.equal(r.status, 303); await admin("/admin/themes/activate", form({ id: "classic" }));
  r = await admin("/admin/themes/delete", form({ id: "depose" })); assert.match(loc(r), /e=/, "un thème de themes/ ne se supprime pas depuis l'interface"); rmSync(join(copy, "themes", "depose"), { recursive: true, force: true }); assert.doesNotMatch(await page(), /Thème depose/, "retiré à la main : disparaît");
  // 5. thèmes cassés ou hostiles : signalés, jamais activables, supprimables
  drop("data/themes", "script-dans-layout", (m) => m, { "layout.html": readFileSync(join(copy, "themes", "aerien", "layout.html"), "utf8") + "<script>alert(1)</script>" });
  drop("data/themes", "css-externe", (m) => m, { "style.css": '@import url("https://evil.example/x.css"); body{background:url(https://evil.example/p.png)}' });
  const wrong = drop("data/themes", "mauvais-id"); writeFileSync(join(wrong, "theme.json"), JSON.stringify({ ...JSON.parse(readFileSync(join(wrong, "theme.json"), "utf8")), id: "autre-id" }));
  mkdirSync(join(copy, "data", "themes", "vide"), { recursive: true }); writeFileSync(join(copy, "data", "themes", "vide", "theme.json"), "{pas du json");
  html = await page(); for (const n of ["script-dans-layout", "css-externe", "mauvais-id", "vide"]) { assert.match(html, new RegExp(`${n}</strong>[\\s\\S]{0,300}Thème invalide`), `${n} signalé comme invalide`); r = await admin("/admin/themes/activate", form({ id: n })); assert.match(loc(r), /e=/, `${n} refusé à l'activation`); }
  assert.equal(JSON.parse(readFileSync(join(copy, "config", "theme.json"), "utf8")).active, "classic", "aucun thème invalide activé");
  for (const n of ["script-dans-layout", "css-externe", "mauvais-id", "vide"]) { r = await admin("/admin/themes/delete", form({ id: n })); assert.equal(r.status, 303); assert.ok(!existsSync(join(copy, "data", "themes", n)), `${n} supprimé`); }
  // 6. thème cassé dans themes/ : doit être visible aussi (sinon l'administrateur cherche pourquoi son thème n'apparaît pas)
  mkdirSync(join(copy, "themes", "casse"), { recursive: true }); writeFileSync(join(copy, "themes", "casse", "theme.json"), "{pas du json"); assert.match(await page(), /casse<\/strong>[\s\S]{0,300}Thème invalide/, "un thème cassé déposé dans themes/ est signalé"); rmSync(join(copy, "themes", "casse"), { recursive: true, force: true });
  // 7. identifiants hostiles
  for (const bad of ["../../etc", "..", "a/b", "A B", "classic/../x"]) { r = await admin("/admin/themes/delete", form({ id: bad })); assert.match(loc(r), /e=/, bad); r = await admin("/admin/themes/activate", form({ id: bad })); assert.match(loc(r), /e=/, bad); }
  assert.ok(existsSync(join(copy, "themes", "classic", "theme.json")) && existsSync(join(copy, "themes", "aerien", "theme.json")), "thèmes livrés intacts");
});
