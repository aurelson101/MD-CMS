// Plugins tiers (permissions « site-* ») avec un thème personnalisé actif : les contributions suivent le thème, jamais l'inverse.
// Trois cas : un thème livré (Aérien), un thème personnalisé complet (déposé dans data/themes/), un thème minimal sans emplacement « footer » ni « sidebar ».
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
const env = { ...process.env, DATA_DIR: join(copy, "data"), SMTP_USER: "", SMTP_TOKEN: "", DATABASE_URL: "", APP_KEY: "ef".repeat(32) };
const pause = (ms) => new Promise((r) => setTimeout(r, ms));
const theme = (id, layout, css) => { const d = join(copy, "data", "themes", id); mkdirSync(d, { recursive: true }); writeFileSync(join(d, "theme.json"), JSON.stringify({ id, name: `Thème ${id}`, version: "1.0.0", author: "Test", description: "Thème d'essai." })); writeFileSync(join(d, "layout.html"), layout); if (css) writeFileSync(join(d, "style.css"), css); };
theme("complet", '<div class="wrap"><header><a href="/" class="brand">{{site.title}}</a></header>{{{nav}}}<div class="{{layout_class}}"><main id="main">{{{content}}}</main><aside>{{{sidebar_right}}}</aside></div><footer>{{{footer}}}</footer></div>', "body{max-width:60rem;margin:auto}");
theme("minimal", '<div class="wrap"><a href="/">{{site.title}}</a>{{{nav}}}<main id="main">{{{content}}}</main></div>', "body{margin:0}");

test("Plugins tiers : contributions au site avec un thème livré, un thème personnalisé complet et un thème minimal", async (t) => {
  const port = await new Promise((r) => { const s = netServer(); s.listen(0, "127.0.0.1", () => { const p = s.address().port; s.close(() => r(p)); }); }), site = `http://127.0.0.1:${port}`;
  let log = ""; const child = spawn(process.execPath, ["--no-warnings", join(copy, "server", "server.mjs")], { cwd: copy, env: { ...env, PORT: String(port), SITE_URL: site } });
  child.stdout.on("data", (d) => (log += d)); child.stderr.on("data", (d) => (log += d)); t.after(() => child.kill("SIGKILL"));
  for (let i = 0; i < 100 && !/en écoute/.test(log); i++) await pause(100); assert.match(log, /en écoute/, log);
  const { openDb } = await import("../server/db.mjs"), A = await import("../server/auth.mjs"), db = await openDb(); t.after(() => db.close());
  const now = Math.floor(Date.now() / 1000), tk = A.randomToken(), uid = (await db.run("INSERT INTO users (email, name, pw_hash, must_change, totp_enabled, created_at, role) VALUES ('admin@example.com', 'admin', 'x', 0, 1, ?, 'admin')", now)).lastInsertRowid;
  await db.run("INSERT INTO sessions (id, user_id, stage, csrf, created, expires) VALUES (?, ?, 'ok', 'c', ?, ?)", A.sha256(tk), uid, now, now + 3600);
  const admin = (p, o = {}) => fetch(site + p, { method: o.method || "GET", redirect: "manual", body: o.body, headers: { cookie: `__Host-sid=${tk}`, "x-csrf": "c", origin: site, "x-real-ip": "10.6.6.6", "user-agent": "Mozilla/5.0 test", ...(o.headers || {}) } });
  const form = (o) => ({ method: "POST", body: new URLSearchParams({ _csrf: "c", ...o }).toString(), headers: { "content-type": "application/x-www-form-urlencoded" } });
  const dist = (p) => { try { return readFileSync(join(copy, "dist", p), "utf8"); } catch { return ""; } };
  const waitFor = async (fn, what) => { for (let i = 0; i < 100 && !fn(); i++) await pause(200); assert.ok(fn(), what); };
  const setTheme = async (id) => { assert.equal((await admin("/admin/themes/activate", form({ id }))).status, 303, id); await waitFor(() => new RegExp(`themes/${id}/style\\.css`).test(dist("index.html")) || id === "classic", `site généré avec le thème ${id}`); };

  cpSync(join(ROOT, "docs", "exemples", "plugin-vitrine"), join(copy, "plugins", "vitrine"), { recursive: true });
  assert.equal((await admin("/admin/extensions/plugin-activate", form({ id: "vitrine" }))).status, 303);
  await waitFor(() => /name="theme-color"/.test(dist("index.html")), "site modifié avec le thème par défaut");

  const verifie = (id, { pied }) => {
    const idx = dist("index.html"), art = dist("a/index.html"), plan = dist("plan/index.html"), notes = dist("notes-internes/index.html");
    assert.match(idx, /name="theme-color" content="#0b64a8"/, `${id} : balise d'en-tête`);
    assert.match(idx, /<link rel="stylesheet" href="\/plugins\/vitrine\.css\?v=/, `${id} : feuille de style du plugin`); assert.ok(existsSync(join(copy, "dist", "plugins", "vitrine.css")), `${id} : feuille écrite`);
    assert.ok(idx.indexOf("/plugins/vitrine.css") > idx.lastIndexOf('rel="stylesheet" href="/style.css'), `${id} : la feuille du plugin vient après la feuille de base`);
    if (id !== "classic") assert.ok(idx.indexOf("/plugins/vitrine.css") > idx.indexOf(`/themes/${id}/style.css`), `${id} : la feuille du plugin vient après celle du thème (elle peut la nuancer)`);
    if (id !== "classic") assert.match(idx, new RegExp(`themes/${id}/style\\.css`), `${id} : feuille du thème conservée`);
    assert.match(art, /Merci de votre lecture/, `${id} : fin d'article (dans le contenu, donc toujours présent)`);
    assert.match(plan, /Article A/, `${id} : page du plugin rendue dans le gabarit du thème`); assert.match(notes, /noindex/, `${id} : page noindex`);
    assert.equal(/Site publié avec <a[^>]*>MD-CMS/.test(idx), pied, `${id} : mention de pied de page ${pied ? "présente" : "absente (le thème n'a pas d'emplacement footer)"}`);
    for (const f of [idx, art, plan]) { assert.doesNotMatch(f, /<script[^>]*>[^<]*(vitrine|plugin)/i, `${id} : aucun script de plugin`); assert.doesNotMatch(f.replace(/<script[\s\S]*?<\/script>/g, ""), /\{\{|\}\}/, `${id} : aucun gabarit non rempli`); }
    assert.equal(/class="plugin-block"/.test(idx), pied, `${id} : bloc de plugin présent seulement si le thème a l'emplacement footer`);
    if (id !== "classic") assert.match(plan, new RegExp(`themes/${id}/style\\.css`), `${id} : la page du plugin porte aussi le thème`);
  };
  verifie("classic", { pied: true });
  await setTheme("aerien"); verifie("aerien", { pied: true });
  await setTheme("complet"); verifie("complet", { pied: true });
  await setTheme("minimal"); verifie("minimal", { pied: false });
  // retour à un thème avec emplacements : tout revient, sans réactiver le plugin
  await setTheme("complet"); verifie("complet", { pied: true });
  // un thème supprimé ou cassé ne bloque ni le site ni le plugin : retour au thème par défaut, contributions conservées
  await setTheme("classic"); assert.equal((await admin("/admin/themes/delete", form({ id: "complet" }))).status, 303);
  await admin("/admin/themes/delete", form({ id: "minimal" })); verifie("classic", { pied: true });
  assert.match(await (await admin("/admin/extensions")).text(), /Vitrine<\/strong>[\s\S]{0,300}Actif[\s\S]{0,3000}dernière génération/);
});
