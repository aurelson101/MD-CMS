// Test navigateur : l'administration pilotée par un vrai Chromium (clics, clavier, mobile, import d'un thème, aperçu).
// Les autres tests vérifient les réponses du serveur ; celui-ci vérifie ce que voit et fait un humain : barre latérale repliable et tiroir mobile, accordéon,
// recherche Ctrl+K, activation d'un plugin, import / aperçu / activation / suppression d'un thème, et surtout l'absence d'erreur JavaScript ou de violation de CSP.
// Il utilise playwright-core (dépendance de développement, sans téléchargement) avec un navigateur déjà installé : Chrome, Chromium ou Brave.
// MDCMS_BROWSER=/chemin/du/navigateur pour en choisir un ; sans navigateur, le test est sauté (il tourne dans le CI, où Chrome est installé).
import test, { describe, before, after } from "node:test";
import assert from "node:assert/strict";
import { cpSync, mkdtempSync, mkdirSync, existsSync, readFileSync, writeFileSync, statSync, symlinkSync, rmSync, realpathSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, dirname, extname } from "node:path";
import { fileURLToPath } from "node:url";
import { spawn, execFileSync } from "node:child_process";
import { createHmac, randomBytes } from "node:crypto";
import { gzipSync } from "node:zlib";
import { createServer } from "node:net";
import { createServer as createHttpServer } from "node:http";
import { writeZip } from "../server/zip.mjs";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const CANDIDATES = [process.env.MDCMS_BROWSER, "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome", "/Applications/Brave Browser.app/Contents/MacOS/Brave Browser", "/Applications/Chromium.app/Contents/MacOS/Chromium",
  "/usr/bin/google-chrome", "/usr/bin/google-chrome-stable", "/usr/bin/chromium", "/usr/bin/chromium-browser", "/snap/bin/chromium", "C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe"].filter(Boolean);
const exe = CANDIDATES.find((p) => existsSync(p));
let chromium = null; try { ({ chromium } = await import("playwright-core")); } catch { /* dépendance de développement absente */ }
if (process.env.MDCMS_REQUIRE_BROWSER && (!exe || !chromium)) throw new Error("MDCMS_REQUIRE_BROWSER : navigateur ou playwright-core introuvable (le test navigateur ne doit pas être sauté ici)");
const skip = !exe ? "aucun navigateur (Chrome, Chromium, Brave) trouvé : définissez MDCMS_BROWSER" : !chromium ? "playwright-core absent (npm ci)" : false;

const PNG = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==", "base64");
const THEME_ZIP = writeZip(Object.entries({
  "theme.json": JSON.stringify({ id: "sobre", name: "Sobre", version: "1.0.0", author: "Test", description: "Thème de test du navigateur." }),
  "layout.html": '<div class="wrap"><header><a href="/" class="brand">{{site.title}}</a></header>{{{nav}}}<main id="main">{{{content}}}</main>{{{footer}}}</div>',
  "style.css": "body{max-width:40rem;margin:auto;background:url(assets/fond.png)}", "assets/fond.png": PNG,
}).map(([name, data]) => ({ name, data: Buffer.from(data) })));

const MIME = { ".html": "text/html; charset=utf-8", ".css": "text/css", ".js": "text/javascript", ".json": "application/json", ".svg": "image/svg+xml", ".png": "image/png", ".webp": "image/webp", ".ico": "image/x-icon", ".xml": "application/xml", ".woff2": "font/woff2" };
const within = (promise, ms, what) => { let t; return Promise.race([promise, new Promise((_, no) => { t = setTimeout(() => no(new Error(`délai dépassé (${ms} ms) : ${what}`)), ms); })]).finally(() => clearTimeout(t)); };
let pubOrigin = "", publicSite = "", pub = null;                                                           // origine du mini serveur du site public (test d'accessibilité)
const EXPECTED_404 = new Set(["/admin/migration", "/favicon.svg", "/favicon.ico", "/admin/ext/bonjour", "/admin/transfer/import"]);   // + parcours du plugin Bonjour : page fermée une fois désactivé (404) et import d'un doublon refusé (400), tous deux voulus   // plugin désactivé : fermé volontairement ; les favicons sont servis par nginx (dist), pas par le serveur d'administration

// Export WordPress minimal (2 articles dont un brouillon, 1 page, un menu) pour le parcours de migration par l'interface
const cd = (x) => `<![CDATA[${x}]]>`;
const wpItem = (o) => `<item><title>${cd(o.title)}</title><link>https://old.example.org/${o.name}/</link><dc:creator>${cd("admin")}</dc:creator><content:encoded>${cd(o.html || "")}</content:encoded><excerpt:encoded>${cd("")}</excerpt:encoded><wp:post_id>${o.id}</wp:post_id><wp:post_date>${o.date || "2024-03-10 09:00:00"}</wp:post_date><wp:post_name>${cd(o.name || "")}</wp:post_name><wp:status>${cd(o.status || "publish")}</wp:status><wp:post_password>${cd("")}</wp:post_password><wp:is_sticky>0</wp:is_sticky><wp:post_type>${cd(o.type || "post")}</wp:post_type><wp:post_parent>0</wp:post_parent><wp:menu_order>${o.order || 0}</wp:menu_order><wp:comment_status>${cd("open")}</wp:comment_status>${(o.cats || []).map(([d, n, nice]) => `<category domain="${d}" nicename="${nice}">${cd(n)}</category>`).join("")}${Object.entries(o.meta || {}).map(([k, v]) => `<wp:postmeta><wp:meta_key>${cd(k)}</wp:meta_key><wp:meta_value>${cd(v)}</wp:meta_value></wp:postmeta>`).join("")}</item>`;
const WP_EXPORT = `<?xml version="1.0" encoding="UTF-8" ?><rss version="2.0" xmlns:excerpt="http://wordpress.org/export/1.2/excerpt/" xmlns:content="http://purl.org/rss/1.0/modules/content/" xmlns:dc="http://purl.org/dc/elements/1.1/" xmlns:wp="http://wordpress.org/export/1.2/"><channel><title>Ancien blog</title><link>https://old.example.org</link><language>fr-FR</language><wp:wxr_version>1.2</wp:wxr_version>
${wpItem({ id: 201, title: "Voyage à Lisbonne", name: "voyage-lisbonne", html: '<p>Un long récit de voyage à Lisbonne, avec des tramways jaunes et des pasteis de nata à chaque coin de rue.</p><p><a href="https://old.example.org/wp-content/uploads/2024/01/carte.pdf">La carte en PDF</a></p>', cats: [["post_tag", "Portugal", "portugal"], ["series", "Villes d'Europe", "villes"]], meta: { _yoast_wpseo_metadesc: "Mon voyage à Lisbonne en trois jours : quartiers, tramways et bonnes adresses à ne pas manquer." } })}
${wpItem({ id: 202, title: "Brouillon en cours", name: "brouillon-en-cours", status: "draft", html: "<p>Pas encore prêt à être publié, mais déjà écrit.</p>" })}
${wpItem({ id: 203, title: "Contactez-moi", name: "contactez-moi", type: "page", html: "<p>Écrivez-moi par e-mail pour toute question sur le blog.</p>" })}
${[[301, 1, "post_type", 203, ""], [302, 2, "custom", 0, "https://old.example.org/blog/"]].map(([id, order, type, obj, url]) => `<item><title>${cd(type === "custom" ? "Blog" : "")}</title><wp:post_id>${id}</wp:post_id><wp:post_type>${cd("nav_menu_item")}</wp:post_type><wp:status>${cd("publish")}</wp:status><wp:menu_order>${order}</wp:menu_order><category domain="nav_menu" nicename="principal">${cd("Principal")}</category>${Object.entries({ _menu_item_type: type, _menu_item_menu_item_parent: 0, _menu_item_object_id: obj, _menu_item_url: url }).map(([k, v]) => `<wp:postmeta><wp:meta_key>${cd(k)}</wp:meta_key><wp:meta_value>${cd(v)}</wp:meta_value></wp:postmeta>`).join("")}</item>`).join("")}
</channel></rss>`;

const T = (name, fn) => test(name, { timeout: 180_000 }, fn);

