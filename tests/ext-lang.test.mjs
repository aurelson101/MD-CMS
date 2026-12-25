// Plugins tiers (permissions « site-* ») avec le mode multilingue : les contributions se retrouvent sur les pages traduites,
// et un plugin ne peut jamais prendre l'adresse d'une langue activée (même sans traduction publiée, même après coup).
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
writeFileSync(join(copy, "posts", "a.md"), "---\ntitle: Article A\ndate: 2026-01-01\n---\n\nTexte français.\n");
writeFileSync(join(copy, "posts", "a.en.md"), "---\ntitle: Article A in English\ndate: 2026-01-01\n---\n\nEnglish text.\n");
writeFileSync(join(copy, "posts", "a.pt-br.md"), "---\ntitle: Artigo A\ndate: 2026-01-01\n---\n\nTexto em português.\n");
// langues activées : en, pt-br (traduites), de (aucune traduction) et zh-tw (langue ajoutée à la main, aucune traduction non plus) ; pt-br est ajoutée à la main aussi
writeFileSync(join(copy, "config", "languages.json"), JSON.stringify({ default: "fr", enabled: ["en", "pt-br", "de", "zh-tw"], custom: [{ code: "pt-br", name: "Portuguese (Brazil)", native: "Português (Brasil)", locale: "pt_BR", dir: "ltr" }, { code: "zh-tw", name: "Chinese (Traditional)", native: "繁體中文", locale: "zh_TW", dir: "ltr" }] }));
const env = { ...process.env, DATA_DIR: join(copy, "data"), SMTP_USER: "", SMTP_TOKEN: "", DATABASE_URL: "", APP_KEY: "12".repeat(32) };
const pause = (ms) => new Promise((r) => setTimeout(r, ms));
const put = (id, files) => { for (const [n, c] of Object.entries(files)) { const p = join(copy, "plugins", id, n); mkdirSync(dirname(p), { recursive: true }); writeFileSync(p, typeof c === "string" ? c : JSON.stringify(c)); } };
// plugin qui tente de publier des pages aux adresses des langues activées
put("usurpe", {
  "plugin.json": { id: "usurpe", name: "Usurpe", version: "1.0.0", author: "Test", description: "Tente de prendre des adresses de langues.", permissions: ["site-pages"] },
  "index.mjs": `export const handle = (e) => e === "site.build" ? { pages: ["en", "pt-br", "de", "zh-tw", "fr"].map((s) => ({ slug: s, title: "Intrus " + s, markdown: "intrus" })).concat([{ slug: "a-propos-plugin", title: "Légitime", markdown: "ok" }]) } : null;`,
});

