// Migration WordPress : lecture de l'export (XML), conversion HTML → Markdown, import complet (images, commentaires, redirections) et accès réservé à l'administrateur.
import test from "node:test";
import assert from "node:assert/strict";
import { cpSync, mkdtempSync, mkdirSync, readFileSync, existsSync, symlinkSync, rmSync, realpathSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { spawn, execFileSync } from "node:child_process";
import { createServer } from "node:net";
import { gzipSync } from "node:zlib";
import { parseXml, parseWxr, htmlToMarkdown, decodeEntities, htmlText, buildMenu } from "../lib/wordpress.mjs";
import { markdown } from "../lib/markdown.mjs";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const cdata = (s) => `<![CDATA[${s}]]>`;
const item = (o) => `<item><title>${cdata(o.title || "")}</title><link>${o.link || ""}</link><dc:creator>${cdata("admin")}</dc:creator><content:encoded>${cdata(o.html || "")}</content:encoded>
<excerpt:encoded>${cdata(o.excerpt || "")}</excerpt:encoded><wp:post_id>${o.id}</wp:post_id><wp:post_date>${o.date || "2020-05-12 14:30:00"}</wp:post_date><wp:post_name>${cdata(o.name || "")}</wp:post_name>
<wp:status>${cdata(o.status || "publish")}</wp:status><wp:post_password>${cdata(o.password || "")}</wp:post_password><wp:is_sticky>${o.sticky ? 1 : 0}</wp:is_sticky><wp:post_type>${cdata(o.type || "post")}</wp:post_type><wp:post_parent>${o.parent || 0}</wp:post_parent><wp:comment_status>${cdata(o.cstatus || "open")}</wp:comment_status>
${(o.cats || []).map(([d, n, nice]) => `<category domain="${d}" nicename="${nice}">${cdata(n)}</category>`).join("")}${o.thumb ? `<wp:postmeta><wp:meta_key>${cdata("_thumbnail_id")}</wp:meta_key><wp:meta_value>${cdata(o.thumb)}</wp:meta_value></wp:postmeta>` : ""}${Object.entries(o.meta || {}).map(([k, v]) => `<wp:postmeta><wp:meta_key>${cdata(k)}</wp:meta_key><wp:meta_value>${cdata(v)}</wp:meta_value></wp:postmeta>`).join("")}
${o.url ? `<wp:attachment_url>${cdata(o.url)}</wp:attachment_url>` : ""}${(o.comments || []).map((c) => `<wp:comment><wp:comment_id>${c.id}</wp:comment_id><wp:comment_author>${cdata(c.author)}</wp:comment_author><wp:comment_author_email>${cdata("x@example.com")}</wp:comment_author_email>
<wp:comment_date>${c.local || "2020-05-13 10:00:00"}</wp:comment_date><wp:comment_date_gmt>${c.gmt ?? c.date ?? "2020-05-13 08:00:00"}</wp:comment_date_gmt><wp:comment_content>${cdata(c.body)}</wp:comment_content><wp:comment_approved>${cdata(c.ok ?? "1")}</wp:comment_approved><wp:comment_type>${cdata(c.type ?? "comment")}</wp:comment_type><wp:comment_parent>${c.parent || 0}</wp:comment_parent></wp:comment>`).join("")}</item>`;
const wxr = (items) => `<?xml version="1.0" encoding="UTF-8" ?><rss version="2.0" xmlns:excerpt="http://wordpress.org/export/1.2/excerpt/" xmlns:content="http://purl.org/rss/1.0/modules/content/" xmlns:dc="http://purl.org/dc/elements/1.1/" xmlns:wp="http://wordpress.org/export/1.2/">
<channel><title>Mon vieux blog</title><link>https://old.example.org</link><language>fr-FR</language><wp:wxr_version>1.2</wp:wxr_version>${items.join("\n")}</channel></rss>`;

const navItem = (o) => `<item><title>${cdata(o.title || "")}</title><wp:post_id>${o.id}</wp:post_id><wp:post_type>${cdata("nav_menu_item")}</wp:post_type><wp:status>${cdata("publish")}</wp:status><wp:menu_order>${o.order}</wp:menu_order>
<category domain="nav_menu" nicename="principal">${cdata("Principal")}</category>${Object.entries({ _menu_item_type: o.type, _menu_item_menu_item_parent: o.parent || 0, _menu_item_object_id: o.object || 0, _menu_item_url: o.url || "" }).map(([k, v]) => `<wp:postmeta><wp:meta_key>${cdata(k)}</wp:meta_key><wp:meta_value>${cdata(v)}</wp:meta_value></wp:postmeta>`).join("")}</item>`;
const SITE = "https://old.example.org", UP = `${SITE}/wp-content/uploads/2020/05`;
const FIXTURE = wxr([
  item({ id: 10, title: "Premier &amp; meilleur", name: "premier", link: `${SITE}/2020/05/premier/`, thumb: 20, cats: [["category", "Uncategorized", "uncategorized"], ["post_tag", "Cuisine", "cuisine"], ["category", "Voyages", "voyages"]],
    html: `<p>Salut <strong>monde</strong></p>\n<p><a href="${UP}/photo.jpg"><img src="${UP}/photo-300x200.jpg" alt="Photo"></a></p>\n<p>Voir <a href="${SITE}/2020/06/deuxieme/">l'autre</a> et <a href="${SITE}/?p=11">encore</a></p>\n<p><img src="http://old.example.org/wp-content/uploads/2020/05/ancien.png" alt=""></p><p><img src="https://autre.example.net/x.png" alt="ailleurs"></p>`,
    comments: [{ id: 1, author: "Léa", body: "Super <b>article</b> !" }, { id: 2, author: "Max", body: "Merci Léa", parent: 1, date: "2020-05-14 09:00:00" }, { id: 3, author: "Spam", body: "acheter pas cher", ok: "0" }, { id: 4, author: "Ping", body: "pingback", type: "pingback" }, { id: 5, author: "Zoé", body: 'Voir <a href="https://zoe.example/page">mon site</a> !', gmt: "0000-00-00 00:00:00", local: "2020-05-15 10:00:00" }] }),
  item({ id: 11, title: "Deuxième", name: "deuxieme", link: `${SITE}/2020/06/deuxieme/`, date: "2020-06-01 10:00:00", html: `<p>Texte du deuxième article, assez long pour servir de description automatique à l'article. <a href="${SITE}/wp-content/uploads/2020/06/guide.pdf">Le guide</a> et <a href="https://autre.example.net/x/doc.pdf">un autre</a>.</p>`,
    cats: [["series", "Voyage en Islande", "voyage-islande"], ["language", "Français", "fr"], ["post_translations", "pll_abc", "pll_abc"], ["pa_couleur", "Rouge", "rouge"]],
    meta: { _yoast_wpseo_metadesc: "%%title%% : la description écrite à la main dans Yoast, plus utile que l'extrait automatique.", rank_math_description: "Ignorée : Yoast passe avant." } }),
  item({ id: 12, title: "Brouillon secret", name: "brouillon", status: "draft", html: "<p>pas encore</p>" }),
  item({ id: 13, title: "Programmé", name: "programme", status: "future", date: "2099-01-02 08:15:00", html: "<p>demain</p>" }),
  item({ id: 14, title: "À la corbeille", name: "corbeille", status: "trash", html: "<p>x</p>" }),
  item({ id: 15, title: "Admin réservé", name: "admin", html: "<p>adresse réservée</p>" }),
  item({ id: 16, title: "Bienvenue WP", name: "bienvenue", html: "<p>Contenu WordPress</p>" }),
  item({ id: 18, title: "Secret", name: "secret", password: "mdp", html: "<p>réservé</p>" }),
  item({ id: 19, title: "Épinglé", name: "epingle", sticky: true, html: "<p>en haut</p>" }),
  item({ id: 21, title: "T".repeat(250), name: "long-titre", html: "<p>titre très long</p>" }),
  item({ id: 17, title: "Accent", name: "caf%c3%a9-cr%c3%a8me", html: "<p>accents</p>" }),
  item({ id: 30, title: "À propos", type: "page", name: "mes-projets", link: `${SITE}/mes-projets/`, html: "<p>Qui suis-je ?</p>" }),
  item({ id: 20, title: "photo", type: "attachment", status: "inherit", url: `${UP}/photo.jpg`, parent: 10 }),
  navItem({ id: 101, order: 1, type: "post_type", object: 30 }), navItem({ id: 102, order: 2, title: "Blog", type: "custom", url: `${SITE}/blog/` }), navItem({ id: 103, order: 3, title: "GitHub", type: "custom", url: "https://github.com/exemple" }),
  navItem({ id: 104, order: 4, title: "Deuxième", type: "post_type", object: 11, parent: 102 }), navItem({ id: 105, order: 5, title: "Ancre", type: "custom", url: "#" }), navItem({ id: 106, order: 6, title: "Brouillon", type: "post_type", object: 12 }),
  navItem({ id: 107, order: 7, title: "Piégé", type: "custom", url: "javascript:alert(1)" }),
]);

// ---------- Lecture du XML ----------
test("XML : CDATA, entités, commentaires, balises auto-fermantes ; refus des entités personnalisées et des documents tronqués ou trop profonds", () => {
  const d = parseXml(`<?xml version="1.0"?><!-- c --><a x="1 &amp; 2"><b>un &lt;tag&gt; &#233; &#x1F600;</b><c><![CDATA[<p>brut & intact</p>]]></c><d/></a>`);
  const a = d.c[0];
  assert.equal(a.a.x, "1 & 2"); assert.equal(a.c[0].t, "un <tag> é 😀"); assert.equal(a.c[1].t, "<p>brut & intact</p>"); assert.equal(a.c[2].n, "d");
  assert.throws(() => parseXml(`<!DOCTYPE x [<!ENTITY a "aaaa"><!ENTITY b "&a;&a;&a;&a;">]><x>&b;</x>`), /entités/);
  assert.throws(() => parseXml("<a><b>"), /tronqué/);
  assert.throws(() => parseXml("<a>".repeat(200)), /profond/);
  assert.throws(() => parseXml("<a>" + "<b/>".repeat(1000) + "</a>", { maxNodes: 500 }), /trop de balises/);
  assert.equal(decodeEntities("&amp;lt; &unknown; &#0; &#xD800; &eacute;"), "&lt; &unknown;   é");
  assert.equal(htmlText("<p>Un&nbsp;<b>deux</b></p><script>x()</script><p>trois</p>"), "Un deux\ntrois");
});
test("WXR : articles, pages, brouillons, corbeille, étiquettes, catégories, vignette, commentaires, adresses percent-encodées", () => {
  const w = parseWxr(FIXTURE);
  assert.equal(w.site.title, "Mon vieux blog"); assert.equal(w.site.link, SITE);
  assert.equal(w.posts.length, 10); assert.equal(w.pages.length, 1); assert.equal(w.skipped.trash, 1); assert.equal(w.other.nav_menu_item, undefined);
  const second = w.posts.find((x) => x.id === 11);
  assert.equal(second.seo, "la description écrite à la main dans Yoast, plus utile que l'extrait automatique.", "variables Yoast retirées, Yoast avant Rank Math");
  assert.deepEqual(second.tags, ["Voyage en Islande"], "taxonomie d'extension reprise ; langue, traductions et attributs de boutique ignorés"); assert.equal(w.menus.get("Principal").length, 7);
  const p = w.posts.find((x) => x.id === 10);
  assert.equal(p.title, "Premier & meilleur"); assert.equal(p.date, "2020-05-12"); assert.equal(p.time, "14:30"); assert.deepEqual(p.tags, ["Cuisine"]); assert.deepEqual(p.categories, ["Voyages"]);
  assert.equal(p.thumb, 20); assert.equal(w.attachments.get(20).url, `${UP}/photo.jpg`);
  assert.equal(p.comments.length, 4, "pingback ignoré"); assert.equal(p.comments.filter((c) => c.approved).length, 3);
  assert.equal(w.posts.find((x) => x.id === 18).password, true); assert.equal(w.posts.find((x) => x.id === 19).sticky, true);
  const z = p.comments.find((c) => c.id === 5); assert.equal(z.ts, Date.parse("2020-05-15T10:00:00Z") / 1000, "date GMT nulle : date locale"); assert.equal(z.body, "Voir mon site (https://zoe.example/page) !");
  assert.equal(w.posts.find((x) => x.id === 17).slug, "cafe-creme");
  assert.throws(() => parseWxr("<rss><channel><title>x</title></channel></rss>"), /version WXR/);
  assert.throws(() => parseWxr("<html></html>"), /export WordPress/);
});

// ---------- HTML → Markdown ----------
const md = (h, o = {}) => htmlToMarkdown(h, { base: SITE, ...o }).markdown;
test("Conversion : texte, titres, listes, citations, code, tableaux, légendes, vidéos, « lire la suite »", () => {
  const m = md(`<!-- wp:heading --><h1>Un &amp; deux</h1><!-- /wp:heading --><p>A <strong>gras <em>et italique</em></strong>, <del>barré</del>, <code>x*y</code> et 2*3*4.<br>Après le saut</p>
<ul><li>Un</li><li>Deux<ul><li>Sous</li></ul></li></ul><ol><li>Un</li><li>Deux</li></ol><blockquote><p>Citation</p><p>Suite</p></blockquote>
<pre class="wp-block-code"><code class="language-php">&lt;?php echo 1;\n\`\`\`\n</code></pre><table><tr><th>A</th><th>B</th></tr><tr><td>1 | 2</td><td><b>x</b></td></tr></table>
<figure class="wp-block-image"><img src="${UP}/a.jpg" alt="Alt [x]"><figcaption>La <em>légende</em></figcaption></figure>
<iframe src="https://www.youtube.com/embed/dQw4w9WgXcQ?feature=oembed"></iframe><!--more--><p>Suite de l'article</p><hr>`);
  assert.match(m, /^## Un & deux\n/);
  assert.match(m, /A \*\*gras et italique\*\*, ~~barré~~, `x\*y` et 2∗3∗4\.\n\nAprès le saut/);
  assert.match(m, /- Un\n- Deux\n  - Sous/); assert.match(m, /1\. Un\n2\. Deux/);
  assert.match(m, /> Citation\n>\n> Suite/);
  assert.match(m, /```php\n<\?php echo 1;\n ```\n```/, "une ligne « ``` » dans le code ne ferme pas le bloc");
  assert.match(m, /\| A \| B \|\n\| --- \| --- \|\n\| 1 ¦ 2 \| \*\*x\*\* \|/);
  assert.match(m, /!\[Alt x\]\(https:\/\/old\.example\.org\/wp-content\/uploads\/2020\/05\/a\.jpg\)\n\n\*La légende\*/);
  assert.match(m, /\nhttps:\/\/www\.youtube\.com\/watch\?v=dQw4w9WgXcQ\n/); assert.match(m, /\n<!--more-->\n\nSuite de l'article\n\n---$/);
});
test("Conversion : contenu classique sans <p>, shortcodes, galeries, éléments dangereux ou inutiles", () => {
  const att = new Map([[5, { id: 5, url: `${UP}/g1.jpg`, alt: "Un", parent: 1 }], [6, { id: 6, url: `${UP}/g2.jpg`, alt: "Deux", parent: 1 }]]);
  const r = htmlToMarkdown(`Premier paragraphe\navec retour\n\nSecond paragraphe\n\n[gallery ids="5,6"]\n\n[caption id="a" align="aligncenter" width="300"]<a href="${UP}/c.jpg"><img src="${UP}/c-150x150.jpg" alt="C"></a> Légende du caption[/caption]\n\n[embed]https://youtu.be/abcdefghijk[/embed]\n\n[contact-form-7 id="1"] [sic] voir [1]\n\n<script>alert(1)</script><style>p{}</style><a href="javascript:alert(1)">piège</a> <a href="data:text/html,x">data</a> <img src="x.gif" width="1" height="1"><span class="x">ok</span>`, { base: SITE, attachments: att, postId: 1 });
  const m = r.markdown;
  assert.match(m, /^Premier paragraphe\n\navec retour\n\nSecond paragraphe/, "lignes vides = paragraphes, saut simple = nouveau paragraphe");
  assert.match(m, /:::gallery\n!\[Un\]\([^)]*g1\.jpg\)\n!\[Deux\]\([^)]*g2\.jpg\)\n:::/);
  assert.match(m, /!\[C\]\([^)]*c-150x150\.jpg\)\n\n\*Légende du caption\*/);
  assert.match(m, /https:\/\/youtu\.be\/abcdefghijk/);
  assert.doesNotMatch(m, /contact-form|alert|piège.*\]\(|data:|javascript:|\.gif/); assert.match(m, /piège/); assert.match(m, /\[sic\] voir \[1\]/);
  assert.deepEqual(r.warnings, ["[contact-form-7]"]);
  assert.equal(htmlToMarkdown(`<p>${"x".repeat(50)}</p>`.repeat(3), {}).markdown.split("\n\n").length, 3);
});
test("Conversion : le Markdown produit se rend sans HTML brut, les débuts de ligne piégeux sont neutralisés, les entrées hostiles restent bornées", () => {
  const m = md(`<p># pas un titre</p><p>- pas une liste</p><p>1. pas numéroté</p><p>> pas une citation</p><p>\`\`\`pas du code</p><p>:::note x</p><p>---</p><p><img src="javascript:alert(1)"><a href="https://x.fr/a b(c)">lien (espaces)</a></p>`);
  const html = markdown(m);
  assert.doesNotMatch(html, /<h\d|<ul|<ol|<blockquote|<div class="code"|<aside|<hr/);
  assert.match(html, /href="https:\/\/x\.fr\/a%20b%28c%29"/);
  const t = Date.now();
  md("<div>".repeat(5000) + "x" + "</div>".repeat(5000)); md("<p>a</p>".repeat(20000)); md("<b>".repeat(30000)); md("<table>" + "<tr><td>1</td>".repeat(5000)); md("<ul>" + "<li><ul>".repeat(500));
  md("<".repeat(100000)); md(`<a href="${"a".repeat(1_000_000)}">x</a>`);
  assert.ok(Date.now() - t < 6000, `trop lent : ${Date.now() - t} ms`);
  for (const bad of ['<img src=x onerror=alert(1)>', "<svg onload=alert(1)>", "<iframe srcdoc='<script>1</script>'>", '<a href="  javascript:1">x</a>', "<form action=x><input></form>"]) assert.doesNotMatch(markdown(md(bad)), /onerror|onload|srcdoc|javascript:|<script|<form/i, bad);
});

test("Conversion : contenu WordPress réel (blocs Gutenberg, images en chargement différé, CDN, fins de ligne Windows)", () => {
  const U = `${SITE}/wp-content/uploads/2023/01`;
  const html = `<!-- wp:image {"id":5} --><figure class="wp-block-image size-large"><img src="${U}/a-1024x683.jpg" alt="Alt A" class="wp-image-5"/><figcaption class="wp-element-caption">Légende A</figcaption></figure><!-- /wp:image -->
<!-- wp:gallery --><figure class="wp-block-gallery has-nested-images columns-2"><!-- wp:image --><figure class="wp-block-image"><img src="${U}/g1.jpg" alt="G1"/></figure><!-- /wp:image --><!-- wp:image --><figure class="wp-block-image"><img src="${U}/g2.jpg" alt="G2"/></figure><!-- /wp:image --></figure><!-- /wp:gallery -->
<!-- wp:heading {"level":3} --><h3 class="wp-block-heading">Sous-titre</h3><!-- /wp:heading --><!-- wp:quote --><blockquote class="wp-block-quote"><p>Citation</p><cite>Auteur</cite></blockquote><!-- /wp:quote -->
<!-- wp:embed --><figure class="wp-block-embed is-type-video"><div class="wp-block-embed__wrapper">\nhttps://www.youtube.com/watch?v=abcdefghijk\n</div></figure><!-- /wp:embed -->
<!-- wp:columns --><div class="wp-block-columns"><div class="wp-block-column"><p>Col 1</p></div><div class="wp-block-column"><p>Col 2</p></div></div><!-- /wp:columns -->
<!-- wp:buttons --><div class="wp-block-buttons"><div class="wp-block-button"><a class="wp-block-button__link" href="https://x.example/achat">Acheter</a></div></div><!-- /wp:buttons -->
<!-- wp:file --><div class="wp-block-file"><a href="${U}/doc.pdf">Document</a><a href="${U}/doc.pdf" class="wp-block-file__button" download>Télécharger</a></div><!-- /wp:file -->
<!-- wp:preformatted --><pre class="wp-block-preformatted">ligne 1<br>ligne 2</pre><!-- /wp:preformatted --><!-- wp:details --><details><summary>Résumé</summary><p>Détail</p></details><!-- /wp:details -->
<!-- wp:list --><ul><!-- wp:list-item --><li>Un</li><!-- /wp:list-item --><!-- wp:list-item --><li>Deux<ul><li>Sous</li></ul></li><!-- /wp:list-item --></ul><!-- /wp:list -->
<p><img src="data:image/gif;base64,R0lGODlhAQABAAAAACH5BAEKAAEALAAAAAABAAEAAAICTAEAOw==" data-src="${U}/lazy.jpg" alt="Paresseuse" class="lazyload"><noscript><img src="${U}/lazy.jpg" alt="Paresseuse"></noscript></p>
<p><img src="//i0.wp.com/old.example.org/wp-content/uploads/2023/01/cdn.jpg?resize=300%2C200&amp;ssl=1" alt="CDN"></p>`.replace(/\n/g, "\r\n");
  const r = htmlToMarkdown(html, { base: SITE }), m = r.markdown;
  assert.match(m, new RegExp(`^!\\[Alt A\\]\\(${U.replace(/[/.]/g, "\\$&")}/a-1024x683\\.jpg\\)\\n\\n\\*Légende A\\*`));
  assert.match(m, /:::gallery\n!\[G1\]\([^)]*g1\.jpg\)\n!\[G2\]\([^)]*g2\.jpg\)\n:::/); assert.match(m, /### Sous-titre/); assert.match(m, /> Citation\n>\n> \*Auteur\*/);
  assert.match(m, /\nhttps:\/\/www\.youtube\.com\/watch\?v=abcdefghijk\n/); assert.match(m, /Col 1\n\nCol 2/); assert.match(m, /\[Acheter\]\(https:\/\/x\.example\/achat\)/);
  assert.equal((m.match(/doc\.pdf/g) || []).length, 1, "le bouton « Télécharger » ne double pas le lien du fichier");
  assert.match(m, /```\nligne 1\nligne 2\n```/); assert.match(m, /Résumé\n\nDétail/); assert.match(m, /- Un\n- Deux\n  - Sous/);
  assert.match(m, /!\[Paresseuse\]\([^)]*lazy\.jpg\)/, "l'image en chargement différé n'est pas perdue (data: ignoré, data-src utilisé)"); assert.equal((m.match(/lazy\.jpg/g) || []).length, 1, "pas de doublon avec le <noscript>");
  assert.match(m, /!\[CDN\]\(https:\/\/i0\.wp\.com\/[^)]*cdn\.jpg\?resize=300%2C200&ssl=1\)/);
  assert.ok(r.images.some((u) => u.endsWith("/lazy.jpg")) && r.images.length === 5);
  audit(markdown(m), "rendu du contenu converti");
});
function audit(html, ctx) { assert.doesNotMatch(html.replace(/<(\/?)(h\d|p|ul|ol|li|blockquote|figure|figcaption|em|strong|a|img|div|table|thead|tbody|tr|th|td|pre|code|span|aside|hr|details|summary)\b[^>]*>/g, ""), /[<>]/, `${ctx} : HTML non échappé`); }

