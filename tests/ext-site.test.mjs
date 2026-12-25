// Permissions « modifier le site » des plugins tiers : assainissement des contributions (lib/extplugins.mjs → sanitizeSite / pluginHtml). Aucun fichier touché.
import "./helpers/seo-env.mjs";
import test from "node:test";
import assert from "node:assert/strict";
import { sanitizeSite, pluginHtml, SITE_PERMS, PERMISSIONS, validateManifest } from "../lib/extplugins.mjs";

const ALL = SITE_PERMS;
const manifest = (permissions) => validateManifest({ id: "essai", name: "Essai", permissions }, "essai");

test("Permissions : quatre droits « site-* » déclarables, décrits en clair ; un manifeste peut les demander", () => {
  assert.deepEqual(SITE_PERMS, ["site-head", "site-blocks", "site-pages", "site-style"]); for (const p of SITE_PERMS) assert.ok(PERMISSIONS[p].length > 40, p);
  assert.deepEqual(manifest(["site-head", "site-pages"]).permissions, ["site-head", "site-pages"]); assert.throws(() => manifest(["site"]), /Permission inconnue/);
});
test("Sans permission, rien n'est repris : chaque contribution est ignorée et signalée", () => {
  const out = { head: [{ tag: "meta", name: "keywords", content: "a" }], blocks: [{ place: "footer", markdown: "x" }], pages: [{ slug: "page-x", title: "T", markdown: "x" }], css: "body{color:red}" };
  const r = sanitizeSite(out, []); assert.deepEqual([r.head.length, r.blocks.length, r.pages.length, r.css], [0, 0, 0, ""]); assert.equal(r.ignored.length, 4); assert.match(r.ignored.join(" "), /site-head.*site-blocks.*site-pages.*site-style/s);
  const only = sanitizeSite(out, ["site-head"]); assert.equal(only.head.length, 1); assert.equal(only.blocks.length + only.pages.length, 0, "une permission n'ouvre pas les autres");
  for (const bad of [null, undefined, 42, "x", []]) assert.match(sanitizeSite(bad, ALL).ignored[0], /sans contributions/);
});
test("En-tête : balises autorisées seulement, valeurs échappées, jamais de script ni d'attribut libre ; JSON-LD sans fermeture de script possible", () => {
  const out = sanitizeSite({ head: [
    { tag: "meta", name: "theme-color", content: '#fff" onload="alert(1)' }, { tag: "meta", name: "google-site-verification", content: "abc123" }, { tag: "meta", name: "fediverse:creator", content: "@moi@exemple.org" },
    { tag: "meta", name: "robots", content: "noindex" }, { tag: "meta", name: "description", content: "écrase la description" }, { tag: "meta", "http-equiv": "refresh", content: "0;url=https://evil.example" }, { tag: "meta", name: "viewport", content: "x" },
    { tag: "link", rel: "me", href: "https://mastodon.example/@moi" }, { tag: "link", rel: "alternate", type: "application/rss+xml", href: "/autre.xml", title: 'Flux "X"' }, { tag: "link", rel: "alternate", type: "text/html", href: "/x/" },
    { tag: "link", rel: "stylesheet", href: "https://evil.example/x.css" }, { tag: "link", rel: "canonical", href: "https://evil.example/" }, { tag: "link", rel: "preconnect", href: "https://tracker.example" }, { tag: "link", rel: "me", href: "javascript:alert(1)" }, { tag: "link", rel: "me", href: "//evil.example/x" }, { tag: "link", rel: "me", href: 'https://e.example/"><script>' },
    { tag: "script", src: "https://evil.example/x.js" }, { tag: "style", content: "body{}" }, { tag: "jsonld", data: { "@context": "https://schema.org", "@type": "Thing", name: "</script><script>alert(1)</script>" } }, "pas un objet", null,
  ] }, ALL), r = out.head.join("\n");
  assert.match(r, /<meta name="theme-color" content="#fff&quot; onload=&quot;alert\(1\)">/, "valeur échappée : pas d'attribut injecté"); assert.doesNotMatch(r, /google-site-verification|abc123/, "code de validation de propriété : refusé"); assert.match(out.ignored.join(" "), /google-site-verification[^;]*refusée[^;]*propriété/); assert.match(r, /fediverse:creator/);
  assert.match(r, /<link rel="me" href="https:\/\/mastodon\.example\/@moi">/); assert.match(r, /type="application\/rss\+xml" title="Flux &quot;X&quot;"/);
  assert.doesNotMatch(r, /name="robots"|name="description"|http-equiv|viewport|stylesheet|canonical|preconnect|javascript:|\/\/evil|<script>alert|tracker|src=|<style/i);
  assert.equal((r.match(/<script/g) || []).length, 1, "un seul script : le JSON-LD"); assert.match(r, /<script type="application\/ld\+json">\{[^<]*\\u003c\/script>\\u003cscript>alert\(1\)\\u003c\/script>[^<]*\}<\/script>/, "« < » échappé dans le JSON-LD : impossible de refermer le script");
  const lots = sanitizeSite({ head: Array.from({ length: 40 }, (_, i) => ({ tag: "meta", name: "keywords", content: `k${i}` })) }, ALL); assert.equal(lots.head.length, 20, "20 balises au plus"); assert.match(lots.ignored.join(" "), /plus de 20/);
  const ld = Array.from({ length: 8 }, () => ({ tag: "jsonld", data: { a: 1 } })); assert.equal(sanitizeSite({ head: ld }, ALL).head.length, 5, "5 JSON-LD au plus");
  assert.match(sanitizeSite({ head: [{ tag: "jsonld", data: { x: "a".repeat(25_000) } }] }, ALL).ignored.join(), /trop volumineux/);
});
test("Texte mis en forme : HTML brut et javascript: neutralisés, images externes retirées (pixel espion), liens externes en nofollow ugc, liens et images du site conservés", () => {
  const h = pluginHtml('Texte [site](/a/) [ext](https://exemple.org/x) [js](javascript:alert(1)) ![pixel](https://track.example/p.png) ![proto](//track.example/p.png) ![local](/media/a.webp)\n\n<script>alert(1)</script> <img src=x onerror=alert(1)> <iframe src="https://e.x"></iframe>');
  assert.doesNotMatch(h, /<(script|iframe)\b|<img[^>]*onerror|track\.example|href="javascript:/i, "aucune vraie balise dangereuse (le texte échappé reste du texte)"); assert.match(h, /<a href="\/a\/">site<\/a>/, "lien interne intact"); assert.match(h, /<a href="https:\/\/exemple\.org\/x" rel="nofollow ugc noopener">ext<\/a>/);
  assert.match(h, /<img src="\/media\/a\.webp"/, "image du site conservée"); assert.equal((h.match(/<img/g) || []).length, 1);
  assert.equal((h.match(/rel="/g) || []).length, 1, "un seul rel par lien externe");
});
test("Blocs et pages : emplacements connus, taille bornée, HTML rendu par MD-CMS ; adresse de page valide", () => {
  const r = sanitizeSite({ blocks: [{ place: "footer", markdown: "**ok**" }, { place: "sidebar", title: "Titre <b>x</b>", markdown: "côté" }, { place: "post-end", markdown: "fin" }, { place: "header", markdown: "non" }, { place: "footer", markdown: "x".repeat(21_000) }, { place: "footer" }],
    pages: [{ slug: "ma-page", title: "Ma page", description: "d", markdown: "# Salut\n\n<script>x</script>" }, { slug: "Majuscule", title: "T", markdown: "x" }, { slug: "../evil", title: "T", markdown: "x" }, { slug: "a", title: "T", markdown: "x" }, { slug: "ok-page", title: "", markdown: "x" }, { slug: "page-noindex", title: "T", markdown: "x", noindex: true }] }, ALL);
  assert.deepEqual(r.blocks.map((b) => b.place), ["footer", "sidebar", "post-end"]); assert.match(r.blocks[0].html, /<strong>ok<\/strong>/); assert.equal(r.blocks[1].title, "Titre b x /b", "titre en texte simple (balises neutralisées)");
  assert.deepEqual(r.pages.map((g) => [g.slug, g.noindex]), [["ma-page", false], ["page-noindex", true]]); assert.doesNotMatch(r.pages[0].html, /<script/); assert.match(r.pages[0].html, /<h1 id="salut">Salut<\/h1>/);
  assert.equal(sanitizeSite({ blocks: Array.from({ length: 9 }, () => ({ place: "footer", markdown: "x" })) }, ALL).blocks.length, 5, "5 blocs au plus"); assert.equal(sanitizeSite({ pages: Array.from({ length: 15 }, (_, i) => ({ slug: `page-${i}`, title: "T", markdown: "x" })) }, ALL).pages.length, 10, "10 pages au plus");
});
test("Feuille de style : acceptée si elle ne charge rien d'extérieur ; @import, ressources externes, expression() refusés ; 50 Ko au plus", () => {
  assert.equal(sanitizeSite({ css: "footer{color:#444}.plugin-block{border:1px solid #ccc}" }, ALL).css, "footer{color:#444}.plugin-block{border:1px solid #ccc}");
  for (const css of ['@import url("https://evil.example/x.css");', "body{background:url(https://evil.example/p.png)}", "body{background:url(//evil.example/p.png)}", "a{width:expression(alert(1))}", "body{behavior:url(x.htc)}", "a{background:image-set('https://e.x/a.png' 1x)}", "x".repeat(50_001)]) { const r = sanitizeSite({ css }, ALL); assert.equal(r.css, "", css.slice(0, 40)); assert.match(r.ignored.join(), /css/); }
  assert.equal(sanitizeSite({ css: 12 }, ALL).css, "");
});
