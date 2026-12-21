// Menu de l'administration : modèle déclaratif (droits, rubrique ouverte, pastilles), registre pour les futures extensions, et parcours réel de chaque rubrique.
import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, realpathSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { spawn } from "node:child_process";
import { createServer } from "node:net";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const dataDir = realpathSync(mkdtempSync(join(tmpdir(), "mdcms-menu-"))); process.env.DATA_DIR = dataDir;
// DATA_DIR doit être posé AVANT le premier import qui lit la configuration (le dossier de données est figé à l'import)
const { menuModel, registerMenuItem, resetMenuPlugins, allAreas, ICONS } = await import("../server/menu.mjs");
const { ROLE_AREAS, canArea } = await import("../server/views.mjs");
const as = (role) => ({ role }), can = (role) => (a) => canArea(as(role), a);
const flat = (m) => m.flatMap((g) => (g.items ? g.items.map((i) => i.area) : [g.area]));

test("Menu : l'administrateur voit tout, l'éditeur et le modérateur seulement leurs rubriques", () => {
  const admin = flat(menuModel({ active: "", can: can("admin") }));
  for (const a of ["dashboard", "posts", "comments", "themes", "extensions", "transfer", "users", "settings", "waf", "sauvegardes", "audit"]) assert.ok(admin.includes(a), a);
  assert.ok(!admin.includes("migration"), "« Migration WordPress » n'apparaît que si le plugin est actif");
  const ed = flat(menuModel({ active: "", can: can("editor") })), mod = flat(menuModel({ active: "", can: can("moderator") }));
  assert.deepEqual(ed.filter((a) => !ROLE_AREAS.editor.has(a)), [], "l'éditeur ne voit aucune rubrique qui lui est refusée");
  assert.deepEqual(mod.filter((a) => !ROLE_AREAS.moderator.has(a)), []);
  for (const a of ["users", "settings", "waf", "migration", "transfer", "extensions", "themes", "securite"]) { assert.ok(!ed.includes(a), `éditeur : ${a}`); assert.ok(!mod.includes(a), `modérateur : ${a}`); }
  assert.ok(mod.includes("comments") && mod.includes("profile") && ed.includes("posts") && ed.includes("media"));
  assert.equal(new Set(admin).size, admin.length, "aucune rubrique en double");
  assert.ok(menuModel({ active: "", can: can("moderator") }).every((g) => !g.items || g.items.length > 0), "pas de groupe vide");
});
test("Menu : le groupe de la rubrique courante est ouvert, la pastille de modération suit, chaque icône existe", () => {
  const m = menuModel({ active: "transfer", pending: 3, can: can("admin") });
  assert.equal(m.find((g) => g.id === "outils").open, true); assert.equal(m.find((g) => g.id === "contenu").open, false);
  assert.equal(m.filter((g) => g.open).length, 1, "un seul groupe ouvert");
  assert.equal(m.find((g) => g.id === "outils").items.find((i) => i.area === "transfer").current, true);
  const ech = menuModel({ active: "", pending: 3, can: can("admin") }).find((g) => g.id === "echanges");
  assert.equal(ech.badge, 3); assert.equal(ech.items.find((i) => i.area === "comments").badge, 3); assert.equal(ech.items.find((i) => i.area === "feedback").badge, 0);
  assert.equal(menuModel({ active: "dashboard", can: can("admin") })[0].current, true);
  for (const g of m) assert.ok(ICONS[g.icon], `icône ${g.icon}`);
  for (const d of Object.values(ICONS)) assert.match(d, /^[MmLlHhVvCcSsQqTtAaZz0-9\s.,-]+$/, "tracé SVG sans caractère inattendu");
});
test("Menu : une extension ajoute sa rubrique, avec validation stricte (aucune injection, rien hors de /admin/)", () => {
  resetMenuPlugins();
  registerMenuItem("outils", { area: "seo-pro", label: "SEO avancé", order: 5 });
  registerMenuItem("outils", { area: "autre-z", label: "Autre", order: 1 });
  registerMenuItem("galeries", { area: "galeries", label: "Galeries", icon: "doc", groupLabel: "Galeries", href: "/admin/galeries/liste" });
  const m = menuModel({ active: "seo-pro", can: () => true });
  const outils = m.find((g) => g.id === "outils"); assert.equal(outils.items.at(-1).area, "seo-pro", "ajoutée après les rubriques du cœur"); assert.equal(outils.open, true);
  const g = m.find((x) => x.id === "galeries"); assert.deepEqual(outils.items.slice(-2).map((i) => i.area), ["autre-z", "seo-pro"], "ordre des extensions entre elles"); assert.equal(g.items[0].href, "/admin/galeries/liste"); assert.equal(m.at(-1).id, "suivi", "un nouveau groupe s'insère avant « Suivi »");
  assert.ok(allAreas().includes("seo-pro"));
  // refus : injection dans le libellé, adresse externe ou traversée, doublon, icône inconnue, identifiant invalide
  for (const bad of [{ label: "<img src=x onerror=alert(1)>" }, { label: 'x" onclick="y' }, { label: "" }, { label: "a".repeat(41) }, { href: "https://evil.example/" }, { href: "//evil.example" }, { href: "/admin/../etc" }, { href: "/api/x" }, { href: "javascript:alert(1)" },
    { icon: "inconnue" }, { area: "Posts" }, { area: "posts" }, { area: "a b" }]) assert.throws(() => registerMenuItem("outils", { area: "nouveau-x", label: "Ok", ...bad }), /invalide|inconnue|existe déjà/, JSON.stringify(bad));
  assert.throws(() => registerMenuItem("Outils", { area: "zz", label: "x" }), /invalide/);
  resetMenuPlugins(); assert.ok(!flat(menuModel({ active: "", can: () => true })).includes("seo-pro"));
});