test("Plugins tiers avec le mode multilingue : contributions sur les pages traduites, adresses de langues protégées", async (t) => {
  const port = await new Promise((r) => { const s = netServer(); s.listen(0, "127.0.0.1", () => { const p = s.address().port; s.close(() => r(p)); }); }), site = `http://127.0.0.1:${port}`;
  let log = ""; const child = spawn(process.execPath, ["--no-warnings", join(copy, "server", "server.mjs")], { cwd: copy, env: { ...env, PORT: String(port), SITE_URL: site } });
  child.stdout.on("data", (d) => (log += d)); child.stderr.on("data", (d) => (log += d)); t.after(() => child.kill("SIGKILL"));
  for (let i = 0; i < 100 && !/en écoute/.test(log); i++) await pause(100); assert.match(log, /en écoute/, log);
  const { openDb } = await import("../server/db.mjs"), A = await import("../server/auth.mjs"), db = await openDb(); t.after(() => db.close());
  const now = Math.floor(Date.now() / 1000), tk = A.randomToken(), uid = (await db.run("INSERT INTO users (email, name, pw_hash, must_change, totp_enabled, created_at, role) VALUES ('admin@example.com', 'admin', 'x', 0, 1, ?, 'admin')", now)).lastInsertRowid;
  await db.run("INSERT INTO sessions (id, user_id, stage, csrf, created, expires) VALUES (?, ?, 'ok', 'c', ?, ?)", A.sha256(tk), uid, now, now + 3600);
  const admin = (p, o = {}) => fetch(site + p, { method: o.method || "GET", redirect: "manual", body: o.body, headers: { cookie: `__Host-sid=${tk}`, "x-csrf": "c", origin: site, "x-real-ip": "10.7.7.7", "user-agent": "Mozilla/5.0 test", ...(o.headers || {}) } });
  const form = (o) => ({ method: "POST", body: new URLSearchParams({ _csrf: "c", ...o }).toString(), headers: { "content-type": "application/x-www-form-urlencoded" } });
  const dist = (p) => { try { return readFileSync(join(copy, "dist", p), "utf8"); } catch { return ""; } };
  const waitFor = async (fn, what) => { for (let i = 0; i < 100 && !fn(); i++) await pause(200); assert.ok(fn(), what); };
  const page = async (p) => await (await admin(p)).text();

  // état de départ : le site multilingue est bien généré
  assert.equal((await admin("/admin/publish", form({}))).status, 303);
  await waitFor(() => existsSync(join(copy, "dist", "en", "a", "index.html")) && existsSync(join(copy, "dist", "pt-br", "a", "index.html")), "traductions publiées");
  assert.match(dist("en/a/index.html"), /English text/); assert.match(dist("index.html"), /hreflang="en"/, "sélecteur de langue présent");

  cpSync(join(ROOT, "docs", "exemples", "plugin-vitrine"), join(copy, "plugins", "vitrine"), { recursive: true });
  for (const id of ["vitrine", "usurpe"]) assert.equal((await admin("/admin/extensions/plugin-activate", form({ id }))).status, 303, id);
  await waitFor(() => /name="theme-color"/.test(dist("index.html")) && existsSync(join(copy, "dist", "plan", "index.html")), "site régénéré");

  // 1. l'en-tête, le pied de page et la feuille de style sont sur TOUTES les pages : défaut, traductions, accueils de langue, pages du plugin
  for (const f of ["index.html", "a/index.html", "en/index.html", "en/a/index.html", "pt-br/index.html", "pt-br/a/index.html", "plan/index.html"]) {
    const h = dist(f); assert.match(h, /name="theme-color" content="#0b64a8"/, `${f} : balise d'en-tête`); assert.match(h, /\/plugins\/vitrine\.css\?v=/, `${f} : feuille de style`); assert.match(h, /Site publié avec <a[^>]*>MD-CMS/, `${f} : pied de page`);
  }
  // 2. la langue de la page n'est pas altérée par le plugin
  assert.match(dist("en/a/index.html"), /<html lang="en"/); assert.match(dist("pt-br/a/index.html"), /<html lang="pt-br"/); assert.match(dist("a/index.html"), /<html lang="fr"/);
  assert.match(dist("en/a/index.html"), /hreflang="fr"/, "liens hreflang réciproques conservés"); assert.match(dist("en/a/index.html"), /<link rel="canonical" href="[^"]*\/en\/a\/"/, "canonical propre à la langue");
  // 3. fin d'article : sur l'article d'origine ; les traductions n'ont pas ce bloc (gabarit de traduction distinct) — comportement à connaître
  assert.match(dist("a/index.html"), /Merci de votre lecture/);
  const enFin = /Merci de votre lecture/.test(dist("en/a/index.html")); assert.equal(enFin, false, "pas de bloc de fin d'article français sur une page anglaise");
  // 4. adresses de langues : jamais prises par un plugin
  for (const s of ["en", "pt-br", "de", "zh-tw", "fr"]) assert.doesNotMatch(dist(`${s}/index.html`), /Intrus/, `/${s}/ n'est pas une page de plugin`);
  assert.match(dist("en/index.html"), /Article A in English/, "accueil anglais intact"); assert.match(dist("pt-br/index.html"), /Artigo A/, "accueil portugais intact");
  assert.equal(dist("de/index.html"), "", "/de/ (langue activée sans traduction) reste libre : pas de page de plugin"); assert.equal(dist("zh-tw/index.html"), "", "/zh-tw/ (langue ajoutée à la main) protégé aussi");
  assert.match(dist("a-propos-plugin/index.html"), /Légitime/, "une page légitime du même plugin est publiée");
  const ext = await page("/admin/extensions"); for (const s of ["en", "pt-br", "de", "zh-tw", "fr"]) assert.match(ext, new RegExp(`page « ${s} » : adresse déjà utilisée ou réservée`), `refus de /${s}/ expliqué dans l'administration`);
  // 5. une traduction ajoutée APRÈS coup dans une langue « réservée » par le plugin passe avant lui
  writeFileSync(join(copy, "posts", "a.zh-tw.md"), "---\ntitle: 文章 A\ndate: 2026-01-01\n---\n\n繁體文字。\n");
  assert.equal((await admin("/admin/posts/save", form({ slug: "a", title: "Article A", date: "2026-01-01", body: "Texte français.", action: "publish" }))).status, 303);
  await waitFor(() => /文章 A/.test(dist("zh-tw/a/index.html")), "la traduction zh-tw est publiée"); assert.doesNotMatch(dist("zh-tw/index.html"), /Intrus/); assert.match(dist("zh-tw/a/index.html"), /name="theme-color"/, "elle reçoit aussi les contributions du plugin");
  // 6. le plan de site XML : pages du plugin indexables présentes une seule fois, aucune adresse de langue détournée
  const sm = dist("sitemap.xml"); assert.match(sm, /\/plan\//); assert.doesNotMatch(sm, /notes-internes/); assert.doesNotMatch(sm, /Intrus/);
});
