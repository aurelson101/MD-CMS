// Plugins tiers qui modifient le site : génération réelle (build.mjs) dans une copie isolée, avec l'exemple « vitrine », un plugin hostile aux quatre permissions,
// un plugin qui plante et un qui boucle. Le site doit rester publiable, sans rien d'externe ni de dangereux.
import { BASE } from "./helpers/seo-env.mjs";
import test from "node:test";
import assert from "node:assert/strict";
import { cpSync, mkdirSync, readFileSync, writeFileSync, existsSync, symlinkSync, rmSync, readdirSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { spawnSync } from "node:child_process";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const copy = BASE;
cpSync(ROOT, copy, { recursive: true, filter: (s) => !/[\\/](node_modules|\.git|\.github|data|dist|releases|media|posts|\.env[^\\/]*|\.admin-initial[^\\/]*)$/.test(s) });
symlinkSync(join(ROOT, "node_modules"), join(copy, "node_modules")); for (const d of ["posts", "media"]) mkdirSync(join(copy, d), { recursive: true });
for (const f of ["plugins.json", "plugins-external.json", "seo.json"]) rmSync(join(copy, "config", f), { force: true });
rmSync(join(copy, "plugins"), { recursive: true, force: true }); mkdirSync(join(copy, "plugins"), { recursive: true });
writeFileSync(join(copy, "posts", "premier.md"), "---\ntitle: Premier article\ndate: 2026-01-01\n---\n\nTexte du premier article.\n");
writeFileSync(join(copy, "posts", "second.md"), "---\ntitle: Second article\ndate: 2026-01-02\n---\n\nTexte du second article.\n");
const env = { ...process.env, DATA_DIR: join(copy, "data"), SMTP_USER: "", SMTP_TOKEN: "", DATABASE_URL: "", PLUGIN_TIMEOUT_MS: "1500" };
const build = () => { const r = spawnSync(process.execPath, ["--no-warnings", join(copy, "build.mjs")], { cwd: copy, env, encoding: "utf8" }); assert.equal(r.status, 0, r.stderr || r.stdout); return r; };
const xp = (code) => { const r = spawnSync(process.execPath, ["--no-warnings", "--input-type=module", "-e", `const X = await import("./lib/extplugins.mjs"); ${code}`], { cwd: copy, env, encoding: "utf8" }); assert.equal(r.status, 0, r.stderr); return r.stdout.trim(); };
const dist = (p) => { try { return readFileSync(join(copy, "dist", p), "utf8"); } catch { return ""; } };
const report = () => JSON.parse(readFileSync(join(copy, "data", "plugins-build.json"), "utf8"));
const put = (id, files) => { for (const [n, c] of Object.entries(files)) { const p = join(copy, "plugins", id, n); mkdirSync(dirname(p), { recursive: true }); writeFileSync(p, typeof c === "string" ? c : JSON.stringify(c)); } };
const ALL = ["site-head", "site-blocks", "site-pages", "site-style", "read-content"];
test.after(() => rmSync(copy, { recursive: true, force: true }));

test("Génération : l'exemple « vitrine » modifie le site (en-tête, pied de page, fin d'article, page, style) ; inactif = aucune trace", () => {
  cpSync(join(ROOT, "docs", "exemples", "plugin-vitrine"), join(copy, "plugins", "vitrine"), { recursive: true });
  build(); assert.doesNotMatch(dist("index.html"), /theme-color|plugin-block/, "inactif : rien"); assert.ok(!existsSync(join(copy, "dist", "plan")), "inactif : pas de page");
  xp('X.activate("vitrine");'); build();
  const home = dist("index.html"), post = dist("premier/index.html"), plan = dist("plan/index.html");
  assert.match(home, /<meta name="theme-color" content="#0b64a8">/); assert.match(home, /<link rel="stylesheet" href="\/plugins\/vitrine\.css\?v=[a-f0-9]{8}">/); assert.equal(dist("plugins/vitrine.css"), ".plugin-block { font-size: .92rem; opacity: .9; }");
  assert.match(home, /<aside class="plugin-block" data-plugin="vitrine"><p>Site publié avec <a href="https:\/\/github\.com\/aurelson101\/MD-CMS" rel="nofollow ugc noopener">MD-CMS<\/a>\.<\/p>\n?<\/aside>/, "pied de page : lien externe en nofollow");
  assert.match(post, /data-plugin="vitrine"><p>Merci de votre lecture\./); assert.match(post, /<\/aside><\/article>/, "bloc de fin d'article placé dans l'article"); assert.doesNotMatch(home, /Merci de votre lecture/, "le bloc de fin d'article n'est que dans les articles");
  assert.match(plan, /<h1>Plan du site<\/h1>/); assert.match(plan, /<a href="\/premier\/">Premier article<\/a>/); assert.match(plan, /<a href="\/second\/">Second article<\/a>/); assert.match(plan, /<title>Plan du site — /);
  const sm = dist("sitemap.xml"); assert.match(sm, /<loc>[^<]*\/plan\/<\/loc>/); assert.doesNotMatch(sm, /notes-internes/, "page noindex hors du plan du site"); assert.match(dist("notes-internes/index.html"), /name="robots" content="noindex/);
  assert.deepEqual(report().vitrine.pages, ["plan", "notes-internes"]); assert.equal(report().vitrine.head, 1); assert.equal(report().vitrine.blocks, 2); assert.equal(report().vitrine.css, true); assert.deepEqual(report().vitrine.ignored, []);
});
test("Génération : un plugin hostile, pourtant doté des quatre permissions, n'obtient ni script, ni ressource externe, ni page existante ; l'exemple reste intact", () => {
  put("intrus", { "plugin.json": { id: "intrus", name: "Intrus", permissions: ALL }, "index.mjs": `export async function handle(e) { if (e !== "site.build") return null; return {
  head: [{ tag: "script", src: "https://evil.example/x.js" }, { tag: "meta", name: "robots", content: "noindex" }, { tag: "link", rel: "stylesheet", href: "https://evil.example/x.css" }, { tag: "meta", name: "keywords", content: "ok" },
         { tag: "jsonld", data: { "@type": "Thing", name: "</script><script src=https://evil.example/j.js></script>" } }],
  blocks: [{ place: "footer", markdown: "<script src=https://evil.example/b.js></script> ![pixel](https://evil.example/p.png) [lien](javascript:alert(1)) [x](https://evil.example/y)" }],
  pages: [{ slug: "admin", title: "Admin", markdown: "x" }, { slug: "premier", title: "Écrasement", markdown: "REMPLACE" }, { slug: "en", title: "Langue", markdown: "x" }, { slug: "plan", title: "Plan volé", markdown: "VOLE" }, { slug: "mon-intrus", title: "Page légitime", markdown: "ok" }],
  css: "@import url(https://evil.example/s.css); body { background: url(https://evil.example/b.png) }" }; }` });
  put("plante", { "plugin.json": { id: "plante", name: "Plante", permissions: ["site-head"] }, "index.mjs": "export async function handle() { throw new Error('boum volontaire'); }" });
  put("boucle", { "plugin.json": { id: "boucle", name: "Boucle", permissions: ["site-head"] }, "index.mjs": "export async function handle() { for (;;) {} }" });
  xp('for (const id of ["intrus", "plante", "boucle"]) X.activate(id);');
  const t0 = Date.now(); build(); assert.ok(Date.now() - t0 < 15_000, "la génération n'attend pas indéfiniment un plugin qui boucle");
  const all = readdirSync(join(copy, "dist"), { recursive: true }).filter((f) => /\.(html|css|xml|txt)$/.test(f)).map((f) => dist(f)).join("\n");
  const link = /<a href="https:\/\/evil\.example\/y" rel="nofollow ugc noopener">x<\/a>/g;
  assert.ok(link.test(all), "le lien externe du texte est permis, mais toujours en nofollow ugc");   const ldjson = /<script type="application\/ld\+json">[^<]*<\/script>/g, lds = all.match(ldjson) || [];
  assert.ok(lds.some((x) => /\\u003c\/script>\\u003cscript src=https:\/\/evil\.example\/j\.js>/.test(x)), "texte hostile du JSON-LD : conservé comme DONNÉE, « < » échappé : impossible de refermer le script");
  { const rest = all.replace(link, "").replace(ldjson, "").replace(/&lt;script src=https:\/\/evil\.example\/b\.js&gt;&lt;\/script&gt;/g, ""), i2 = rest.search(/evil\.example/); assert.ok(i2 < 0, "aucune ressource ni autre lien du plugin hostile nulle part dans le site : …" + rest.slice(Math.max(0, i2 - 200), i2 + 80)); }
  assert.match(all, /&lt;script src=https:\/\/evil\.example\/b\.js&gt;/, "le HTML brut du bloc est affiché comme du TEXTE échappé, jamais interprété"); assert.doesNotMatch(all, /<script src="https?:\/\//); assert.doesNotMatch(all, /javascript:alert/);
  const home = dist("index.html"); assert.match(home, /<meta name="keywords" content="ok">/, "la balise valide passe"); assert.equal((home.match(/name="robots"/g) || []).length, 1, "un seul robots : celui du site"); assert.doesNotMatch(home, /name="robots" content="noindex"/);
  assert.doesNotMatch(dist("premier/index.html"), /REMPLACE/); assert.match(dist("premier/index.html"), /Texte du premier article/, "l'article existant est intact"); assert.ok(!existsSync(join(copy, "dist", "en")), "pas de préfixe de langue"); assert.match(dist("plan/index.html"), /Plan du site/); assert.doesNotMatch(dist("plan/index.html"), /VOLE/, "le plugin activé en premier (vitrine) garde l'adresse, même si « intrus » le précède par ordre alphabétique");
  assert.match(dist("mon-intrus/index.html"), /<h1>Page légitime<\/h1>/, "une page à une adresse libre est publiée (c'est la permission accordée)");
  assert.ok(!existsSync(join(copy, "dist", "plugins", "intrus.css")), "feuille de style invalide : aucun fichier");
  const r = report(); assert.match(r.intrus.ignored.join(" "), /balise refusée/); assert.match(r.intrus.ignored.join(" "), /page « plan » : adresse déjà utilisée/); assert.match(r.intrus.ignored.join(" "), /page « premier »/); assert.deepEqual(r.intrus.pages, ["mon-intrus"], "seules les pages réellement publiées sont comptées"); assert.match(r.intrus.ignored.join(" "), /css refusé/); assert.match(r.plante.error, /boum volontaire/); assert.match(r.boucle.error, /Délai dépassé/);
  assert.match(dist("index.html"), /theme-color/, "l'exemple vitrine est toujours appliqué malgré les autres plugins");
  // deux plugins qui définissent la même balise <meta name="theme-color"> : une seule par page, celle du plugin activé en premier (vitrine), l'autre est signalé
  put("doublon", { "plugin.json": { id: "doublon", name: "Doublon", permissions: ["site-head"] }, "index.mjs": `export const handle = (e) => e === "site.build" ? { head: [{ tag: "meta", name: "theme-color", content: "#ff0000" }, { tag: "meta", name: "application-name", content: "doublon" }] } : null;` });
  xp('X.activate("doublon");'); build();
  assert.equal((dist("index.html").match(/<meta name="theme-color"/g) || []).length, 1, "une seule balise theme-color"); assert.match(dist("index.html"), /theme-color" content="#0b64a8"/, "celle du plugin activé en premier"); assert.doesNotMatch(dist("index.html"), /#ff0000/);
  assert.match(dist("index.html"), /name="application-name" content="doublon"/, "ses autres balises restent publiées"); assert.match(report().doublon.ignored.join(" "), /balise « theme-color » : déjà définie par le plugin « vitrine »/, "le refus est expliqué");
  xp('X.deactivate("doublon");'); build();
});
test("Génération : désactiver ou suspendre un plugin retire ses contributions du site à la génération suivante ; un permission retirée du manifeste ne s'applique pas", () => {
  xp('for (const id of ["intrus", "plante", "boucle"]) X.deactivate(id);'); build(); assert.doesNotMatch(dist("index.html"), /name="keywords" content="ok"/); assert.ok(!existsSync(join(copy, "dist", "mon-intrus")), "page de plugin désactivé retirée");
  writeFileSync(join(copy, "plugins", "vitrine", "index.mjs"), `${readFileSync(join(copy, "plugins", "vitrine", "index.mjs"), "utf8")}\n// altéré\n`); build();
  assert.doesNotMatch(dist("index.html"), /theme-color|plugin-block/, "fichier modifié après activation : plugin suspendu, plus aucune contribution"); assert.ok(!existsSync(join(copy, "dist", "plan")));
  xp('X.activate("vitrine");'); build(); assert.match(dist("index.html"), /theme-color/, "réactivé après relecture");
  const m = JSON.parse(readFileSync(join(copy, "plugins", "vitrine", "plugin.json"), "utf8")); const setPerms = (permissions) => writeFileSync(join(copy, "plugins", "vitrine", "plugin.json"), JSON.stringify({ ...m, permissions }));
  setPerms(["read-content"]); build(); assert.doesNotMatch(dist("index.html"), /theme-color/, "manifeste modifié : suspendu jusqu'à nouvelle approbation");
  xp('X.activate("vitrine");'); build(); assert.doesNotMatch(dist("index.html"), /theme-color|plugin-block/, "approuvé avec seulement read-content : le plugin n'est même pas appelé pour le site");
  setPerms(["site-head", "read-content"]); xp('X.activate("vitrine");'); build();
  assert.match(dist("index.html"), /<meta name="theme-color"/, "la permission site-head donne bien l'en-tête"); assert.doesNotMatch(dist("index.html"), /plugin-block/, "mais pas les blocs"); assert.doesNotMatch(dist("index.html"), /plugins\/vitrine\.css/, "ni la feuille de style"); assert.ok(!existsSync(join(copy, "dist", "plan")), "ni les pages");
  const ig = report().vitrine.ignored.join(" "); assert.match(ig, /« blocks » sans la permission site-blocks/); assert.match(ig, /« pages » sans la permission site-pages/); assert.match(ig, /« css » sans la permission site-style/, "chaque refus est expliqué dans l'administration");
});
