// Plugins tiers et migration WordPress : un import qui arrive après l'installation d'un plugin qui modifie le site.
// Le contenu importé (donnée de l'administrateur) passe toujours avant les pages d'un plugin ; les refus sont visibles ; un export hostile ne devient pas
// un vecteur d'attaque via les plugins (titres piégés dans la liste qu'un plugin reçoit) ; l'import ne déclenche pas de rafale d'appels de plugins.
import { BASE } from "./helpers/seo-env.mjs";
import test from "node:test";
import assert from "node:assert/strict";
import { cpSync, mkdirSync, readFileSync, writeFileSync, existsSync, symlinkSync, rmSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { spawn } from "node:child_process";
import { createServer as netServer } from "node:net";
import { createServer as httpServer } from "node:http";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const copy = BASE;
cpSync(ROOT, copy, { recursive: true, filter: (s) => !/[\\/](node_modules|\.git|\.github|data|dist|releases|media|posts|pages|\.env[^\\/]*|\.admin-initial[^\\/]*)$/.test(s) });
symlinkSync(join(ROOT, "node_modules"), join(copy, "node_modules")); for (const d of ["posts", "pages", "media"]) mkdirSync(join(copy, d), { recursive: true });
for (const f of ["plugins.json", "plugins-external.json", "theme.json", "previews.json", "redirects.json"]) rmSync(join(copy, "config", f), { force: true });
writeFileSync(join(copy, "config", "plugins.json"), JSON.stringify({ active: { "wordpress-import": true } }));   // plugin livré, inactif par défaut : activé pour ce test
rmSync(join(copy, "plugins"), { recursive: true, force: true }); mkdirSync(join(copy, "plugins"), { recursive: true });
writeFileSync(join(copy, "posts", "a.md"), "---\ntitle: Article A\ndate: 2026-01-01\n---\n\nTexte.\n");
const pause = (ms) => new Promise((r) => setTimeout(r, ms));
const put = (id, files) => { for (const [n, c] of Object.entries(files)) { const p = join(copy, "plugins", id, n); mkdirSync(dirname(p), { recursive: true }); writeFileSync(p, typeof c === "string" ? c : JSON.stringify(c)); } };
cpSync(join(ROOT, "docs", "exemples", "plugin-vitrine"), join(copy, "plugins", "vitrine"), { recursive: true });
// liste : publie /liste-posts/ avec les titres reçus tels quels (un plugin naïf) ; ecoute : compte les événements de publication
put("liste", { "plugin.json": { id: "liste", name: "Liste", version: "1.0.0", author: "Test", description: "Liste naïve.", permissions: ["site-pages", "read-content"] }, "index.mjs": `export const handle = (e, p) => e === "site.build" ? { pages: [{ slug: "liste-posts", title: "Liste", markdown: (p.posts || []).map((x) => "- " + x.title).join("\\n") }] } : null;` });
const hits = []; const hook = httpServer((req, res) => { hits.push(req.url); res.end("ok"); });
put("ecoute", { "plugin.json": { id: "ecoute", name: "Écoute", version: "1.0.0", author: "Test", description: "Compte les publications.", permissions: ["events"], settings: [{ key: "hook", type: "text", label: "Adresse", default: "" }] }, "index.mjs": `export const handle = async (e, p, ctx) => { if (e === "content.published" && ctx.settings.hook) await fetch(ctx.settings.hook + "/pub?slug=" + encodeURIComponent(p.slug)); return null; };` });

const cd = (x) => `<![CDATA[${x}]]>`;
const item = (o) => `<item><title>${cd(o.title)}</title><link>${o.link || ""}</link><dc:creator>${cd("admin")}</dc:creator><content:encoded>${cd(o.html || "<p>Contenu importé.</p>")}</content:encoded><excerpt:encoded>${cd("")}</excerpt:encoded><wp:post_id>${o.id}</wp:post_id><wp:post_date>2024-03-10 09:00:00</wp:post_date><wp:post_name>${cd(o.name)}</wp:post_name><wp:status>${cd("publish")}</wp:status><wp:post_password>${cd("")}</wp:post_password><wp:is_sticky>0</wp:is_sticky><wp:post_type>${cd(o.type || "post")}</wp:post_type><wp:post_parent>0</wp:post_parent></item>`;
const WXR = `<?xml version="1.0" encoding="UTF-8" ?><rss version="2.0" xmlns:excerpt="http://wordpress.org/export/1.2/excerpt/" xmlns:content="http://purl.org/rss/1.0/modules/content/" xmlns:dc="http://purl.org/dc/elements/1.1/" xmlns:wp="http://wordpress.org/export/1.2/"><channel><title>Ancien blog</title><link>https://old.example.org</link><language>fr-FR</language><wp:wxr_version>1.2</wp:wxr_version>
${item({ id: 1, title: "Mon plan", name: "plan", link: "https://old.example.org/plan/" })}
${item({ id: 2, title: "Ancienne note", name: "ancienne-note", link: "https://old.example.org/notes-internes/" })}
${item({ id: 3, title: "Plugins que j'utilise", name: "plugins", type: "page", link: "https://old.example.org/plugins/" })}
${item({ id: 4, title: "Titre piégé](https://evil.example/x) ![pixel](https://evil.example/p.png) <script>alert(1)</script> [clic](javascript:alert(2)", name: "titre-piege", link: "https://old.example.org/titre-piege/" })}
${item({ id: 5, title: "Quatrième article", name: "quatrieme", link: "https://old.example.org/quatrieme/" })}
</channel></rss>`;

test("Plugins tiers et migration WordPress", async (t) => {
  await new Promise((r) => hook.listen(0, "127.0.0.1", r)); t.after(() => hook.close());
  const port = await new Promise((r) => { const s = netServer(); s.listen(0, "127.0.0.1", () => { const p = s.address().port; s.close(() => r(p)); }); }), site = `http://127.0.0.1:${port}`;
  const env = { ...process.env, DATA_DIR: join(copy, "data"), APP_KEY: "bc".repeat(32), SMTP_USER: "", SMTP_TOKEN: "", DATABASE_URL: "", PORT: String(port), SITE_URL: site };
  let log = ""; const child = spawn(process.execPath, ["--no-warnings", join(copy, "server", "server.mjs")], { cwd: copy, env });
  child.stdout.on("data", (d) => (log += d)); child.stderr.on("data", (d) => (log += d)); t.after(() => child.kill("SIGKILL"));
  for (let i = 0; i < 100 && !/en écoute/.test(log); i++) await pause(100); assert.match(log, /en écoute/, log);
  const { openDb } = await import("../server/db.mjs"), A = await import("../server/auth.mjs"), db = await openDb(); t.after(() => db.close());
  const now = Math.floor(Date.now() / 1000), tk = A.randomToken(), uid = (await db.run("INSERT INTO users (email, name, pw_hash, must_change, totp_enabled, created_at, role) VALUES ('admin@example.com', 'admin', 'x', 0, 1, ?, 'admin')", now)).lastInsertRowid;
  await db.run("INSERT INTO sessions (id, user_id, stage, csrf, created, expires) VALUES (?, ?, 'ok', 'c', ?, ?)", A.sha256(tk), uid, now, now + 3600);
  const admin = (p, o = {}) => fetch(site + p, { method: o.method || "GET", redirect: "manual", body: o.body, headers: { cookie: `__Host-sid=${tk}`, "x-csrf": "c", origin: site, "x-real-ip": "10.1.2.3", "user-agent": "Mozilla/5.0 test", ...(o.headers || {}) } });
  const form = (o) => ({ method: "POST", body: new URLSearchParams({ _csrf: "c", ...o }).toString(), headers: { "content-type": "application/x-www-form-urlencoded" } });
  const dist = (p) => { try { return readFileSync(join(copy, "dist", p), "utf8"); } catch { return ""; } };
  const waitFor = async (fn, what) => { for (let i = 0; i < 100 && !fn(); i++) await pause(200); assert.ok(fn(), what); };

  // plugins tiers actifs AVANT l'import
  await admin("/admin/publish", form({})); await waitFor(() => existsSync(join(copy, "dist", "index.html")), "site initial");
  for (const id of ["vitrine", "liste", "ecoute"]) assert.equal((await admin("/admin/extensions/plugin-activate", form({ id }))).status, 303, id);
  assert.equal((await admin("/admin/ext/ecoute/settings", form({ hook: `http://127.0.0.1:${hook.address().port}` }))).status, 303);
  await waitFor(() => /Plan du site/.test(dist("plan/index.html")) && existsSync(join(copy, "dist", "liste-posts", "index.html")) && /notes-internes/.test(dist("notes-internes/index.html") || "notes-internes"), "pages des plugins publiées");
  assert.match(dist("plan/index.html"), /Plan du site/, "avant l'import, /plan/ appartient au plugin");

  // import WordPress
  let r = await admin("/admin/transfer/import", { method: "POST", body: WXR, headers: { "content-type": "application/xml", "x-source": "wordpress" } }); assert.equal(r.status, 200, await r.clone().text());
  r = await admin("/admin/migration/run", { method: "POST", body: JSON.stringify({ posts: true, pages: true, redirects: true, onConflict: "rename" }), headers: { "content-type": "application/json" } }); assert.equal(r.status, 202);
  let st; for (let i = 0; i < 300; i++) { st = await (await admin("/admin/migration/status")).json(); if (st.job.state !== "running") break; await pause(200); }
  assert.equal(st.job.state, "done", JSON.stringify(st.job));
  await waitFor(() => /Quatrième article/.test(dist("quatrieme/index.html")), "site régénéré après l'import");
  const carte = (await (await admin("/admin/extensions")).text()).match(/Ignoré par MD-CMS[^<]*/g) || [];
  // 1. adresse d'un contenu importé : il garde son adresse, le plugin est refusé et le dit
  assert.match(dist("plan/index.html"), /<h1>Mon plan<\/h1>/, "/plan/ = l'article importé"); assert.doesNotMatch(dist("plan/index.html"), /Tous les articles du site/);
  assert.ok(carte.some((c) => /page « plan » : adresse déjà utilisée ou réservée/.test(c)), "refus visible dans la carte : " + carte);
  // 2. ancienne adresse WordPress : la redirection de la migration passe avant la page d'un plugin
  assert.match(dist("notes-internes/index.html"), /<meta http-equiv="refresh" content="0; url=\/ancienne-note\/">/, "/notes-internes/ redirige vers l'article importé");
  assert.doesNotMatch(dist("notes-internes/index.html"), /Page publique mais non indexée/);
  assert.ok(carte.some((c) => /page « notes-internes » : adresse d'une redirection/.test(c)), "refus expliqué : " + carte);
  // 3. une page importée nommée « plugins » cohabite avec les feuilles de style des plugins (/plugins/<id>.css)
  assert.match(dist("plugins/index.html"), /Plugins que j'utilise/); assert.ok(existsSync(join(copy, "dist", "plugins", "vitrine.css")), "feuille de style toujours publiée"); assert.match(dist("index.html"), /\/plugins\/vitrine\.css\?v=/);
  // 4. export hostile : un plugin naïf qui recopie les titres n'obtient ni image externe, ni script, ni lien javascript: ; tout lien externe est nofollow ugc noopener
  const liste = dist("liste-posts/index.html"), zone = liste.slice(liste.indexOf('data-plugin="liste"'), liste.indexOf("</main>"));
  assert.match(zone, /Quatrième article/, "les contenus importés sont bien transmis"); assert.doesNotMatch(zone, /<img|<script|href="javascript:|onerror=/i);
  for (const m of zone.matchAll(/<a [^>]*href="https?:\/\/[^"]*"[^>]*>/g)) assert.match(m[0], /rel="nofollow ugc noopener"/, "lien externe : " + m[0]);
  // 5. l'exemple Vitrine échappe les titres : même hostile, le titre reste un titre
  const { handle } = await import(join(ROOT, "docs", "exemples", "plugin-vitrine", "index.mjs")), { pluginHtml } = await import("../lib/extplugins.mjs");
  const hostile = "Titre](https://evil.example/x) ![p](https://evil.example/p.png) [clic](javascript:alert(2)";
  const out = await handle("site.build", { posts: [{ slug: "a", title: hostile, date: "2026-01-01" }] }, { settings: {} }), html = pluginHtml(out.pages[0].markdown);
  assert.doesNotMatch(html, /<img|href="javascript:/i, "titre hostile neutralisé dans l'exemple"); assert.match(html, /<a href="\/a\/">Titre/, "le titre reste le texte d'un seul lien vers l'article"); assert.equal((html.match(/<a href="\/a\/"/g) || []).length, 1);
  for (const m of html.matchAll(/<a [^>]*href="https?:\/\/[^"]*"[^>]*>/g)) assert.match(m[0], /rel="nofollow ugc noopener"/, "lien externe : " + m[0]);
  // 6. un import ne déclenche pas de rafale d'appels (aucun « content.published » par article importé) ; une vraie publication, elle, est bien signalée
  await pause(2500); assert.deepEqual(hits, [], "import : aucun événement de publication");
  assert.equal((await admin("/admin/posts/save", form({ isNew: "1", slug: "apres-import", title: "Après import", date: "2026-02-02", body: "Texte.", action: "publish" }))).status, 303);
  for (let i = 0; i < 50 && !hits.length; i++) await pause(100); assert.deepEqual(hits, ["/pub?slug=apres-import"], "une publication normale est signalée une seule fois");
});
