// Extensions et thèmes : moteur de gabarits sûr, validation des archives de thème, thème Classic, activation et repli, plugin Import WordPress désactivé par défaut.
import test from "node:test";
import assert from "node:assert/strict";
import { cpSync, mkdtempSync, mkdirSync, readFileSync, writeFileSync, existsSync, symlinkSync, rmSync, realpathSync, readdirSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { spawn, execFileSync } from "node:child_process";
import { createServer } from "node:net";
import { request as httpRequest } from "node:http";
import { compileLayout, validateCss, validatePackage } from "../lib/theme.mjs";
import { readZip, writeZip } from "../server/zip.mjs";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const PNG = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==", "base64");
const ctx = (over = {}) => ({ vars: { "site.title": "Mon <blog>", "site.url": "https://x.fr", "theme.url": "/themes/t/", layout_class: "layout", ...over.vars }, slots: { content: "<p>CORPS</p>", ...over.slots } });

test("Gabarit : variables échappées, emplacements bruts, si / sinon, forme canonique", () => {
  const c = compileLayout(`<div class="wrap {{layout_class}}"><a href="{{site.url}}/" class="b">{{{logo}}} {{site.title}}</a>{{#if sidebar_left}}<aside>{{{sidebar_left}}}</aside>{{else}}<i></i>{{/if}}{{#unless banner}}<hr>{{/unless}}<main>{{{content}}}</main><img src="{{theme.url}}assets/a.png" alt=""></div>
`);
  assert.equal(c.render(ctx()), '<div class="wrap layout"><a href="https://x.fr/" class="b"> Mon &lt;blog&gt;</a><i></i><hr><main><p>CORPS</p></main><img src="/themes/t/assets/a.png" alt=""></div>');
  assert.match(c.render(ctx({ slots: { sidebar_left: "<b>L</b>", banner: "<img>" } })), /<aside><b>L<\/b><\/aside><main>/);
  assert.equal(c.html, compileLayout(c.html).html, "la forme canonique est stable");
  const classic = readFileSync(join(ROOT, "themes", "classic", "layout.html"), "utf8").replace(/\s+$/, "");
  assert.equal(compileLayout(classic).html, classic, "le gabarit du thème Classic est déjà canonique : rien n'est réécrit");
});
test("Gabarit : script, gestionnaires, adresses dangereuses, variables inconnues, blocs mal formés, élément perdu — tout est refusé", () => {
  const bad = ["<script>1</script>{{{content}}}", '<div onclick="x()">{{{content}}}</div>', '{{{content}}}<a href="javascript:alert(1)">x</a>', '{{{content}}}<a href="java\tscript:alert(1)">x</a>', '{{{content}}}<a href="{{site.title}}">x</a>',
    '{{{content}}}<a href="/x/{{site.url}}">x</a>', "{{{evil}}}{{{content}}}", "{{{content}}}{{site.password}}", '<div style="x">{{{content}}}</div>', '{{{content}}}<iframe src="/x"></iframe>', "{{{content}}}<svg onload=1>",
    "<div>{{#if content}}<p>{{/if}}</p>{{{content}}}</div>", "{{{content}}}{{/if}}", "{{#if content}}{{{content}}}", '<form action="https://evil.example/" method="post">{{{content}}}</form>',
    '<form action="/recherche/" method="get"><input type="password" name="q"></form>{{{content}}}', '{{{content}}}<img src="data:text/html;base64,AAAA">', '{{{content}}}<a href="//evil.example/">x</a>',
    '{{{content}}}<img srcset="/a.png 1x, javascript:alert(1) 2x">', "<div>sans contenu</div>", "{{{content}}}<link rel=stylesheet href=/x.css>", "{{{content}}}<custom-tag></custom-tag>", "{{{content}}}<div {{site.title}}=\"x\"></div>",
    "{{{content}}}<button>x</button>", "{{{content}}}<base href=//evil>", "{{{content}}}<meta http-equiv=refresh content=0>", '{{{content}}}<a href="/" onmouseover="x">y</a>', "{{{content}}}<a href=\"/\" {{{footer}}}>y</a>", "{{{content}}}{{ #if site.title }}", "x".repeat(100_001) + "{{{content}}}"];
  for (const b of bad) assert.throws(() => compileLayout(b), Error, JSON.stringify(b.slice(0, 70)));
  // la forme servie est celle de l'arbre validé : même une écriture tordue ressort propre
  const tricky = compileLayout('<div CLASS=a data-x=\'1"2\'>{{{content}}}<a href=https://ok.example/x?a=1&b=2>l</a></div>').render(ctx());
  assert.equal(tricky, '<div class="a" data-x="1&quot;2"><p>CORPS</p><a href="https://ok.example/x?a=1&amp;b=2" rel="noopener">l</a></div>');
});
test("Feuille de style : ressources externes, @import, expression, échappements CSS — refusés ; fichiers du thème et polices acceptés", () => {
  for (const c of ["a{background:url(https://evil.example/x.png)}", "@import 'x.css';", "a{background:\\75rl(//evil/x)}", "a{b:expression(alert(1))}", 'a{background:image-set("https://evil/x.png" 1x)}', 'a::after{content:"https://x"}', "a{background:url( 'javascript:alert(1)')}",
    "a{background:ur/**/l(https://x)}", "a{behavior:url(x.htc)}", "a{background:url(//evil/x)}", "a{background:src('https://x')}", "a{background:url(data:text/html;base64,AAAA)}"]) assert.throws(() => validateCss(c), Error, c);
  for (const g of ["a{background:url(assets/a.png)}", "@font-face{font-family:F;src:url(assets/f.woff2) format('woff2')}", ".md\\:x{color:red}", "a{background:url(data:image/png;base64,AAAA)}", "a{color:red}/* https://commentaire.example */"]) validateCss(g);
});

test("Thèmes livrés : chacun est valide, a un aperçu et une description, un identifiant égal à son dossier et un gabarit déjà canonique ; Classic et Aérien sont présents", async () => {
  // Processus enfant : lib/themes.mjs lit DATA_DIR à l'import, et les autres tests de ce fichier définissent le leur plus tard
  const out = execFileSync(process.execPath, ["--no-warnings", "--input-type=module", "-e", `import { loadTheme, listThemes } from ${JSON.stringify(join(ROOT, "lib", "themes.mjs"))}; import { readdirSync, existsSync } from "node:fs"; import { join } from "node:path";
    const root = ${JSON.stringify(join(ROOT, "themes"))}, dirs = readdirSync(root).filter((d) => existsSync(join(root, d, "theme.json")));
    console.log(JSON.stringify({ themes: dirs.map((d) => { const t = loadTheme(d); return { d, id: t.manifest.id, desc: t.manifest.description || "", builtin: t.builtin, layout: Boolean(t.layout), css: Boolean(t.css) }; }), listed: listThemes().filter((t) => t.builtin).map((t) => t.id) }));`], { env: { ...process.env, DATA_DIR: mkdtempSync(join(tmpdir(), "mdcms-themes-")) }, encoding: "utf8" });
  const info = JSON.parse(out), dirs = readdirSync(join(ROOT, "themes")).filter((d) => existsSync(join(ROOT, "themes", d, "theme.json")));
  assert.ok(dirs.includes("classic") && dirs.includes("aerien"), dirs.join(", "));
  for (const t of info.themes) {
    const d = t.d, dir = join(ROOT, "themes", d);
    assert.equal(t.id, d, d); assert.ok(t.desc.length > 20, `${d} : description`); assert.ok(t.builtin, `${d} : livré`);
    assert.ok(existsSync(join(dir, "screenshot.png")) && statSync(join(dir, "screenshot.png")).size < 1_000_000, `${d} : aperçu (png, moins de 1 Mo)`);
    assert.ok(t.layout || t.css, `${d} : gabarit ou style`);
    if (t.layout) { const src = readFileSync(join(dir, "layout.html"), "utf8").replace(/\s+$/, ""); assert.equal(compileLayout(src).html, src, `${d} : gabarit déjà canonique`); }
  }
  assert.deepEqual(info.listed.sort(), dirs.sort());
});

const pack = (files) => readZip(writeZip(Object.entries(files).map(([name, data]) => ({ name, data: Buffer.from(data) }))));
const GOOD = { "theme.json": JSON.stringify({ id: "sobre", name: "Sobre", version: "1.0.0", author: "Moi" }), "layout.html": '<div class="wrap"><header><a href="/" class="brand">{{site.title}}</a></header><main id="main">{{{content}}}</main><footer>{{{footer}}}</footer></div>',
  "style.css": "body{max-width:40rem;margin:auto;background:url(assets/fond.png)}", "assets/fond.png": PNG };
test("Archive de thème : un thème valide passe ; chemins piégés, fichiers exécutables, manifeste faux, images truquées, doublons — refusés", () => {
  const p = validatePackage(pack(GOOD)); assert.equal(p.manifest.id, "sobre"); assert.ok(p.layout && p.css && p.files.has("assets/fond.png"));
  assert.ok(validatePackage(pack({ "theme.json": GOOD["theme.json"], "style.css": "a{color:red}" })).css, "un thème peut ne contenir que du style");
  const with_ = (o) => ({ ...GOOD, ...o });
  const refus = [["../evil.css", with_({ "../evil.css": "a{}" })], ["script.js", with_({ "assets/x.js": "alert(1)" })], ["svg", with_({ "assets/x.svg": "<svg onload=1/>" })], ["php", with_({ "index.php": "<?php" })],
    ["layout piégé", with_({ "layout.html": GOOD["layout.html"] + "<script>1</script>" })], ["css externe", with_({ "style.css": "a{background:url(https://x.example/t.png)}" })], ["css image absente", with_({ "style.css": "a{background:url(assets/absente.png)}" })],
    ["png truqué", with_({ "assets/fond.png": "ceci n'est pas une image" })], ["sans theme.json", { "layout.html": GOOD["layout.html"] }], ["json cassé", with_({ "theme.json": "{" })],
    ["id invalide", with_({ "theme.json": JSON.stringify({ id: "../x", name: "X", version: "1.0.0" }) })], ["version fausse", with_({ "theme.json": JSON.stringify({ id: "sobre", name: "X", version: "abc" }) })],
    ["sans layout ni css", { "theme.json": GOOD["theme.json"] }], ["gros layout", with_({ "layout.html": "x".repeat(100_001) })], ["chemin absolu", with_({ "/etc/passwd": "x" })]];
  for (const [nom, f] of refus) assert.throws(() => validatePackage(pack(f)), Error, nom);
});

// ---------- Dans une copie isolée du projet : import, activation, génération, repli, plugin désactivé par défaut ----------
const copy = realpathSync(mkdtempSync(join(tmpdir(), "mdcms-ext-")));
cpSync(ROOT, copy, { recursive: true, filter: (s) => !/[\\/](node_modules|\.git|\.github|data|dist|releases|\.env[^\\/]*|\.admin-initial[^\\/]*)$/.test(s) });
symlinkSync(join(ROOT, "node_modules"), join(copy, "node_modules")); mkdirSync(join(copy, "data"), { recursive: true });
rmSync(join(copy, "config", "plugins.json"), { force: true }); rmSync(join(copy, "config", "theme.json"), { force: true });
const env = { ...process.env, DATA_DIR: join(copy, "data"), SMTP_USER: "", SMTP_TOKEN: "", DATABASE_URL: "" };
test.after(() => rmSync(copy, { recursive: true, force: true }));

test("Thèmes et plugins : import, activation, génération du site, repli sur Classic, suppression ; Import WordPress désactivé par défaut", async (t) => {
  const port = await new Promise((r) => { const s = createServer(); s.listen(0, "127.0.0.1", () => { const p = s.address().port; s.close(() => r(p)); }); }), site = `http://127.0.0.1:${port}`;
  const child = spawn(process.execPath, ["--no-warnings", join(copy, "server", "server.mjs")], { cwd: copy, env: { ...env, PORT: String(port), SITE_URL: site } }); let log = "";
  child.stdout.on("data", (d) => (log += d)); child.stderr.on("data", (d) => (log += d)); t.after(() => child.kill("SIGTERM"));
  for (let i = 0; i < 100 && !/en écoute/.test(log); i++) await new Promise((r) => setTimeout(r, 100));
  assert.match(log, /en écoute/, log);
  process.env.DATA_DIR = env.DATA_DIR; const { openDb } = await import("../server/db.mjs"), A = await import("../server/auth.mjs"), db = await openDb(); t.after(() => db.close());
  const now = Math.floor(Date.now() / 1000), who = async (role) => {
    const id = (await db.run("INSERT INTO users (email, name, pw_hash, must_change, totp_enabled, created_at, role) VALUES (?, ?, 'x', 0, 1, ?, ?)", `${role}@example.com`, role, now, role)).lastInsertRowid, tk = A.randomToken();
    await db.run("INSERT INTO sessions (id, user_id, stage, csrf, created, expires) VALUES (?, ?, 'ok', 'c', ?, ?)", A.sha256(tk), id, now, now + 3600);
    const call = (p, o = {}) => fetch(site + p, { method: o.method || "GET", redirect: "manual", body: o.body, headers: { cookie: `__Host-sid=${tk}`, "x-csrf": "c", origin: site, "x-real-ip": "10.4.4.4", "user-agent": "Mozilla/5.0 test", ...(o.headers || {}) } });
    call.raw = (p) => new Promise((ok, no) => { const u = new URL(site); httpRequest({ host: u.hostname, port: u.port, path: p, headers: { cookie: `__Host-sid=${tk}`, "x-real-ip": "10.4.4.4", "user-agent": "Mozilla/5.0 test" } }, (r) => { let b = ""; r.on("data", (d) => (b += d)); r.on("end", () => ok({ status: r.statusCode, body: b })); }).on("error", no).end(); });   // chemin envoyé tel quel (fetch normalise « .. »)
    return call;
  };
  const admin = await who("admin"), editor = await who("editor"), form = (o) => ({ method: "POST", body: new URLSearchParams({ _csrf: "c", ...o }).toString(), headers: { "content-type": "application/x-www-form-urlencoded" } });
  const wait = async (fn, what) => { for (let i = 0; i < 300; i++) { if (await fn()) return; await new Promise((r) => setTimeout(r, 200)); } assert.fail("délai dépassé : " + what); };
  const readDist = (p) => { try { return readFileSync(join(copy, "dist", p), "utf8"); } catch { return ""; } };

  // Plugin Import WordPress : désactivé par défaut, invisible, refusé ; l'activer ouvre la rubrique et le menu ; le désactiver la referme
  let html = await (await admin("/admin/extensions")).text();
  assert.match(html, /Import WordPress/); assert.match(html, /class="pill warn">Inactif/); assert.match(html, /Plugins tiers/); assert.match(html, /id="plugin-form"/); assert.doesNotMatch(html, /Importer un plugin[\s\S]{0,80}disabled|disabled[^>]*>Importer le plugin/, "l'import de plugins tiers est ouvert (isolé, inactif à l'arrivée)");
  assert.equal((await admin("/admin/migration")).status, 404); assert.doesNotMatch(await (await admin("/admin/dashboard")).text(), /href="\/admin\/migration"/);
  let r = await admin("/admin/transfer/import", { method: "POST", body: "<rss/>", headers: { "x-source": "wordpress", "content-type": "application/xml" } }); assert.equal(r.status, 403); assert.match((await r.json()).error, /désactivé/);
  assert.equal((await editor("/admin/extensions/toggle", form({ id: "wordpress-import", active: "1" }))).status, 403, "réservé à l'administrateur");
  assert.equal((await admin("/admin/extensions/toggle", { ...form({ id: "wordpress-import", active: "1" }), headers: { "content-type": "application/x-www-form-urlencoded", "x-csrf": "faux" }, body: "_csrf=faux&id=wordpress-import&active=1" })).status, 403);
  assert.ok(!existsSync(join(copy, "config", "plugins.json")));
  assert.equal((await admin("/admin/extensions/toggle", form({ id: "inexistant", active: "1" }))).headers.get("location").includes("e="), true, "plugin inconnu refusé");
  r = await admin("/admin/extensions/toggle", form({ id: "wordpress-import", active: "1" })); assert.equal(r.status, 303);
  assert.equal((await admin("/admin/migration")).status, 200); assert.match(await (await admin("/admin/dashboard")).text(), /href="\/admin\/migration"[^>]*>Migration WordPress/);
  assert.match(await (await admin("/admin/extensions")).text(), /class="pill ok">Actif/);
  await admin("/admin/extensions/toggle", form({ id: "wordpress-import", active: "0" })); assert.equal((await admin("/admin/migration")).status, 404);
  const ev = await db.all("SELECT event FROM audit WHERE event LIKE 'plugin_%'"); assert.ok(ev.some((e) => e.event === "plugin_on") && ev.some((e) => e.event === "plugin_off"));

  // Thème Classic : livré, actif, non supprimable
  html = await (await admin("/admin/themes")).text();
  assert.match(html, /Classic<\/strong>[\s\S]{0,200}class="pill ok">Actif/); assert.match(html, /class="pill">Livré/);
  let before = readDist("index.html"); if (!before) { await admin("/admin/publish", form({})); await wait(() => readDist("index.html"), "première génération"); before = readDist("index.html"); }
  assert.match(before, /<header class="site-header">/); assert.doesNotMatch(before, /themes\/sobre/);
  assert.match(await (await admin("/admin/themes/delete", form({ id: "classic" }))).headers.get("location"), /e=/, "Classic ne se supprime pas");

  // Import : refus (csrf, archive invalide, zip-slip), puis acceptation, installé INACTIF
  const up = (buf, h = {}) => admin("/admin/transfer/import", { method: "POST", body: buf, headers: { "content-type": "application/zip", "x-source": "theme", ...h } });
  const zip = (files) => writeZip(Object.entries(files).map(([name, data]) => ({ name, data: Buffer.from(data) })));
  assert.equal((await up(zip(GOOD), { "x-csrf": "faux" })).status, 403);
  assert.equal((await editor("/admin/transfer/import", { method: "POST", body: zip(GOOD), headers: { "x-source": "theme" } })).status, 403);
  r = await up(Buffer.from("pas un zip")); assert.equal(r.status, 400);
  r = await up(zip({ ...GOOD, "../../evil.css": "a{}" })); assert.equal(r.status, 400); assert.ok(!existsSync(join(copy, "evil.css")) && !existsSync(join(copy, "data", "themes", "sobre")));
  r = await up(zip({ ...GOOD, "layout.html": "<script>alert(1)</script>{{{content}}}" })); assert.equal(r.status, 400); assert.match((await r.json()).error, /layout\.html/);
  r = await up(zip({ ...GOOD, "theme.json": JSON.stringify({ id: "classic", name: "Faux Classic", version: "1.0.0" }) })); assert.equal(r.status, 400); assert.match((await r.json()).error, /livré avec MD-CMS/);
  r = await up(zip(Object.fromEntries(Object.entries(GOOD).map(([k, v]) => [`sobre/${k}`, v])))); const ok = await r.json();             // zip d'un dossier : le dossier racine est retiré
  assert.equal(r.status, 200, JSON.stringify(ok)); assert.equal(ok.id, "sobre");
  assert.ok(existsSync(join(copy, "data", "themes", "sobre", "layout.html")) && existsSync(join(copy, "data", "themes", "sobre", "assets", "fond.png")));
  assert.match(await (await admin("/admin/themes")).text(), /Sobre<\/strong>/); assert.doesNotMatch(readDist("index.html"), /themes\/sobre/, "importer n'active pas");
  assert.equal((await db.get("SELECT COUNT(*) n FROM audit WHERE event = 'theme_import'")).n >= 1, true);

  // Export : archive relisible par le validateur (aller-retour), assets compris ; identifiant invalide ou éditeur refusés
  r = await admin("/admin/themes/export/sobre"); assert.equal(r.status, 200); assert.equal(r.headers.get("content-type"), "application/zip"); assert.match(r.headers.get("content-disposition"), /sobre\.zip/);
  const exported = readZip(Buffer.from(await r.arrayBuffer())), names = exported.map((e) => e.name).sort();
  assert.deepEqual(names, ["assets/fond.png", "layout.html", "style.css", "theme.json"]); assert.doesNotThrow(() => validatePackage(exported));
  r = await admin("/admin/themes/export/classic"); assert.equal(r.status, 200);
  const cl = readZip(Buffer.from(await r.arrayBuffer())); assert.ok(cl.some((e) => e.name === "layout.html") && cl.some((e) => e.name === "theme.json"));
  assert.equal((await admin("/admin/themes/export/..%2f..%2f.env")).status, 404); assert.equal((await admin("/admin/themes/export/inconnu")).status, 404);
  assert.notEqual((await editor("/admin/themes/export/classic")).status, 200, "réservé à l'administrateur");

  // Aperçu : le site est généré avec le thème dans un dossier à part et servi sous /admin/themes/preview/ ; le site publié (dist) ne bouge pas
  const distBefore = realpathSync(join(copy, "dist")), indexBefore = readDist("index.html");
  assert.equal((await admin("/admin/themes/preview", { method: "POST", body: "id=sobre", headers: { "content-type": "application/x-www-form-urlencoded", "x-csrf": "faux" } })).status, 403);
  assert.doesNotMatch((await editor("/admin/themes/preview", form({ id: "sobre" }))).headers.get("location") || "", /preview\/sobre/, "éditeur refusé");
  assert.match((await admin("/admin/themes/preview", form({ id: "inconnu" }))).headers.get("location"), /e=/, "thème inconnu refusé");
  assert.match((await admin("/admin/themes/preview", form({ id: "../classic" }))).headers.get("location"), /e=/, "identifiant piégé refusé");
  r = await admin("/admin/themes/preview", form({ id: "sobre" })); assert.equal(r.status, 303, r.headers.get("location")); assert.equal(r.headers.get("location"), "/admin/themes/preview/sobre/");
  r = await admin("/admin/themes/preview/sobre/"); const prev = await r.text();
  assert.equal(r.status, 200); assert.match(r.headers.get("content-type"), /text\/html/); assert.match(r.headers.get("content-security-policy"), /script-src 'self'/); assert.doesNotMatch(r.headers.get("content-security-policy"), /unsafe-inline.*script|script-src[^;]*unsafe-inline/);
  assert.match(prev, /Aperçu du thème <strong>sobre<\/strong> — rien n'est publié/); assert.match(prev, /href="\/admin\/themes\/preview\/sobre\/themes\/sobre\/style\.css\?v=[0-9a-f]{8}"/, "la feuille du thème est lue dans l'aperçu");
  assert.match(prev, /<a href="\/admin\/themes\/preview\/sobre\/" class="brand">/, "les liens internes restent dans l'aperçu");
  r = await admin("/admin/themes/preview/sobre/themes/sobre/style.css"); assert.equal(r.status, 200); assert.match(r.headers.get("content-type"), /text\/css/);
  assert.equal((await admin("/admin/themes/preview/sobre/themes/sobre/assets/fond.png")).status, 200);
  for (const bad of ["/admin/themes/preview/sobre/..%2f..%2f.env", "/admin/themes/preview/sobre/%2e%2e/%2e%2e/config/site.json", "/admin/themes/preview/sobre/%00", "/admin/themes/preview/..%2fclassic/", "/admin/themes/preview/Sobre/", "/admin/themes/preview/sobre/inexistant.html"])
    { const r1 = await admin.raw(bad); assert.notEqual(r1.status, 200, bad); assert.doesNotMatch(r1.body, /SESSION|ADMIN_|"title"/, bad); }
  assert.equal(realpathSync(join(copy, "dist")), distBefore, "le site publié n'a pas été remplacé"); assert.equal(readDist("index.html"), indexBefore); assert.doesNotMatch(readDist("index.html"), /themes\/sobre/);
  assert.equal((await db.get("SELECT COUNT(*) n FROM audit WHERE event = 'theme_preview'")).n >= 1, true);
  assert.notEqual((await editor("/admin/themes/preview/sobre/")).status, 200, "aperçu réservé à l'administrateur");

  // Activation : le site est régénéré avec le gabarit, la feuille et les images du thème
  assert.equal((await admin("/admin/themes/activate", form({ id: "../classic" }))).headers.get("location").includes("e="), true);
  assert.equal((await admin("/admin/themes/activate", form({ id: "sobre" }))).status, 303);
  await wait(() => /themes\/sobre\/style\.css\?v=[0-9a-f]{8}/.test(readDist("index.html")), "génération avec le thème");
  const idx = readDist("index.html"); assert.match(idx, /<body>\n<div class="wrap"><header><a href="\/" class="brand">/); assert.doesNotMatch(idx, /class="site-header"/);
  assert.match(idx, /<script src="[^"]*top\.js[^"]*" defer><\/script>/, "les scripts du site restent injectés par le générateur, hors du contrôle du thème");
  assert.match(readDist("themes/sobre/style.css"), /max-width:40rem/); assert.ok(existsSync(join(copy, "dist", "themes", "sobre", "assets", "fond.png")));
  assert.ok(!existsSync(join(copy, "dist", "themes", "sobre", "layout.html")), "le gabarit n'est pas publié");
  assert.equal(JSON.parse(readFileSync(join(copy, "config", "theme.json"), "utf8")).active, "sobre");
  assert.match(await (await admin("/admin/themes/delete", form({ id: "sobre" }))).headers.get("location"), /e=/, "un thème actif ne se supprime pas");

  // Thème corrompu sur le disque après l'import : le site se publie quand même, avec Classic
  writeFileSync(join(copy, "data", "themes", "sobre", "layout.html"), "<script>alert(1)</script>{{{content}}}");
  await admin("/admin/publish", form({})); await wait(() => /class="site-header"/.test(readDist("index.html")), "repli sur Classic");
  assert.doesNotMatch(readDist("index.html"), /themes\/sobre|<script>alert/);
  assert.match(await (await admin("/admin/themes")).text(), /Thème invalide|Sobre/);

  // Retour à Classic puis suppression
  assert.equal((await admin("/admin/themes/activate", form({ id: "classic" }))).status, 303);
  await wait(() => !/themes\/sobre/.test(readDist("index.html")) && /site-header/.test(readDist("index.html")), "retour à Classic");
  assert.equal((await admin("/admin/themes/delete", form({ id: "sobre" }))).status, 303); assert.ok(!existsSync(join(copy, "data", "themes", "sobre")));
  assert.match((await admin("/admin/themes/shot/..%2f..%2fetc")).status === 404 ? "404" : "autre", /404/);
});