test("Interface : barre latérale accessible, une seule page courante par rubrique, droits respectés, aucun script en ligne", async (t) => {
  const port = await new Promise((r) => { const s = createServer(); s.listen(0, "127.0.0.1", () => { const p = s.address().port; s.close(() => r(p)); }); }), site = `http://127.0.0.1:${port}`;
  const child = spawn(process.execPath, ["--no-warnings", join(ROOT, "server", "server.mjs")], { cwd: ROOT, env: { ...process.env, DATA_DIR: dataDir, PORT: String(port), SITE_URL: site, DATABASE_URL: "", SMTP_USER: "", SMTP_TOKEN: "" } }); let log = "";
  child.stdout.on("data", (d) => (log += d)); child.stderr.on("data", (d) => (log += d)); t.after(() => child.kill("SIGTERM"));
  for (let i = 0; i < 100 && !/en écoute/.test(log); i++) await new Promise((r) => setTimeout(r, 100));
  assert.match(log, /en écoute/, log);
  const { openDb } = await import("../server/db.mjs"), A = await import("../server/auth.mjs"), db = await openDb(); t.after(() => db.close());
  const now = Math.floor(Date.now() / 1000), who = async (role) => {
    const id = (await db.run("INSERT INTO users (email, name, pw_hash, must_change, totp_enabled, created_at, role) VALUES (?, ?, 'x', 0, 1, ?, ?)", `${role}@example.com`, role, now, role)).lastInsertRowid, tk = A.randomToken();
    await db.run("INSERT INTO sessions (id, user_id, stage, csrf, created, expires) VALUES (?, ?, 'ok', 'c', ?, ?)", A.sha256(tk), id, now, now + 3600);
    return (path) => fetch(site + path, { redirect: "manual", headers: { cookie: `__Host-sid=${tk}`, origin: site, "x-real-ip": "10.2.2.2", "user-agent": "Mozilla/5.0 test" } });
  };
  const admin = await who("admin"), editor = await who("editor"), moderator = await who("moderator");
  const model = menuModel({ active: "", can: () => true });
  for (const [area, href] of model.flatMap((g) => (g.items ? g.items.map((i) => [i.area, i.href]) : [[g.area, g.href]]))) {
    const r = await admin(href); assert.equal(r.status, 200, `${href} : ${r.status}`);
    const html = await r.text();
    const nav = html.slice(html.indexOf('<nav aria-label="Menu principal">'), html.indexOf("</nav>"));   // la page peut avoir d'autres « courants » (pagination)
    assert.equal((nav.match(/aria-current="page"/g) || []).length, 1, `${href} : exactement une entrée courante dans le menu`);
    assert.match(nav, new RegExp(`<a [^>]*href="${href.replace(/[/.]/g, "\\$&")}"[^>]*aria-current="page"`), `${href} : l'entrée courante est la bonne`);
    assert.match(html, /<aside class="side" id="side" aria-label="Menu de l'administration">/); assert.match(html, /<nav aria-label="Menu principal">/); assert.match(html, /<details class="m-grp[^"]*"( open)?><summary class="m-btn"/);
    assert.doesNotMatch(html, /class="top"|class="grp|\son(click|load|error)=|<script(?![^>]*\ssrc=)/i, `${href} : pas de script en ligne ni d'ancien menu`);
    assert.match(html, /<script nonce="[^"]+" src="\/admin\/assets\/sideinit\.js\?v=[0-9a-f]{8}"><\/script>/);
  }
  for (const [name, fn, seen, hidden] of [["éditeur", editor, ["/admin/posts", "/admin/media"], ["/admin/users", "/admin/settings", "/admin/waf", "/admin/migration", "/admin/extensions", "/admin/themes"]],
    ["modérateur", moderator, ["/admin/comments", "/admin/profile"], ["/admin/posts", "/admin/users", "/admin/transfer", "/admin/extensions"]]]) {
    const html = await (await fn("/admin/profile")).text();
    for (const h of seen) assert.match(html, new RegExp(`href="${h.replace(/\//g, "\\/")}"`), `${name} voit ${h}`);
    for (const h of hidden) assert.doesNotMatch(html, new RegExp(`<a [^>]*href="${h.replace(/\//g, "\\/")}"`), `${name} ne voit pas ${h}`);
    for (const h of hidden) assert.equal((await fn(h)).status, 403, `${name} : ${h} refusé même par l'adresse directe`);
  }
  // fichiers du menu servis, versionnés, avec le bon type
  const html = await (await admin("/admin/dashboard")).text();
  for (const [, src] of html.matchAll(/<script[^>]* src="(\/admin\/assets\/[^"]+)"/g)) { const r = await admin(src); assert.equal(r.status, 200, src); assert.match(r.headers.get("content-type"), /javascript/); }
  assert.match(readFileSync(join(ROOT, "admin", "sideinit.js"), "utf8"), /adm-side/);
});