// ---------- Import complet, dans une copie isolée du projet ----------
const copy = realpathSync(mkdtempSync(join(tmpdir(), "mdcms-wp-")));
cpSync(ROOT, copy, { recursive: true, filter: (s) => !/[\\/](node_modules|\.git|\.github|data|dist|releases|\.env[^\\/]*|\.admin-initial[^\\/]*)$/.test(s) });
symlinkSync(join(ROOT, "node_modules"), join(copy, "node_modules"));
mkdirSync(join(copy, "data"), { recursive: true }); mkdirSync(join(copy, "media"), { recursive: true });
mkdirSync(join(copy, "posts"), { recursive: true });   // article existant qui entre en conflit avec l'export : le test ne dépend pas du contenu de l'installation
writeFileSync(join(copy, "posts", "bienvenue.md"), "---\ntitle: Bienvenue\ndate: 2020-01-01\n---\n\nContenu d'origine du blog.\n");
const env = { ...process.env, DATA_DIR: join(copy, "data"), SMTP_USER: "", SMTP_TOKEN: "", DATABASE_URL: "" };
test.after(() => rmSync(copy, { recursive: true, force: true }));

test("Import : adresses, images (originales, une seule fois), liens internes, commentaires, redirections ; relançable sans doublon", () => {
  writeFileSync(join(copy, "export.xml"), FIXTURE);
  const driver = `
    import { readFileSync } from "node:fs";
    import { openDb } from "./server/db.mjs";
    import { createWpImport } from "./server/wpimport.mjs";
    const { default: sharp } = await import("sharp"), calls = [], db = await openDb();
    const png = (u) => sharp({ create: { width: 30 + u.length, height: 20, channels: 3, background: { r: (u.length * 7) % 255, g: 90, b: (u.length * 13) % 255 } } }).png().toBuffer();   // une image différente par adresse
    const sniff = (b) => (b.subarray(0, 4).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47])) ? "png" : null);
    const fetchImage = async (u) => { calls.push(u); if (/ancien\\.png$/.test(u) && u.startsWith("http:")) throw new Error("HTTP 400"); if (/introuvable/.test(u)) throw new Error("HTTP 404"); return png(u.replace(/^http:/, "https:")); };
    const wp = createWpImport({ V: {}, db, sniff, fetchImage, rebuild: async () => {}, audit: async () => {}, json() {}, send() {} });
    const out = [];
    const go = async (o) => { const a = wp.analyse(readFileSync("export.xml")); await wp.run({ posts: true, pages: true, images: true, comments: true, redirects: true, onConflict: "skip", ...o }, 1, { headers: {}, socket: {} }); return a; };
    const a = await go({ menu: "Principal" });
    const st = JSON.parse(readFileSync("data/migration/status.json", "utf8"));
    out.push({ analysis: a.counts, conflicts: a.conflicts, job: st.job.state, report: st.job.report, calls: calls.slice(), bienvenueTouched: readFileSync("posts/bienvenue.md", "utf8").includes("Contenu WordPress") });
    out.push({ comments: await db.all("SELECT slug, name, body, status, parent_id, created_at, email FROM comments ORDER BY id") });
    await go({ onConflict: "replace" });
    const st2 = JSON.parse(readFileSync("data/migration/status.json", "utf8")).job; out.push({ comments2: (await db.get("SELECT COUNT(*) n FROM comments")).n, state2: st2, bienvenueReplaced: readFileSync("posts/bienvenue.md", "utf8").includes("Contenu WordPress") });
    console.log("RESULT" + JSON.stringify(out)); await db.close();`;
  writeFileSync(join(copy, "driver.mjs"), driver);
  const stdout = execFileSync(process.execPath, ["--no-warnings", "driver.mjs"], { cwd: copy, env, encoding: "utf8" });
  const [first, cm, second] = JSON.parse(stdout.split("RESULT")[1]);
  assert.equal(first.job, "done", JSON.stringify(first.report.errors));
  assert.deepEqual(first.analysis.posts, 10); assert.ok(first.conflicts.posts.includes("bienvenue"));
  const slugs = first.report.created.map((c) => c.slug).sort();
  assert.deepEqual(slugs, ["admin-2", "cafe-creme", "deuxieme", "epingle", "long-titre", "mes-projets", "premier", "programme"], "brouillon, corbeille et article protégé exclus ; « admin » réservé → admin-2");
  assert.deepEqual(first.report.skipped.map((s) => s.slug), ["bienvenue"]);
  // images : l'original est demandé (pas la miniature -300x200), une seule fois ; http → https ; l'hôte étranger n'est pas téléchargé
  assert.ok(first.calls.includes(`${UP}/photo.jpg`)); assert.ok(!first.calls.some((c) => /300x200|autre\.example/.test(c)), first.calls.join(" "));
  assert.equal(first.calls.filter((c) => /photo\.jpg/.test(c)).length, 1);
  assert.equal(first.report.images.done, 2); assert.equal(first.report.images.failed, 0); assert.equal(first.report.images.remote, 1);
  const post = readFileSync(join(copy, "posts", "premier.md"), "utf8");
  assert.match(post, /^---\ntitle: Premier & meilleur\ndate: 2020-05-12\ntags: Cuisine, Voyages\nimage: photo-[0-9a-f]{6}\.webp\n---/);
  assert.match(post, /!\[Photo\]\(\/media\/photo-[0-9a-f]{6}\.webp\)/, "lien vers l'original supprimé, image locale");
  assert.match(post, /\[l'autre\]\(\/deuxieme\/\) et \[encore\]\(\/deuxieme\/\)/, "liens internes réécrits (permalien et ?p=ID)");
  assert.match(post, /!\[\]\(\/media\/ancien-[0-9a-f]{6}\.webp\)/);   // http:// remis en https://
  const deux = readFileSync(join(copy, "posts", "deuxieme.md"), "utf8");
  assert.match(deux, /description: la description écrite à la main dans Yoast/, "description de l'extension SEO préférée à l'extrait automatique"); assert.match(deux, /tags: Voyage en Islande\n/, "taxonomie d'extension reprise en étiquette");
  assert.deepEqual(first.report.files, [`${SITE}/wp-content/uploads/2020/06/guide.pdf`], "PDF de l'ancien site signalé, PDF d'un autre site ignoré"); assert.ok(first.report.warnings.some((w) => /1 fichier\(s\) lié\(s\)/.test(w)), "avertissement sur les fichiers restés sur l'ancien site"); assert.match(post, /!\[ailleurs\]\(https:\/\/autre\.example\.net\/x\.png\)/);
  assert.ok(!existsSync(join(copy, "posts", "secret.md")), "article protégé par mot de passe : jamais importé publiquement");
  assert.match(readFileSync(join(copy, "posts", "epingle.md"), "utf8"), /pinned: true/); assert.ok(/^title: T{200}$/m.test(readFileSync(join(copy, "posts", "long-titre.md"), "utf8")), "titre ramené à 200 caractères");
  assert.match(readFileSync(join(copy, "posts", "programme.md"), "utf8"), /date: 2099-01-02\ntime: 08:15/); assert.doesNotMatch(readFileSync(join(copy, "posts", "programme.md"), "utf8"), /draft/);
  assert.match(readFileSync(join(copy, "pages", "mes-projets.md"), "utf8"), /^---\ntitle: À propos\norder: 99/);
  assert.ok(!existsSync(join(copy, "posts", "brouillon.md")) && !existsSync(join(copy, "posts", "corbeille.md")));
  assert.equal(first.bienvenueTouched, false, "« bienvenue » existant intact avec la politique « ne pas toucher »");
  // commentaires : approuvés seulement, réponse rattachée, e-mail non conservé, texte nettoyé
  assert.equal(cm.comments.length, 3); assert.equal(cm.comments[0].body, "Super article !"); assert.equal(cm.comments[0].email, null);
  assert.equal(cm.comments[0].status, "approved"); assert.equal(cm.comments[1].parent_id > 0, true); assert.equal(cm.comments[0].created_at, Date.parse("2020-05-13T08:00:00Z") / 1000);
  // menu WordPress : entrées reprises dans config/menu.json, ancien menu sauvegardé, entrées inutilisables écartées
  assert.deepEqual(JSON.parse(readFileSync(join(copy, "config", "menu.json"), "utf8")), [{ label: "À propos", url: "/mes-projets/" }, { label: "Blog", url: "/blog/", children: [{ label: "Deuxième", url: "/deuxieme/" }] }, { label: "GitHub", url: "https://github.com/exemple" }]);
  assert.ok(existsSync(join(copy, "config", "menu.avant-wordpress.json"))); assert.deepEqual(first.report.menu, { name: "Principal", items: 3, skipped: 3 });
  // anciennes adresses
  assert.deepEqual(JSON.parse(readFileSync(join(copy, "config", "redirects.json"), "utf8")), { "/2020/05/premier/": "/premier/", "/2020/06/deuxieme/": "/deuxieme/" });
  assert.ok(!existsSync(join(copy, "data", "migration", "export.xml")), "le fichier d'export est supprimé après l'import");
  // 2e passage en mode « remplacer » (fichier renvoyé) : pas de commentaire en double, l'existant est remplacé
  assert.equal(second.comments2, 3); assert.equal(second.state2.state, "done", JSON.stringify(second.state2.report.errors));
  assert.equal(second.bienvenueReplaced, true); assert.ok(second.state2.report.replaced.some((c) => c.slug === "premier") && second.state2.report.replaced.some((c) => c.slug === "bienvenue"));
});

test("Serveur : accès réservé à l'administrateur, envoi et import par l'interface, page de redirection générée, tout reste en brouillon sur demande", async (t) => {
  // le test précédent a importé dans la même copie : on repart d'un état propre
  for (const s of ["premier", "deuxieme", "programme", "cafe-creme", "admin-2", "admin-3", "bienvenue-2"]) rmSync(join(copy, "posts", `${s}.md`), { force: true });
  rmSync(join(copy, "pages", "mes-projets.md"), { force: true }); rmSync(join(copy, "config", "redirects.json"), { force: true }); rmSync(join(copy, "data", "migration"), { recursive: true, force: true });
  const port = await new Promise((r) => { const s = createServer(); s.listen(0, "127.0.0.1", () => { const p = s.address().port; s.close(() => r(p)); }); }), site = `http://127.0.0.1:${port}`;
  mkdirSync(join(copy, "config"), { recursive: true }); writeFileSync(join(copy, "config", "plugins.json"), JSON.stringify({ active: { "wordpress-import": true } }));   // plugin livré, désactivé par défaut : activé pour ce test
  const child = spawn(process.execPath, ["--no-warnings", join(copy, "server", "server.mjs")], { cwd: copy, env: { ...env, PORT: String(port), SITE_URL: site } }); let log = "";
  child.stdout.on("data", (d) => (log += d)); child.stderr.on("data", (d) => (log += d)); t.after(() => child.kill("SIGTERM"));
  for (let i = 0; i < 100 && !/en écoute/.test(log); i++) await new Promise((r) => setTimeout(r, 100));
  assert.match(log, /en écoute/, log);
  process.env.DATA_DIR = env.DATA_DIR; const { openDb } = await import("../server/db.mjs"), A = await import("../server/auth.mjs"), db = await openDb(); t.after(() => db.close());
  const now = Math.floor(Date.now() / 1000), user = async (role, csrf) => {
    const id = (await db.run("INSERT INTO users (email, name, pw_hash, must_change, totp_enabled, created_at, role) VALUES (?, ?, 'x', 0, 1, ?, ?)", `${role}@example.com`, role, now, role)).lastInsertRowid, tk = A.randomToken();
    await db.run("INSERT INTO sessions (id, user_id, stage, csrf, created, expires) VALUES (?, ?, 'ok', ?, ?, ?)", A.sha256(tk), id, csrf, now, now + 3600);
    return (path, o = {}) => fetch(site + path, { method: o.method || "GET", redirect: "manual", body: o.body, headers: { cookie: `__Host-sid=${tk}`, "x-csrf": csrf, origin: site, "x-real-ip": "10.1.1.1", "user-agent": "Mozilla/5.0 test", ...(o.headers || {}) } });
  };
  const admin = await user("admin", "ca"), editor = await user("editor", "ce"), anon = (path, o = {}) => fetch(site + path, { method: o.method || "GET", redirect: "manual", body: o.body, headers: { origin: site, "x-real-ip": "10.1.1.2", "user-agent": "Mozilla/5.0 test", ...(o.headers || {}) } });
  // invisible et inaccessible : visiteurs, éditeurs, et route d'envoi
  for (const p of ["/admin/migration", "/admin/migration/status"]) { assert.equal((await anon(p)).status, 303, p); assert.equal((await editor(p)).status, 403, p); }
  for (const [m, p] of [["POST", "/admin/migration/run"], ["POST", "/admin/transfer/import"]]) { assert.ok([303, 403].includes((await anon(p, { method: m, body: "x", headers: { "x-source": "wordpress" } })).status)); assert.equal((await editor(p, { method: m, body: "x", headers: { "x-source": "wordpress" } })).status, 403); }
  assert.ok(!/migration|wordpress/i.test(await (await anon("/")).text()), "aucune trace dans le site public");
  const page = await (await admin("/admin/migration")).text(); assert.match(page, /Migration WordPress/); assert.match(page, /id="wp-file"/);
  const up = (body, h = {}) => admin("/admin/transfer/import", { method: "POST", body, headers: { "content-type": "application/xml", "x-source": "wordpress", ...h } });
  // envoi invalide, jeton absent, puis valide (XML puis .gz)
  assert.equal((await up("<html>pas wordpress</html>")).status, 400);
  assert.equal((await up(FIXTURE, { "x-csrf": "faux" })).status, 403);
  let r = await up(gzipSync(Buffer.from(FIXTURE))); assert.equal(r.status, 200); const j = await r.json(); assert.equal(j.analysis.counts.posts, 10); assert.deepEqual(j.analysis.counts.comments, 3);
  assert.equal((await admin("/admin/migration/run", { method: "POST", body: "{}", headers: { "x-csrf": "faux" } })).status, 403);
  r = await admin("/admin/migration/run", { method: "POST", body: JSON.stringify({ posts: true, pages: true, comments: true, redirects: true, allDraft: true, onConflict: "rename" }), headers: { "content-type": "application/json" } });
  assert.equal(r.status, 202);
  let st; for (let i = 0; i < 300; i++) { st = await (await admin("/admin/migration/status")).json(); if (st.job.state !== "running") break; await new Promise((x) => setTimeout(x, 200)); }
  assert.equal(st.job.state, "done", JSON.stringify(st.job));
  assert.ok(st.job.report.created.every((c) => c.draft), "« tout en brouillon » respecté");
  assert.match(readFileSync(join(copy, "posts", "premier.md"), "utf8"), /draft: true/);
  assert.ok(st.job.report.created.some((c) => c.renamed === "bienvenue"), "politique « adresse voisine »");
  // un brouillon n'est pas publié : pas de page, donc pas de redirection d'ancienne adresse non plus
  assert.ok(!existsSync(join(copy, "dist", "premier", "index.html")) && !existsSync(join(copy, "dist", "2020", "05", "premier", "index.html")));
  const logs = await db.all("SELECT event FROM audit WHERE event LIKE 'wp_%'"); assert.ok(logs.some((l) => l.event === "wp_import_start") && logs.some((l) => l.event === "wp_import"));
  // 2e import en publiant : la page publiée apparaît avec sa redirection depuis l'ancienne adresse
  await up(FIXTURE);
  assert.equal((await admin("/admin/migration/run", { method: "POST", body: JSON.stringify({ posts: true, pages: true, redirects: true, onConflict: "replace" }), headers: { "content-type": "application/json" } })).status, 202);
  for (let i = 0; i < 300; i++) { st = await (await admin("/admin/migration/status")).json(); if (st.job.state !== "running") break; await new Promise((x) => setTimeout(x, 200)); }
  assert.equal(st.job.state, "done", JSON.stringify(st.job));
  const redirectPage = join(copy, "dist", "2020", "05", "premier", "index.html");
  assert.ok(existsSync(join(copy, "dist", "premier", "index.html")), "article publié");
  assert.match(readFileSync(redirectPage, "utf8"), /<meta http-equiv="refresh" content="0; url=\/premier\/">/); assert.match(readFileSync(redirectPage, "utf8"), /rel="canonical" href="http:\/\/127\.0\.0\.1:\d+\/premier\/"/);
  assert.equal((await admin("/admin/migration/clear", { method: "POST", body: "" })).status, 200);
});

test("Menu WordPress : deux niveaux au plus, 30 entrées au plus, orphelins remontés, adresses refusées, liens de l'ancien site relatifs", () => {
  const e = (id, parent, title, url, extra = {}) => ({ id, parent, order: id, title, type: "custom", objectId: 0, url, ...extra });
  const r = buildMenu([e(1, 0, "A", "https://www.old.example.org/a/?x=1#top"), e(2, 1, "B", "/b/"), e(3, 2, "C (petit-enfant)", "/c/"), e(4, 99, "Orphelin", "/o/"), e(5, 0, "", "/vide/"), e(6, 0, "Tab", "java\tscript:x"), e(7, 0, "Tax", "", { type: "taxonomy", objectId: 4 })],
    { base: "https://old.example.org", resolve: () => null, term: (id) => (id === 4 ? "Cuisine & co" : ""), hasTag: (slug) => slug === "cuisine-co" });
  assert.deepEqual(r.items, [{ label: "A", url: "/a/#top", children: [{ label: "B", url: "/b/" }, { label: "C (petit-enfant)", url: "/c/" }] }, { label: "Orphelin", url: "/o/" }, { label: "Tax", url: "/tags/cuisine-co/" }]);   // un orphelin (parent absent de l'export) remonte au premier niveau
  assert.equal(r.skipped, 2);                                                   // titre vide, adresse piégée
  // rubrique sans adresse (« # ») : prend l'adresse de sa première entrée enfant, même si l'enfant précède son parent dans le fichier ; sans enfant utilisable, elle est écartée
  const h = buildMenu([e(2, 1, "Enfant", "/enfant/"), e(1, 0, "Rubrique", "#"), e(3, 0, "Seule", "#"), e(4, 0, "Tag absent", "", { type: "taxonomy", objectId: 9 })], { term: () => "Inconnu", hasTag: () => false });
  assert.deepEqual(h.items, [{ label: "Rubrique", url: "/enfant/", children: [{ label: "Enfant", url: "/enfant/" }] }]); assert.equal(h.skipped, 2);
  const many = buildMenu(Array.from({ length: 80 }, (_, i) => e(i + 1, 0, `M${i}`, `/m${i}/`)));
  assert.equal(many.items.length, 30); assert.equal(many.skipped, 50);
  assert.deepEqual(buildMenu([e(1, 0, "x".repeat(200), "/x/")]).items[0].label.length, 60);
});