describe("Navigateur : administration", { skip }, () => {
  let copy, child, site, browser, ctx, db, errors = [];
  const watch = (page) => {                                                      // toute erreur JavaScript, violation de CSP ou ressource introuvable fait échouer le test
    page.on("pageerror", (e) => errors.push(`pageerror ${page.url()} : ${e.message}`));
    page.on("console", (m) => { if (m.type() === "error" && !/^Failed to load resource/.test(m.text())) errors.push(`console ${page.url()} : ${m.text()}`); });
    page.on("response", (r) => {
      if (process.env.BROWSER_DEBUG) console.log("  ·", r.status(), r.request().method(), r.url().replace(site, ""));
      if (pubOrigin && r.url().startsWith(pubOrigin + "/api/")) return;        // appels /api/ du site public : nginx les envoie au serveur Node en production
      const u = r.url().replace(site, ""); if (r.status() >= 400 && !EXPECTED_404.has(u)) errors.push(`HTTP ${r.status()} ${u}`);
    });
    page.on("dialog", (d) => d.accept());                                        // « Activer ce thème ? », « Supprimer ? »
  };
  const open = async (path, { width = 1280, height = 800 } = {}) => {
    const page = await ctx.newPage(); await page.setViewportSize({ width, height }); watch(page);
    const r = await page.goto(site + path); return { page, status: r.status() };
  };

  before(async () => {
    copy = realpathSync(mkdtempSync(join(tmpdir(), "mdcms-browser-")));
    cpSync(ROOT, copy, { recursive: true, filter: (s) => !/[\\/](node_modules|\.git|\.github|data|dist|releases|\.env[^\\/]*|\.admin-initial[^\\/]*)$/.test(s) });
    symlinkSync(join(ROOT, "node_modules"), join(copy, "node_modules")); mkdirSync(join(copy, "data"), { recursive: true });
    rmSync(join(copy, "config", "plugins.json"), { force: true }); rmSync(join(copy, "config", "theme.json"), { force: true });
    writeFileSync(join(copy, "posts", "article-piege.md"), '---\ntitle: Article piège pour les petits écrans\ndate: 2026-12-10\ndescription: Tableau large, ligne de code très longue, adresse sans espace, encadrés et citations.\ntags: test, mobile\n---\n\nUne adresse interminable : https://exemple.org/un/chemin/tres/tres/long/qui/ne/contient/aucun/espace/ni/point/de/coupure/possible/et/qui/devrait/rester/dans/la/page/sans/la/faire/deborder?parametre=valeur&autre=encore-une-valeur-longue\n\nUn mot immense : Supercalifragilisticexpialidocious_Supercalifragilisticexpialidocious_Supercalifragilisticexpialidocious\n\n## Tableau large\n\n| Colonne un | Colonne deux | Colonne trois | Colonne quatre | Colonne cinq | Colonne six | Colonne sept | Colonne huit |\n| --- | --- | --- | --- | --- | --- | --- | --- |\n| a1 a1 a1 a1 | b1 b1 b1 b1 | c1 c1 c1 c1 | d1 d1 d1 d1 | e1 e1 e1 e1 | f1 f1 f1 f1 | g1 g1 g1 g1 | h1 h1 h1 h1 |\n| a2 a2 a2 a2 | b2 b2 b2 b2 | c2 c2 c2 c2 | d2 d2 d2 d2 | e2 e2 e2 e2 | f2 f2 f2 f2 | g2 g2 g2 g2 | h2 h2 h2 h2 |\n\n## Code\n\n```bash\ncurl --silent --show-error --location --header "Authorization: Bearer 0123456789abcdef0123456789abcdef0123456789abcdef" --data \'{"cle":"valeur","autre":"encore"}\' https://exemple.org/api/v1/ressource/identifiant/long\n```\n\n## Encadrés et citation\n\n:::warning Attention\nUn encadré avec une adresse https://exemple.org/un/chemin/long/dans/un/encadre/sans/aucun/espace/possible/ici et du `code en ligne très très très long qui ne se coupe pas facilement`.\n:::\n\n> Une citation assez longue pour passer à la ligne plusieurs fois sur un écran de téléphone, avec un mot immense Supercalifragilisticexpialidocious_Supercalifragilisticexpialidocious_Supercalifragilisticexpialidocious.\n\n## Liste imbriquée\n\n- niveau un avec une adresse https://exemple.org/niveau/un/qui/est/vraiment/tres/tres/longue/pour/tester/le/retour/a/la/ligne/dans/une/liste\n  - niveau deux\n');            // contenu difficile pour les petits écrans
    const env = { ...process.env, DATA_DIR: join(copy, "data"), APP_KEY: randomBytes(32).toString("hex"), SMTP_USER: "", SMTP_TOKEN: "", DATABASE_URL: "" };
    execFileSync(process.execPath, ["--no-warnings", join(copy, "build.mjs")], { cwd: copy, env, stdio: "ignore" });       // site généré : favicon, pages publiques
    const port = await new Promise((r) => { const s = createServer(); s.listen(0, "127.0.0.1", () => { const p = s.address().port; s.close(() => r(p)); }); });
    site = `http://127.0.0.1:${port}`;
    child = spawn(process.execPath, ["--no-warnings", join(copy, "server", "server.mjs")], { cwd: copy, env: { ...env, PORT: String(port), SITE_URL: site } }); let log = "";
    child.stdout.on("data", (d) => (log += d)); child.stderr.on("data", (d) => (log += d));
    for (let i = 0; i < 100 && !/en écoute/.test(log); i++) await new Promise((r) => setTimeout(r, 100));
    assert.match(log, /en écoute/, log);
    process.env.DATA_DIR = env.DATA_DIR; process.env.APP_KEY = env.APP_KEY; const { openDb } = await import("../server/db.mjs"), A = await import("../server/auth.mjs"); db = await openDb();
    // Un vrai administrateur (mot de passe + TOTP) : la connexion se fait par le formulaire, comme pour un humain
    const pw = "Navigateur-Test-2026-xK9!", secret = A.newTotpSecret(), now = Math.floor(Date.now() / 1000);
    await db.run("INSERT INTO users (email, name, pw_hash, must_change, totp_enabled, totp_secret, recovery, created_at, role) VALUES (?, ?, ?, 0, 1, ?, '[]', ?, 'admin')", "admin@example.com", "admin", await A.hashPassword(pw), A.encrypt(secret), now);
    const code = () => { const k = A.b32decode(secret), buf = Buffer.alloc(8); buf.writeBigUInt64BE(BigInt(Math.floor(Date.now() / 30000))); const h = createHmac("sha1", k).update(buf).digest(), o = h[19] & 15; return String((((h[o] & 0x7f) << 24) | (h[o + 1] << 16) | (h[o + 2] << 8) | h[o + 3]) % 1_000_000).padStart(6, "0"); };
    // Le site public est servi par nginx en production : un mini serveur statique sur le dossier généré le remplace ici
    pub = createHttpServer((req, res) => {
      if (req.url.startsWith("/api/") || req.url.startsWith("/admin/assets/")) {   // comme nginx : /api/ et les fichiers des pages de réponse (/admin/assets/) sont transmis au serveur Node (origine et adresse du lecteur renseignées)
        const chunks = []; req.on("data", (c) => chunks.push(c));
        req.on("end", async () => {
          try {
            const r = await fetch(site + req.url, { method: req.method, redirect: "manual", headers: { "content-type": req.headers["content-type"] || "text/plain", origin: site, referer: site + "/", "user-agent": req.headers["user-agent"] || "", "x-real-ip": "10.9.9.9" }, body: ["GET", "HEAD"].includes(req.method) ? undefined : Buffer.concat(chunks) });
            const h = { "content-type": r.headers.get("content-type") || "text/plain" }; if (r.headers.get("location")) h.location = r.headers.get("location");
            res.writeHead(r.status, h); res.end(Buffer.from(await r.arrayBuffer()));
          } catch { res.writeHead(502); res.end("passerelle"); }
        });
        return;
      }
      let p = decodeURIComponent(new URL(req.url, "http://x").pathname); if (p.includes("..")) { res.writeHead(400); return res.end(); }
      let f = join(copy, "dist", p); try { if (statSync(f).isDirectory()) f = join(f, "index.html"); res.writeHead(200, { "content-type": MIME[extname(f)] || "application/octet-stream" }); res.end(readFileSync(f)); } catch { res.writeHead(404); res.end("introuvable"); }
    });
    await new Promise((r) => pub.listen(0, "127.0.0.1", r)); publicSite = `http://127.0.0.1:${pub.address().port}`; pubOrigin = publicSite;
    browser = await chromium.launch({ executablePath: exe, headless: true, args: ["--no-sandbox", "--disable-gpu"] });
    ctx = await browser.newContext({ locale: "fr-FR" });
    const page = await ctx.newPage(); watch(page);
    await page.goto(site + "/admin/login"); await page.fill('input[name="email"]', "admin@example.com"); await page.fill('input[name="password"]', pw); await page.click("form.card button.btn");
    await page.waitForSelector('input[name="code"]'); await page.fill('input[name="code"]', code()); await page.press('input[name="code"]', "Enter");
    await page.waitForURL((u) => !/\/admin\/(login|mfa)/.test(u.pathname), { timeout: 15000 }); await page.close();
  });
  after(async () => {
    try { await browser?.close(); } catch { /* déjà fermé */ }
    pub?.close();
    child?.kill("SIGTERM"); try { await db?.close(); } catch { /* déjà fermée */ }
    rmSync(copy, { recursive: true, force: true });
  });

  T("session et page d'administration : chargement sans erreur", async () => {
    const { page, status } = await open("/admin/extensions");
    assert.equal(status, 200); assert.match(await page.title(), /Extensions/); assert.ok(await page.locator("#side").isVisible());
    assert.match(await page.locator(".crumb").innerText(), /Extensions/, "fil d'Ariane");
    await page.close();
  });

  T("barre latérale (bureau) : réduire, mémoriser après rechargement, développer ; un seul groupe ouvert à la fois", async () => {
    const { page } = await open("/admin/extensions"), root = page.locator("html");
    assert.equal(await root.evaluate((e) => e.classList.contains("side-c")), false);
    await page.click("#side-collapse");
    assert.equal(await root.evaluate((e) => e.classList.contains("side-c")), true); assert.equal(await page.getAttribute("#side-collapse", "aria-pressed"), "true");
    assert.equal(await page.evaluate(() => localStorage.getItem("adm-side")), "c");
    const narrow = (await page.locator("#side").boundingBox()).width; assert.ok(narrow < 120, `barre réduite aux icônes (${narrow}px)`);
    await page.reload({ waitUntil: "domcontentloaded" });                         // sideinit.js applique le choix avant le rendu : pas de clignotement
    assert.equal(await root.evaluate((e) => e.classList.contains("side-c")), true, "choix conservé");
    await page.click("#side-collapse");
    assert.equal(await root.evaluate((e) => e.classList.contains("side-c")), false); assert.equal(await page.evaluate(() => localStorage.getItem("adm-side")), "e");
    assert.ok((await page.locator("#side").boundingBox()).width > 180, "barre développée");
    const groups = page.locator("#side details.m-grp"), n = await groups.count(); assert.ok(n >= 3, `${n} groupes`);
    await groups.nth(0).locator("summary").click(); await groups.nth(1).locator("summary").click();
    await page.waitForFunction(() => document.querySelectorAll("#side details.m-grp[open]").length === 1);   // l'événement « toggle » est asynchrone
    assert.equal(await page.locator("#side details.m-grp[open]").count(), 1, "ouvrir un groupe referme les autres");
    assert.ok(await page.locator('#side a[aria-current="page"]').count() >= 1, "la page courante est marquée");
    await page.close();
  });

  T("mobile : le menu devient un tiroir (bouton, Échap, voile) et la page ne déborde pas", async () => {
    const { page } = await open("/admin/themes", { width: 390, height: 800 });
    const x = async () => (await page.locator("#side").boundingBox()).x + (await page.locator("#side").boundingBox()).width;
    assert.ok(await x() <= 1, "menu hors écran au départ"); assert.ok(await page.locator("#side-open").isVisible());
    await page.click("#side-open");
    assert.equal(await page.getAttribute("#side-open", "aria-expanded"), "true"); assert.ok(await page.locator("#scrim").isVisible()); await page.waitForFunction(() => document.getElementById("side").getBoundingClientRect().right > 100); assert.ok(await x() > 100, "tiroir ouvert");
    await page.keyboard.press("Escape"); await page.waitForFunction(() => document.getElementById("side").getBoundingClientRect().right <= 1);
    assert.equal(await page.getAttribute("#side-open", "aria-expanded"), "false"); assert.ok(await x() <= 1, "fermé par Échap");
    assert.equal(await page.evaluate(() => document.activeElement?.id), "side-open", "le focus revient au bouton");
    await page.click("#side-open"); await page.mouse.click(380, 400);            // clic sur le voile, à droite du tiroir
    assert.equal(await page.getAttribute("#side-open", "aria-expanded"), "false", "fermé par le voile");
    const over = await page.evaluate(() => [...document.querySelectorAll("body *")].filter((e) => !e.closest("#side, dialog, .scrim") && e.getBoundingClientRect().right > window.innerWidth + 1).slice(0, 6).map((e) => `${e.tagName.toLowerCase()}${e.className ? "." + String(e.className).split(" ")[0] : ""}→${Math.round(e.getBoundingClientRect().right)}px`));
    assert.deepEqual(over, [], "aucun élément ne dépasse de l'écran (390 px)");
    await page.close();
  });

  T("recherche globale : Ctrl+K ouvre la boîte, la saisie affiche des résultats, Échap ferme", async () => {
    const { page } = await open("/admin");
    await page.keyboard.press("Control+k");
    assert.ok(await page.locator("#cmdk[open]").count(), "boîte ouverte"); assert.ok(await page.locator("#cmdk-q").evaluate((e) => document.activeElement === e), "saisie active");
    await page.fill("#cmdk-q", "thème");
    await page.waitForFunction(() => document.querySelectorAll("#cmdk-res [role=option], #cmdk-res a").length > 0, null, { timeout: 5000 });
    assert.match(await page.locator("#cmdk-res").innerText(), /Thèmes/i);
    await page.keyboard.press("Escape"); assert.equal(await page.locator("#cmdk[open]").count(), 0);
    await page.close();
  });

  T("plugin Import WordPress : inactif au départ, l'activer ajoute la rubrique au menu, le désactiver la retire", async () => {
    const { page } = await open("/admin/extensions");
    assert.equal(await page.locator('#side a[href="/admin/migration"]').count(), 0, "pas de rubrique tant que le plugin est inactif");
    const card = page.locator(".plugin", { hasText: "Import WordPress" }); assert.match(await card.locator(".pill").innerText(), /Inactif/);
    assert.equal(await page.locator("#plugin-go[disabled]").count(), 0, "import de plugins tiers ouvert (isolé, inactif à l'arrivée)"); assert.ok(await page.locator("#plugin-form").count(), "formulaire d'import de plugin présent");
    await card.getByRole("button", { name: "Activer" }).click(); await page.waitForURL(/\/admin\/extensions/);
    assert.match(await page.locator(".plugin", { hasText: "Import WordPress" }).locator(".pill").innerText(), /Actif/);
    assert.equal(await page.locator('#side a[href="/admin/migration"]').count(), 1, "rubrique ajoutée");
    await page.locator(".plugin", { hasText: "Import WordPress" }).getByRole("link", { name: "Ouvrir" }).click(); await page.waitForURL(/\/admin\/migration/);
    assert.ok(await page.locator("h1", { hasText: /WordPress/ }).isVisible(), "la page de migration s'affiche"); assert.ok(await page.locator("#wp-file, input[type=file]").count(), "formulaire d'envoi");
    await page.goto(site + "/admin/extensions");
    await page.locator(".plugin", { hasText: "Import WordPress" }).getByRole("button", { name: "Désactiver" }).click(); await page.waitForURL(/\/admin\/extensions/);
    assert.equal(await page.locator('#side a[href="/admin/migration"]').count(), 0, "rubrique retirée");
    assert.equal((await page.goto(site + "/admin/migration")).status(), 404, "adresse fermée");
    await page.close();
  });

  T("thèmes : importer une archive depuis le formulaire, prévisualiser (style appliqué), activer, revenir à Classic, supprimer", async () => {
    const { page } = await open("/admin/themes"), card = (n) => page.locator(".theme", { hasText: n });
    assert.match(await card("Classic").innerText(), /Actif/); assert.ok(await card("Classic").locator("img.shot").count(), "aperçu de Classic");
    await page.setInputFiles("#theme-file", { name: "sobre.zip", mimeType: "application/zip", buffer: THEME_ZIP }); await page.click("#theme-go");
    await page.waitForSelector(".theme:has-text('Sobre')", { timeout: 15000 });
    assert.doesNotMatch(await card("Sobre").innerText(), /Actif/, "importé mais pas activé");
    await card("Sobre").getByRole("button", { name: "Prévisualiser" }).click(); await page.waitForURL(/\/admin\/themes\/preview\/sobre\//, { timeout: 60000 });
    assert.match(await page.locator("body").innerText(), /Aperçu du thème sobre — rien n'est publié/);
    assert.equal(await page.evaluate(() => getComputedStyle(document.body).maxWidth), "640px", "la feuille de style du thème est appliquée dans le navigateur");
    assert.equal(await page.evaluate(() => getComputedStyle(document.body).backgroundImage.includes("assets/fond.png")), true, "l'image du thème est référencée");
    await page.getByRole("link", { name: /Retour aux thèmes/ }).click(); await page.waitForURL(/\/admin\/themes$/);
    await card("Sobre").getByRole("button", { name: "Activer" }).click();
    await page.waitForFunction(() => /Sobre[\s\S]{0,200}Actif/.test(document.querySelector(".themes")?.innerText || ""), null, { timeout: 90000 });
    assert.match(await card("Sobre").innerText(), /Actif/); assert.doesNotMatch(await card("Classic").innerText(), /Actif/);
    assert.equal(await card("Sobre").getByRole("button", { name: "Supprimer" }).count(), 0, "un thème actif ne se supprime pas");
    await card("Classic").getByRole("button", { name: "Activer" }).click();
    await page.waitForFunction(() => /Classic[\s\S]{0,200}Actif/.test(document.querySelector(".themes")?.innerText || ""), null, { timeout: 90000 });
    await card("Sobre").getByRole("button", { name: "Supprimer" }).click();
    await page.waitForFunction(() => !/Sobre/.test(document.querySelector(".themes")?.innerText || ""), null, { timeout: 15000 });
    assert.equal(await card("Classic").count(), 1);
    await page.close();
  });

  T("visite de chaque rubrique du menu (plugin WordPress actif) : page affichée, aucune erreur de console ni violation de CSP", async () => {
    let { page } = await open("/admin/extensions");
    await page.locator(".plugin", { hasText: "Import WordPress" }).getByRole("button", { name: "Activer" }).click(); await page.waitForSelector('#side a[href="/admin/migration"]', { state: "attached" });   // dans un groupe replié : présent, pas visible
    const hrefs = [...new Set(await page.locator("#side a[href^='/admin/']").evaluateAll((a) => a.map((x) => x.getAttribute("href"))))].filter((h) => !/\/(logout|publish)$/.test(h));
    assert.ok(hrefs.length >= 15, `${hrefs.length} rubriques dans le menu`);
    for (const h of hrefs) {
      const r = await page.goto(site + h); assert.equal(r.status(), 200, h);
      assert.ok(await page.locator("main h1, main h2").first().isVisible(), `${h} : un titre s'affiche`);
      assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1), `${h} : pas de défilement horizontal à 1280 px`);
    }
    await page.goto(site + "/admin/extensions"); await page.locator(".plugin", { hasText: "Import WordPress" }).getByRole("button", { name: "Désactiver" }).click(); await page.waitForSelector(".plugin:has-text('Import WordPress') .pill:has-text('Inactif')");
    await page.close();
  });

  T("éditeur : un auteur crée un article (slug automatique, aperçu en direct, compteur), l'enregistre en brouillon, puis le publie ; la page publique est générée", async () => {
    const { page } = await open("/admin/posts/new");
    await page.fill("#title", "Mon premier article de test");
    assert.equal(await page.inputValue("#slug"), "mon-premier-article-de-test", "adresse générée depuis le titre");
    await page.fill("#body", "## Intro\n\nUn texte avec du **gras** et du `code`.\n\n- point un\n- point deux\n");
    await page.waitForFunction(() => /<strong>gras<\/strong>/.test(document.getElementById("preview").innerHTML), null, { timeout: 8000 });     // aperçu en direct
    assert.match(await page.innerHTML("#preview"), /<h2[^>]*>Intro<\/h2>/); assert.match(await page.innerHTML("#preview"), /<li>point deux<\/li>/);
    assert.match(await page.innerText("#wc"), /^\d+ mots?/, "compteur de mots");
    await page.fill("#tags", "test, navigateur");
    await page.click("#btn-draft"); await page.waitForURL(/\/admin\/posts/, { timeout: 15000 });
    assert.ok(existsSync(join(copy, "posts", "mon-premier-article-de-test.md")), "fichier Markdown écrit");
    assert.match(readFileSync(join(copy, "posts", "mon-premier-article-de-test.md"), "utf8"), /draft: true/, "enregistré en brouillon");
    await page.goto(site + "/admin/posts/mon-premier-article-de-test");
    assert.equal(await page.inputValue("#title"), "Mon premier article de test", "l'article se rouvre");
    assert.equal(await page.inputValue("#tags"), "test, navigateur");
    await page.click("#btn-publish"); await page.waitForURL(/\/admin\/posts/, { timeout: 15000 });
    assert.doesNotMatch(readFileSync(join(copy, "posts", "mon-premier-article-de-test.md"), "utf8"), /draft: true/, "publié");
    for (let i = 0; i < 100 && !existsSync(join(copy, "dist", "mon-premier-article-de-test", "index.html")); i++) await new Promise((r) => setTimeout(r, 300));
    const html = readFileSync(join(copy, "dist", "mon-premier-article-de-test", "index.html"), "utf8");
    assert.match(html, /<h1[^>]*>Mon premier article de test<\/h1>/); assert.match(html, /<strong>gras<\/strong>/); assert.match(html, /href="\/tags\/navigateur\/"/, "le tag est lié");
    await page.goto(site + "/admin/posts"); assert.match(await page.innerText("main"), /Mon premier article de test/, "l'article apparaît dans la liste");
    await page.close();
  });

  T("lecteur : un robot (champ piège) est ignoré, un commentaire reste en attente, la modération l'approuve et il s'affiche (texte échappé) ; réaction à l'article", async () => {
    const slug = "article-piege", url = publicSite + `/${slug}/`, pg = await ctx.newPage(); watch(pg); const { page: adm } = await open("/admin/comments");
    const count = async () => (await db.get("SELECT COUNT(*) n FROM comments WHERE slug = ?", slug)).n;
    const send = async (fields, trap = "") => {
      await pg.goto(url + "#cform"); await pg.fill('#cform input[name="name"]', fields.name); await pg.fill('#cform input[name="email"]', fields.email); await pg.fill('#cform textarea[name="body"]', fields.body);
      if (trap) await pg.evaluate((v) => { document.querySelector('#cform input[name="website"]').value = v; }, trap);        // champ invisible : seuls les robots le remplissent
      await Promise.all([pg.waitForURL((u) => u.pathname.startsWith("/api/comments")), pg.click('#cform button[type="submit"]')]); return pg.innerText("body");
    };
    try {
      const before = await count();
      await send({ name: "Robot", email: "robot@example.com", body: "Achetez maintenant, offre unique" }, "http://spam.example");
      assert.equal(await count(), before, "le robot (champ piège rempli) n'a rien créé");
      const msg = await send({ name: "Lectrice Test", email: "lectrice@example.com", body: "Super article, merci ! <b>gras</b> <img src=x onerror=window.__pwned=1>" });
      assert.match(msg, /modération|reçu|Merci/i, "accusé de réception");
      assert.equal(await count(), before + 1); assert.equal((await db.get("SELECT status FROM comments WHERE name = 'Lectrice Test'")).status, "pending", "en attente de modération");
      assert.doesNotMatch(readFileSync(join(copy, "dist", slug, "index.html"), "utf8"), /Lectrice Test/, "pas publié avant modération");
      // modération : l'administratrice approuve depuis l'interface ; le site est régénéré
      await adm.goto(site + "/admin/comments"); const card = adm.locator("article.cm", { hasText: "Lectrice Test" });
      assert.ok(await card.count(), "le commentaire apparaît dans la modération"); assert.match(await card.innerText(), /<img src=x onerror/, "affiché comme texte dans l'administration");
      await card.locator('input[name="ids"]').check(); await adm.getByRole("button", { name: "Approuver la sélection" }).click(); await adm.waitForURL(/\/admin\/comments/);
      assert.equal((await db.get("SELECT status FROM comments WHERE name = 'Lectrice Test'")).status, "approved");
      for (let i = 0; i < 100 && !/Lectrice Test/.test(readFileSync(join(copy, "dist", slug, "index.html"), "utf8")); i++) await new Promise((r) => setTimeout(r, 300));
      await pg.goto(url); const zone = pg.locator("#comments");
      assert.match(await zone.innerText(), /Lectrice Test[\s\S]*Super article, merci/, "commentaire publié");
      assert.equal(await zone.locator("img").count(), 0, "le HTML du commentaire est du texte, pas du code"); assert.match(await zone.innerHTML(), /&lt;img src=x onerror=window\.__pwned=1&gt;/);
      assert.equal(await pg.evaluate(() => window.__pwned), undefined, "aucun script du commentaire ne s'est exécuté");
      assert.doesNotMatch(await zone.innerText(), /lectrice@example\.com/, "l'adresse e-mail n'est jamais publiée");
      // réaction : un clic enregistre, un second clic retire (un vote par visiteur et par emoji)
      const first = pg.locator(".reactions button[data-e]").first();
      await first.click(); await pg.waitForFunction(() => document.querySelector(".reactions button[data-e]").getAttribute("aria-pressed") === "true");
      assert.equal((await first.locator(".n").innerText()).trim(), "1", "compteur à 1");
      await first.click(); await pg.waitForFunction(() => document.querySelector(".reactions button[data-e]").getAttribute("aria-pressed") === "false");
      assert.equal((await first.locator(".n").innerText()).trim(), "", "réaction retirée");
    } finally { await pg.close(); await adm.close(); }
  });

  // ---- Contrôles du site public, rejouables pour chaque thème (Classic, puis chaque thème livré) ----
  const ALL_PUBLIC = ["/", "/mon-premier-article-de-test/", "/archives/", "/tags/", "/tags/navigateur/", "/article-piege/", "/tags/mobile/", "/a-propos/", "/recherche/", "/404.html"];
  const livePublic = () => ALL_PUBLIC.filter((h) => existsSync(join(copy, "dist", h.endsWith("/") ? h + "index.html" : h)));   // l'article existe si le test d'éditeur a tourné
  const AXE = () => readFileSync(join(ROOT, "node_modules", "axe-core", "axe.min.js"), "utf8");
  const scanWith = async (page, axe) => {
    await within(page.evaluate(axe), 20000, `injection d'axe-core sur ${page.url()}`);   // injecté par le protocole du navigateur, hors CSP de la page (un eval dans la page serait refusé)
    return within(page.evaluate(async () => (await axe.run(document, { runOnly: ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "best-practice"] })).violations.map((v) => ({ id: v.id, impact: v.impact, ex: v.nodes[0].target.join(" "), html: v.nodes[0].html.slice(0, 100) }))), 40000, `analyse axe-core de ${page.url()}`);
  };
  const auditPublic = async (page, label = "") => {                               // violations WCAG 2.1 AA du site public, thèmes sombre et clair de l'appareil
    const axe = AXE(), found = new Map();
    for (const scheme of ["dark", "light"]) {
      await page.emulateMedia({ colorScheme: scheme });
      for (const h of livePublic()) {
        await page.goto(publicSite + h, { waitUntil: "domcontentloaded" });
        for (const v of await scanWith(page, axe)) { const k = `${label}${scheme} ${v.id}`; if (!found.has(k)) found.set(k, { ...v, where: [] }); found.get(k).where.push("public " + h); }
      }
    }
    return [...found].map(([k, v]) => `${k} (${v.impact}) ${v.where.slice(0, 3).join(", ")} → ${v.ex} : ${v.html}`);
  };
  const overflowPublic = async (page, label = "") => {                            // pages publiques qui dépassent de l'écran à 390 px
    await page.setViewportSize({ width: 390, height: 800 }); const bad = [];
    for (const h of livePublic()) {
      await page.goto(publicSite + h);
      const r = await page.evaluate(() => {
        const W = window.innerWidth, scrolls = (e) => { for (let n = e.parentElement; n && n !== document.body; n = n.parentElement) { const o = getComputedStyle(n).overflowX; if (o === "auto" || o === "scroll" || o === "hidden") return true; } return false; };
        const over = [...document.querySelectorAll("body *")].filter((e) => { const b = e.getBoundingClientRect(); return b.width > 0 && b.right > W + 1 && !scrolls(e); }).slice(0, 4).map((e) => `${e.tagName.toLowerCase()}${e.className ? "." + String(e.className).split(" ")[0] : ""}→${Math.round(e.getBoundingClientRect().right)}`);
        return { over, scroll: document.documentElement.scrollWidth > W + 1, sw: document.documentElement.scrollWidth };
      });
      if (r.over.length || r.scroll) bad.push(`${label}${h} : ${r.over.join(", ")} (scrollWidth ${r.sw})`);
    }
    return bad;
  };
  const focusProbe = () => page_ => page_.evaluate(() => {
    const e = document.activeElement; if (!e || e === document.body) return null;
    const cs = getComputedStyle(e), b = e.getBoundingClientRect();
    const ring = (cs.outlineStyle !== "none" && parseFloat(cs.outlineWidth) > 0) || (cs.boxShadow && cs.boxShadow !== "none");
    return { tag: e.tagName.toLowerCase() + (e.id ? "#" + e.id : e.className ? "." + String(e.className).split(" ")[0] : ""), ring: Boolean(ring), visible: b.width > 0 && b.height > 0, hidden: e.closest("[hidden]") !== null };
  });
  const tabThrough = async (page, url, label) => {                                // la touche Tab atteint des éléments visibles qui montrent un contour de focus
    await page.setViewportSize({ width: 1280, height: 800 }); await page.goto(url); await page.mouse.click(1, 1); const bad = [];
    for (let i = 0; i < 40; i++) {
      await page.keyboard.press("Tab"); const f = await focusProbe()(page); if (!f) continue;
      if (f.hidden || !f.visible) bad.push(`${label} : ${f.tag} reçoit le focus sans être visible`); else if (!f.ring) bad.push(`${label} : ${f.tag} n'a pas de contour de focus`);
    }
    return bad;
  };

  // ---- Budget de performance du site public : mesures déterministes (octets compressés comme les enverrait nginx, requêtes, CLS), pas de temps ----
  const measurePublic = async (page, url) => {
    const rs = [], pend = [];
    page.on("response", (r) => { pend.push((async () => { try { const b = await r.body(); rs.push({ url: r.url(), type: r.request().resourceType(), status: r.status(), raw: b.length, gz: gzipSync(b).length }); } catch { /* redirection ou corps absent */ } })()); });
    await page.addInitScript(() => { window.__cls = 0; new PerformanceObserver((l) => { for (const e of l.getEntries()) if (!e.hadRecentInput) window.__cls += e.value; }).observe({ type: "layout-shift", buffered: true }); });
    await page.goto(url, { waitUntil: "load" }); await page.waitForTimeout(400); await Promise.all(pend);
    const dom = await page.evaluate(() => ({
      cls: window.__cls, nodes: document.getElementsByTagName("*").length,
      blocking: [...document.querySelectorAll("head script[src]")].filter((x) => !x.defer && !x.async && x.type !== "module").map((x) => new URL(x.src).pathname),
      unversioned: [...document.querySelectorAll('link[rel=stylesheet][href], script[src]')].map((x) => x.getAttribute("href") || x.getAttribute("src")).filter((u) => u.startsWith("/") && !/[?&]v=/.test(u)),
      imgNoDims: [...document.images].filter((i) => new URL(i.src).origin === location.origin && (!i.getAttribute("width") || !i.getAttribute("height"))).map((i) => new URL(i.src).pathname),
    }));
    const sum = (f) => rs.filter(f).reduce((n, r) => n + r.gz, 0), origin = new URL(url).origin;
    return { ...dom, requests: rs.length, html: sum((r) => r.type === "document"), css: sum((r) => r.type === "stylesheet"), js: sum((r) => r.type === "script"), img: sum((r) => r.type === "image"), font: sum((r) => r.type === "font"), total: sum(() => true),
      thirdParty: [...new Set(rs.map((r) => new URL(r.url).origin).filter((o) => o !== origin))], failed: rs.filter((r) => r.status >= 400).map((r) => `${r.status} ${new URL(r.url).pathname}`) };
  };

  // Budget : plafonds pour la coque du site (gabarit, CSS, scripts) sur les pages du jeu d'essai, environ 30 à 40 % au-dessus des mesures actuelles.
  // Les octets sont ceux d'une réponse compressée (comme nginx) : un dépassement vient d'un vrai changement de poids, pas du hasard d'une machine.
  const BUDGET = { html: 8_000, css: 14_000, js: 10_000, jsList: 6_500, total: 30_000, requests: 14, nodes: 600, cls: 0.01 };
  const BLOCKING_OK = ["/themetoggle.js"];                                       // seul script synchrone autorisé : il pose le thème sombre/clair avant le premier affichage (évite un flash)
  const perfPublic = async (page, label = "") => {
    const bad = [];
    for (const h of livePublic()) {
      const pg = await page.context().newPage(); let m;
      try { m = await measurePublic(pg, publicSite + h); } finally { await pg.close(); }
      const list = !/^\/(article|mon-premier|a-propos|recherche)/.test(h), at = `${label}${h}`;
      if (m.html > BUDGET.html) bad.push(`${at} : HTML ${m.html} o > ${BUDGET.html}`);
      if (m.css > BUDGET.css) bad.push(`${at} : CSS ${m.css} o > ${BUDGET.css}`);
      if (m.js > (list ? BUDGET.jsList : BUDGET.js)) bad.push(`${at} : JavaScript ${m.js} o > ${list ? BUDGET.jsList : BUDGET.js}`);
      if (m.total > BUDGET.total) bad.push(`${at} : poids total ${m.total} o > ${BUDGET.total}`);
      if (m.requests > BUDGET.requests) bad.push(`${at} : ${m.requests} requêtes > ${BUDGET.requests}`);
      if (m.nodes > BUDGET.nodes) bad.push(`${at} : ${m.nodes} éléments DOM > ${BUDGET.nodes}`);
      if (m.cls > BUDGET.cls) bad.push(`${at} : décalage de mise en page (CLS) ${m.cls.toFixed(3)} > ${BUDGET.cls}`);
      if (m.font > 0) bad.push(`${at} : ${m.font} o de polices chargées (le site n'en charge aucune)`);
      for (const x of m.blocking) if (!BLOCKING_OK.includes(x)) bad.push(`${at} : script bloquant le rendu ${x}`);
      for (const x of m.unversioned) bad.push(`${at} : ressource sans ?v= (cache immuable impossible) ${x}`);
      for (const x of m.imgNoDims) bad.push(`${at} : image sans width/height (décalage de mise en page) ${x}`);
      for (const x of m.thirdParty) bad.push(`${at} : requête vers un site tiers ${x}`);
      for (const x of m.failed.filter((f) => !/\/api\//.test(f))) bad.push(`${at} : ressource en erreur ${x}`);   // /api/ : nginx l'envoie au serveur Node en production
    }
    return bad;
  };

  T("accessibilité (axe-core, WCAG 2.1 AA) : administration et site public, thèmes sombre et clair — aucune violation", async () => {
    const axe = AXE(), { page } = await open("/admin/extensions");
    const adminPages = [...new Set(await page.locator("#side a[href^='/admin/']").evaluateAll((a) => a.map((x) => x.getAttribute("href"))))].filter((h) => !/\/(logout|publish|migration)$/.test(h)).concat(["/admin/posts/new", "/admin/themes"]);
    const found = new Map();
    try {
      for (const scheme of ["dark", "light"]) {
        await page.emulateMedia({ colorScheme: scheme });
        for (const h of adminPages) { await page.goto(site + h, { waitUntil: "domcontentloaded" }); for (const v of await scanWith(page, axe)) { const k = `${scheme} ${v.id}`; if (!found.has(k)) found.set(k, { ...v, where: [] }); found.get(k).where.push(h); } }
      }
      const violations = [...found].map(([k, v]) => `${k} (${v.impact}) ${v.where.slice(0, 3).join(", ")} → ${v.ex} : ${v.html}`).concat(await auditPublic(page, "Classic · "));
      assert.deepEqual(violations, [], "violations d'accessibilité");
    } finally { await page.close(); }
  });

  T("site public sur téléphone (390 px) : aucune page ne déborde, même avec tableau large, code long, adresse et mot sans espace", async () => {
    const { page } = await open("/admin/extensions");
    try { assert.deepEqual(await overflowPublic(page, "Classic · "), [], "pages publiques qui débordent à 390 px"); } finally { await page.close(); }
  });

  T("clavier : la touche Tab parcourt les éléments dans un ordre logique et chacun montre un focus visible (administration et site public)", async () => {
    const { page } = await open("/admin/themes");
    try { assert.deepEqual([...new Set([...await tabThrough(page, site + "/admin/themes", "admin"), ...await tabThrough(page, publicSite + "/article-piege/", "public Classic")])], [], "éléments sans focus visible"); } finally { await page.close(); }
  });

  T("performance : budget de poids, de requêtes, de décalage de mise en page ; aucun script bloquant, aucune ressource tierce, aucune ressource sans version", async () => {
    const { page } = await open("/admin/extensions");
    try { assert.deepEqual(await perfPublic(page, "Classic · "), [], "budget de performance dépassé"); } finally { await page.close(); }
  });

  T("thème Aérien (livré) : aperçu et activation par l'interface, rendu propre au thème, accessibilité sombre et clair, mobile, clavier, budget de performance ; retour à Classic", async () => {
    const { page } = await open("/admin/themes"), card = (n) => page.locator(".theme", { hasText: n });
    try {
      assert.match(await card("Aérien").innerText(), /Livré/); assert.ok(await card("Aérien").locator("img.shot").count(), "aperçu du thème");
      assert.doesNotMatch(await card("Aérien").innerText(), /Actif/, "livré mais pas activé");
      await page.emulateMedia({ colorScheme: "light" });
      await card("Aérien").getByRole("button", { name: "Prévisualiser" }).click(); await page.waitForURL(/\/admin\/themes\/preview\/aerien\//, { timeout: 60000 });
      assert.equal(await page.evaluate(() => getComputedStyle(document.body).backgroundColor), "rgb(250, 247, 242)", "papier chaud en clair (aperçu)");
      assert.match(await page.evaluate(() => getComputedStyle(document.body).fontFamily), /Iowan|Palatino|Georgia|serif/i, "empattements");
      assert.ok(await page.locator(".extras").count(), "gabarit propre au thème : colonnes latérales sous l'article");
      await page.emulateMedia({ colorScheme: "dark" });
      assert.equal(await page.evaluate(() => getComputedStyle(document.body).backgroundColor), "rgb(29, 26, 23)", "brun profond en sombre (aperçu)");
      await page.goto(site + "/admin/themes");
      await card("Aérien").getByRole("button", { name: "Activer" }).click();
      await page.waitForFunction(() => /Aérien[\s\S]{0,300}Actif/.test(document.querySelector(".themes")?.innerText || ""), null, { timeout: 90000 });
      for (let i = 0; i < 100 && !/themes\/aerien\/style\.css/.test(readFileSync(join(copy, "dist", "index.html"), "utf8")); i++) await new Promise((r) => setTimeout(r, 300));
      assert.match(readFileSync(join(copy, "dist", "index.html"), "utf8"), /class="wrap reading"/, "site publié avec le gabarit du thème");
      assert.ok(existsSync(join(copy, "dist", "themes", "aerien", "style.css")), "feuille de style publiée");
      const problems = [...await auditPublic(page, "Aérien · "), ...await overflowPublic(page, "Aérien · "), ...await tabThrough(page, publicSite + "/article-piege/", "public Aérien"), ...await perfPublic(page, "Aérien · ")];
      assert.deepEqual(problems, [], "défauts du thème Aérien");
    } finally {
      await page.setViewportSize({ width: 1280, height: 800 }); await page.emulateMedia({ colorScheme: null });
      await page.goto(site + "/admin/themes"); await card("Classic").getByRole("button", { name: "Activer" }).click();
      await page.waitForFunction(() => /Classic[\s\S]{0,300}Actif/.test(document.querySelector(".themes")?.innerText || ""), null, { timeout: 90000 });
      await page.close();
    }
  });

  T("migration WordPress par l'interface : vérifications préalables, envoi, analyse, import, « Et maintenant ? », rapport téléchargeable, plugin désactivé ensuite", async () => {
    const { page } = await open("/admin/extensions");
    try {
      await page.locator(".plugin", { hasText: "Import WordPress" }).getByRole("button", { name: "Activer" }).click(); await page.waitForSelector('#side a[href="/admin/migration"]', { state: "attached" });
      await page.goto(site + "/admin/migration");
      // Avant de commencer : l'état réel du blog est affiché (aucune sauvegarde sur une installation neuve)
      await page.waitForFunction(() => document.querySelectorAll("#wp-pre-list li").length >= 5, null, { timeout: 15000 });
      const pre = await page.innerText("#wp-pre-list"); assert.match(pre, /Aucune sauvegarde réussie/); assert.match(pre, /article\(s\) et \d+ page\(s\) existent déjà/); assert.match(pre, /ancien site WordPress doit rester en ligne/);
      assert.ok(await page.locator('#wp-pre-list a[href="/admin/backup"]').count(), "lien vers les sauvegardes");
      // Envoi et analyse
      await page.setInputFiles("#wp-file", { name: "export.xml", mimeType: "text/xml", buffer: Buffer.from(WP_EXPORT) }); await page.click("#wp-analyse");
      await page.waitForFunction(() => /2 article\(s\)/.test(document.getElementById("wp-analysis").innerText), null, { timeout: 15000 }); assert.match(await page.innerText("#wp-analysis"), /2 article\(s\)/); assert.match(await page.innerText("#wp-analysis"), /1 page\(s\)/);
      assert.ok(await page.locator("#wp-menu option", { hasText: "Principal" }).count(), "le menu de l'export est proposé");
      // Import : images décochées (aucun accès réseau dans le test), brouillons inclus, menu repris
      await page.uncheck('#wp-run input[name="images"]'); await page.check('#wp-run input[name="drafts"]'); await page.selectOption("#wp-menu", "Principal"); await page.click("#wp-go");
      await page.waitForSelector("#wp-next:not([hidden])", { timeout: 60000 });
      const next = await page.innerText("#wp-next"); assert.match(next, /3 élément\(s\) à relire/); assert.match(next, /Voyage à Lisbonne/); assert.match(next, /Brouillon en cours[\s\S]{0,20}brouillon/); assert.match(next, /1 fichier\(s\) lié\(s\)/, "PDF resté sur l'ancien site signalé");
      assert.ok(await page.locator('#wp-next a[href="/admin/posts/voyage-lisbonne"]').count(), "lien d'édition de l'article importé");
      assert.match(await page.innerText("#wp-report"), /Menu « Principal » repris/);
      // Rapport téléchargeable
      const [dl] = await Promise.all([page.waitForEvent("download"), page.getByRole("link", { name: "Télécharger le rapport" }).click()]);
      const report = JSON.parse(readFileSync(await dl.path(), "utf8")); assert.equal(report.state, "done"); assert.equal(report.report.created.length, 3); assert.equal(report.site.title, "Ancien blog");
      // Contenu réellement écrit et publié
      const md = readFileSync(join(copy, "posts", "voyage-lisbonne.md"), "utf8");
      assert.match(md, /description: Mon voyage à Lisbonne en trois jours/, "description SEO (Yoast) reprise"); assert.match(md, /tags: Portugal, Villes d'Europe/, "taxonomie d'extension reprise"); assert.match(readFileSync(join(copy, "posts", "brouillon-en-cours.md"), "utf8"), /draft: true/);
      assert.deepEqual(JSON.parse(readFileSync(join(copy, "config", "menu.json"), "utf8")).map((m) => m.label), ["Contactez-moi", "Blog"], "menu WordPress repris"); assert.ok(existsSync(join(copy, "config", "menu.avant-wordpress.json")), "ancien menu conservé");
      for (let i = 0; i < 100 && !existsSync(join(copy, "dist", "voyage-lisbonne", "index.html")); i++) await new Promise((r) => setTimeout(r, 300));
      assert.match(readFileSync(join(copy, "dist", "voyage-lisbonne", "index.html"), "utf8"), /<meta name="description" content="Mon voyage à Lisbonne en trois jours/, "site republié avec la description SEO"); assert.ok(!existsSync(join(copy, "dist", "brouillon-en-cours", "index.html")), "le brouillon n'est pas publié");
      // Un des liens « Et maintenant ? » ouvre bien l'éditeur
      await page.locator('#wp-next a[href="/admin/posts/voyage-lisbonne"]').click(); await page.waitForURL(/\/admin\/posts\/voyage-lisbonne/); assert.equal(await page.inputValue("#title"), "Voyage à Lisbonne");
      // Migration terminée : désactiver le plugin
      await page.goto(site + "/admin/migration"); await page.waitForSelector("#wp-next:not([hidden])");
      await page.getByRole("button", { name: /désactiver le plugin/ }).click(); await page.waitForURL(/\/admin\/extensions/);
      assert.match(await page.locator(".plugin", { hasText: "Import WordPress" }).locator(".pill").innerText(), /Inactif/); assert.equal(await page.locator('#side a[href="/admin/migration"]').count(), 0);
    } finally { await page.close(); }
  });

  T("mobile (390 px) : aucune rubrique du menu ne déborde de l'écran", async () => {
    const { page } = await open("/admin/extensions", { width: 390, height: 800 });
    const hrefs = [...new Set(await page.locator("#side a[href^='/admin/']").evaluateAll((a) => a.map((x) => x.getAttribute("href"))))].filter((h) => !/\/(logout|publish|migration)$/.test(h));
    const bad = [];
    for (const h of hrefs) {
      await page.goto(site + h);
      const over = await page.evaluate(() => [...document.querySelectorAll("main *, .topbar *")].filter((e) => { const r = e.getBoundingClientRect(); return r.width > 0 && r.right > window.innerWidth + 1 && !e.closest("pre, table, .tblwrap, .scroll, [style*=overflow], dialog"); }).slice(0, 4).map((e) => `${e.tagName.toLowerCase()}${e.className ? "." + String(e.className).split(" ")[0] : ""}→${Math.round(e.getBoundingClientRect().right)}`));
      if (over.length || await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth + 1)) bad.push(`${h} : ${over.join(", ") || "scrollWidth"}`);
    }
    await page.close(); assert.deepEqual(bad, [], "pages qui débordent à 390 px");
  });

  T("plugin tiers d'exemple « Bonjour » par l'interface : détecté inactif, activation confirmée, menu, page, réglages, import d'archive (refus puis succès), désactivation, suppression", async () => {
    const SHOTS = process.env.MDCMS_SHOTS || "";                                                // dossier de captures d'écran facultatif (relecture visuelle)
    const shot = async (page, name) => { if (SHOTS) await page.screenshot({ path: join(SHOTS, `${name}.png`), fullPage: true }); };
    cpSync(join(ROOT, "docs", "exemples", "plugin-bonjour"), join(copy, "plugins", "bonjour"), { recursive: true });   // « déposé » dans plugins/, sans redémarrage
    const { page } = await open("/admin/extensions"), card = (n) => page.locator(".plugin", { hasText: n });
    assert.ok(await page.locator("#plugin-form").isVisible(), "formulaire d'import présent"); await shot(page, "1-extensions-detecte");
    const c = card("Bonjour").first(); assert.match(await c.locator(".pill").first().innerText(), /Inactif/); assert.match(await c.innerText(), /dossier plugins\//); assert.match(await c.innerText(), /Lire la liste de vos contenus publiés/, "permissions affichées");
    assert.equal(await page.locator('#side a[href="/admin/ext/bonjour"]').count(), 0, "pas de menu tant qu'inactif");
    const confirm = await c.locator("form[data-confirm]").first().getAttribute("data-confirm"); assert.match(confirm, /code tiers/); assert.match(confirm, /isolé/); assert.match(confirm, /figés|modification/, "la confirmation rappelle les droits et l'empreinte");
    await c.getByRole("button", { name: "Activer" }).click(); await page.waitForURL(/\/admin\/extensions/);
    assert.match(await card("Bonjour").first().locator(".pill").first().innerText(), /Actif/); assert.equal(await page.locator('#side a[href="/admin/ext/bonjour"]').count(), 1, "entrée de menu ajoutée"); await shot(page, "2-extensions-actif");
    await page.locator("#side summary", { hasText: "Outils" }).click(); assert.ok(await page.locator('#side a[href="/admin/ext/bonjour"]').isVisible(), "visible dans Outils");
    await page.locator('#side a[href="/admin/ext/bonjour"]').click(); await page.waitForURL(/\/admin\/ext\/bonjour/);
    assert.equal(await page.locator("h1").innerText(), "Bonjour"); assert.match(await page.locator("main").innerText(), /Bonjour !/); assert.match(await page.locator("main").innerText(), /Vos derniers articles/);
    assert.ok(await page.locator("main a", { hasText: "Article piège" }).count(), "la liste des articles publiés est affichée"); assert.match(await page.locator(".crumb").innerText(), /Outils.*Bonjour/s, "fil d'Ariane"); await shot(page, "3-page-bonjour");
    await page.fill('input[name="message"]', "Salut depuis le navigateur"); await page.fill('input[name="limite"]', "1"); await page.getByRole("button", { name: "Enregistrer" }).click(); await page.waitForURL(/saved=1/);
    assert.match(await page.locator("main").innerText(), /Réglages enregistrés/); assert.match(await page.locator("main").innerText(), /Salut depuis le navigateur/); assert.equal(await page.locator("main .prose li").count(), 1, "le réglage « limite » est appliqué"); await shot(page, "4-reglages");
    // import par archive : un identifiant déjà présent est refusé avec la raison, un nouveau est installé inactif
    await page.goto(site + "/admin/extensions");
    const zip = (id, name) => writeZip([{ name: "plugin.json", data: Buffer.from(JSON.stringify({ id, name, version: "1.0.0", description: "Archive de test.", permissions: [] })) }, { name: "index.mjs", data: Buffer.from("export const handle = () => null;") }]);
    await page.setInputFiles("#plugin-file", { name: "bonjour.zip", mimeType: "application/zip", buffer: zip("bonjour", "Doublon") }); await page.click("#plugin-go");
    await page.waitForSelector("#plugin-out .flash.err"); assert.match(await page.locator("#plugin-out").innerText(), /existe déjà/); await shot(page, "5-import-refuse");
    await page.setInputFiles("#plugin-file", { name: "zippe.zip", mimeType: "application/zip", buffer: zip("zippe", "Plugin zippé") }); await page.click("#plugin-go");
    await page.waitForSelector("#plugin-out .flash.ok"); assert.match(await page.locator("#plugin-out").innerText(), /installé \(inactif\)/);
    await page.waitForFunction(() => /Plugin zippé/.test(document.body.innerText), null, { timeout: 8000 });
    assert.match(await card("Plugin zippé").first().locator(".pill").first().innerText(), /Inactif/); assert.match(await card("Plugin zippé").first().innerText(), /importé/); await shot(page, "6-import-reussi");
    await card("Plugin zippé").first().getByRole("button", { name: "Supprimer" }).click(); await page.waitForURL(/\/admin\/extensions/); assert.equal(await card("Plugin zippé").count(), 0, "supprimé depuis l'interface");
    // le plugin déposé dans plugins/ se désactive depuis l'interface mais ne se supprime pas (dossier à retirer à la main)
    await card("Bonjour").first().getByRole("button", { name: "Désactiver" }).click(); await page.waitForURL(/\/admin\/extensions/);
    assert.match(await card("Bonjour").first().locator(".pill").first().innerText(), /Inactif/); assert.equal(await page.locator('#side a[href="/admin/ext/bonjour"]').count(), 0, "menu retiré");
    assert.equal(await card("Bonjour").first().getByRole("button", { name: "Supprimer" }).count(), 0, "pas de bouton Supprimer pour un dossier de plugins/");
    const gone = await open("/admin/ext/bonjour"); assert.equal(gone.status, 404, "page fermée une fois désactivé"); await gone.page.close(); await page.close();
  });

  T("plugin tiers d'exemple « Vitrine » par l'interface : permissions affichées, activation, site publié modifié (en-tête, pied de page, fin d'article, page, style), rapport, réglages, désactivation", async () => {
    const SHOTS = process.env.MDCMS_SHOTS || "";
    const shot = async (page, name) => { if (SHOTS) await page.screenshot({ path: join(SHOTS, `${name}.png`), fullPage: true }); };
    const dist = (f) => join(copy, "dist", f), read = (f) => readFileSync(dist(f), "utf8");
    const until = async (cond, what) => { for (let i = 0; i < 100; i++) { try { if (cond()) return; } catch { /* pas encore généré */ } await new Promise((r) => setTimeout(r, 300)); } assert.fail("délai dépassé : " + what); };
    cpSync(join(ROOT, "docs", "exemples", "plugin-vitrine"), join(copy, "plugins", "vitrine"), { recursive: true });
    const { page } = await open("/admin/extensions"), card = (n) => page.locator(".plugin", { hasText: n });
    const c = card("Vitrine").first(); assert.match(await c.locator(".pill").first().innerText(), /Inactif/);
    const txt = await c.innerText();
    for (const w of [/en-tête/i, /pied de page|texte/i, /pages? publique|page/i, /feuille de style|style/i]) assert.match(txt, w, "chaque permission du site est décrite : " + w);
    assert.ok(!existsSync(dist("plan/index.html")) && !existsSync(dist("plugins/vitrine.css")), "rien n'est publié tant que le plugin est inactif"); await shot(page, "v1-detecte");
    const confirm = await c.locator("form[data-confirm]").first().getAttribute("data-confirm"); assert.match(confirm, /site/i, "la confirmation évoque le site");
    await c.getByRole("button", { name: "Activer" }).click(); await page.waitForURL(/\/admin\/extensions/);
    await until(() => existsSync(dist("plan/index.html")) && existsSync(dist("plugins/vitrine.css")), "site régénéré à l'activation");
    await page.reload(); const on = card("Vitrine").first(); assert.match(await on.locator(".pill").first().innerText(), /Actif/);
    assert.match(await on.innerText(), /dernière génération/, "rapport de génération affiché"); assert.match(await on.innerText(), /plan/, "la page publiée est citée"); await shot(page, "v2-actif");
    // ce que voit un visiteur sur le site public
    const pubPage = await ctx.newPage(); watch(pubPage);
    await pubPage.goto(publicSite + "/");
    assert.equal(await pubPage.locator('meta[name="theme-color"]').getAttribute("content"), "#0b64a8", "balise d'en-tête");
    assert.match(await pubPage.locator("footer").first().innerText(), /MD-CMS/, "mention du pied de page");
    assert.equal(await pubPage.locator('link[rel="stylesheet"][href^="/plugins/vitrine.css"]').count(), 1, "feuille de style du plugin liée");
    await shot(pubPage, "v3-accueil");
    await pubPage.goto(publicSite + "/article-piege/"); assert.match(await pubPage.locator("article").first().innerText(), /Merci de votre lecture/, "bloc de fin d'article");
    assert.equal(await pubPage.locator("article a[href='/plan/']").count(), 1, "lien vers la page du plugin");
    await pubPage.goto(publicSite + "/plan/"); assert.match(await pubPage.locator("main").innerText(), /Plan du site/); assert.ok(await pubPage.locator("main a", { hasText: "Article piège" }).count(), "le plan liste les articles"); await shot(pubPage, "v4-plan");
    await pubPage.goto(publicSite + "/notes-internes/"); assert.match(await pubPage.locator('meta[name="robots"]').getAttribute("content"), /noindex/, "page non indexée");
    assert.doesNotMatch(read("sitemap.xml"), /notes-internes/, "absente du plan de site XML");
    assert.equal(await pubPage.evaluate(() => document.querySelectorAll("script[src*='plugin'], iframe").length), 0, "aucun script ni cadre ajouté par le plugin");
    // réglages : la couleur et la mention changent, le site est régénéré
    await page.goto(site + "/admin/ext/vitrine"); assert.equal(await page.locator("h1").innerText(), "Vitrine");
    await page.fill('input[name="couleur"]', "#aa2200"); await page.fill('input[name="mention"]', "Fait main, **sans fard**."); await page.getByRole("button", { name: "Enregistrer" }).click(); await page.waitForURL(/saved=1/);
    await until(() => /#aa2200/i.test(read("index.html")) && /sans fard/.test(read("index.html")), "site régénéré après changement de réglages");
    await pubPage.goto(publicSite + "/"); assert.equal(await pubPage.locator('meta[name="theme-color"]').getAttribute("content"), "#aa2200"); assert.match(await pubPage.locator("footer").first().innerHTML(), /<strong>sans fard<\/strong>/);
    // désactivation : le site revient à l'état d'origine
    await page.goto(site + "/admin/extensions"); await card("Vitrine").first().getByRole("button", { name: "Désactiver" }).click(); await page.waitForURL(/\/admin\/extensions/);
    await until(() => !existsSync(dist("plan/index.html")) && !/aa2200/i.test(read("index.html")), "site nettoyé à la désactivation");
    assert.doesNotMatch(read("index.html"), /vitrine\.css|sans fard/); await pubPage.close(); await page.close();
  });

  T("aucune erreur JavaScript, violation de CSP ni ressource introuvable pendant tous ces parcours", () => {
    assert.deepEqual(errors, []);
  });
});
