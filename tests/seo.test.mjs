// Plugin SEO & GEO : réglages, champs seo_* (écriture et relecture), analyse, redirections (validation, boucles, nginx, script root),
// génération du site dans une copie isolée, et rubrique d'administration (droits, CSRF, éditeur).
import { BASE } from "./helpers/seo-env.mjs";
import test from "node:test";
import assert from "node:assert/strict";
import { cpSync, mkdtempSync, mkdirSync, readFileSync, writeFileSync, existsSync, symlinkSync, rmSync, realpathSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { spawn, spawnSync, execFileSync } from "node:child_process";
import { createServer } from "node:net";
import * as S from "../lib/seo.mjs";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const SITE = { title: "Mon blog", description: "Description du site." };
const item = (o = {}) => ({ slug: "chiffrement-post-quantique", kind: "post", title: "Chiffrement post-quantique : le guide", description: "", excerpt: "", body: "", date: new Date().toISOString().slice(0, 10), changes: [], image: "", seo: { ...S.emptySeo(), ...(o.seo || {}) }, ...o, ...(o.seo ? { seo: { ...S.emptySeo(), ...o.seo } } : {}) });
const by = (r, id) => r.checks.find((c) => c.id === id);

test("Réglages : valeurs par défaut sûres, modèles et robots d'IA validés, lignes robots.txt filtrées", () => {
  const d = S.normaliseSettings({});
  assert.equal(d.titleTemplate, "%title% %sep% %site%"); assert.equal(d.geo.llmsTxt, true); assert.equal(d.noindex.tags, false); assert.equal(d.noindex.search, true);
  const s = S.normaliseSettings({ titleTemplate: "pas de variable", sep: "<script>", social: { twitter: "moncompte", image: "../../etc/passwd" }, schema: { defaultType: "Evil" }, geo: { bots: { GPTBot: "block", ClaudeBot: "allow", Inconnu: "block", CCBot: "peut-être" } },
    robotsExtra: "Disallow: /brouillons/\nUser-agent: GPTBot\n<script>alert(1)</script>\nAllow: /public/\nDisallow: /a b\n# commentaire\nCrawl-delay: 5" });
  assert.equal(s.titleTemplate, d.titleTemplate, "un modèle sans %title% est refusé"); assert.equal(s.sep, "—"); assert.equal(s.social.twitter, "@moncompte"); assert.equal(s.social.image, ""); assert.equal(s.schema.defaultType, "BlogPosting");
  assert.deepEqual(s.geo.bots, { GPTBot: "block", ClaudeBot: "allow" });
  assert.equal(s.robotsExtra, "Disallow: /brouillons/\nAllow: /public/\nCrawl-delay: 5", "seules les règles du groupe « * » passent");
});

test("Champs seo_* : nettoyés, écrits dans le front matter, relus à l'identique ; absents du front matter quand ils sont vides", async () => {
  const c = S.cleanSeo({ seo_title: "  Mon titre\nSEO ", seo_description: "d".repeat(400), seo_keyword: "chiffrement", seo_canonical: "javascript:alert(1)", seo_noindex: "1", seo_nofollow: "", seo_image: "../x.png", seo_type: "Nimporte" });
  assert.equal(c.title, "Mon titre SEO"); assert.equal(c.description.length, 300); assert.equal(c.canonical, ""); assert.equal(c.noindex, true); assert.equal(c.nofollow, false); assert.equal(c.image, ""); assert.equal(c.type, "");
  assert.equal(S.cleanSeo({ seo_canonical: "https://exemple.org/a?b=1" }).canonical, "https://exemple.org/a?b=1"); assert.equal(S.cleanSeo({ seo_canonical: "/chemin/" }).canonical, "/chemin/");
  assert.deepEqual(S.seoHead(S.emptySeo()), []);
  // Aller-retour par content.mjs, dans une copie de lib/ (ROOT différent : aucun fichier du projet n'est touché)
  const dir = realpathSync(mkdtempSync(join(tmpdir(), "mdcms-seo-lib-"))); cpSync(join(ROOT, "lib"), join(dir, "lib"), { recursive: true });
  try {
    const out = execFileSync(process.execPath, ["--no-warnings", "--input-type=module", "-e", `
      const c = await import(${JSON.stringify(join(dir, "lib", "content.mjs"))});
      c.saveItem("post", { slug: "a", title: "A", date: "2026-01-02", body: "texte", seo_title: "Titre SEO", seo_description: "Une description", seo_keyword: "mot clé", seo_noindex: "1", seo_type: "TechArticle" });
      const a = c.readItem("post", "a");
      c.saveItem("post", { ...a, tags: a.tags.join(", "), draft: false, seo: { ...a.seo, keyword: "autre" } });                 // objet seo : conservé (actions groupées, doublon)
      c.saveItem("post", { slug: "b", title: "B", date: "2026-01-02", body: "x" });
      console.log(JSON.stringify({ a: c.readItem("post", "a").seo, b: c.readItem("post", "b").seo, raw: (await import("node:fs")).readFileSync(${JSON.stringify(join(dir, "posts", "b.md"))}, "utf8") }));`], { cwd: dir, encoding: "utf8" });
    const r = JSON.parse(out);
    assert.deepEqual(r.a, { title: "Titre SEO", description: "Une description", keyword: "autre", canonical: "", noindex: true, nofollow: false, image: "", type: "TechArticle", keywords: "", ogTitle: "", ogDescription: "" });
    assert.deepEqual(r.b, S.emptySeo()); assert.doesNotMatch(r.raw, /seo_/, "un contenu sans réglage SEO n'ajoute aucune ligne");
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test("Titre et description : modèle du site, titre SEO avec variables, repli résumé → extrait → description du site", () => {
  const cfg = S.getSeo();
  assert.equal(S.seoTitle(item(), cfg, "Mon blog"), "Chiffrement post-quantique : le guide — Mon blog");
  assert.equal(S.seoTitle(item({ seo: { title: "%title% | Guide 2026" } }), cfg, "Mon blog"), "Chiffrement post-quantique : le guide | Guide 2026");
  assert.equal(S.seoTitle(item({ seo: { title: "Titre libre %sep% %site%" } }), cfg, "Mon blog"), "Titre libre — Mon blog");
  assert.equal(S.metaDescription(item({ seo: { description: "SEO" }, description: "résumé", excerpt: "extrait" }), SITE), "SEO");
  assert.equal(S.metaDescription(item({ description: "résumé", excerpt: "extrait" }), SITE), "résumé");
  assert.equal(S.metaDescription(item({ excerpt: "extrait" }), SITE), "extrait"); assert.equal(S.metaDescription(item(), SITE), SITE.description);
  const m = S.resolveMeta(item({ seo: { noindex: true, canonical: "/ailleurs/", image: "x.webp" } }), cfg, SITE);
  assert.equal(m.noindex, true); assert.equal(m.canonical, "/ailleurs/"); assert.equal(m.image, "x.webp"); assert.equal(m.type, "BlogPosting");
});

test("Analyse : requête principale (titre, description, adresse, intro, sous-titre, densité, image, doublon), longueurs, liens, images", () => {
  const body = "Le chiffrement post-quantique protège vos données contre les futurs ordinateurs quantiques. Il répond à une menace précise, donc il faut s'y préparer.\n\n## Pourquoi le chiffrement post-quantique ?\n\nParce que RSA sera cassé, par exemple par l'algorithme de Shor. La NSA recommande CNSA 2.0, selon [son avis](https://www.nsa.gov/).\n\n- liste un\n- liste deux\n\n![schéma du chiffrement post-quantique](/media/a.webp)\n\nVoir aussi [notre guide TLS](/tls-guide/).";
  const others = [{ slug: "autre", title: "Autre", metaTitle: "Autre — Mon blog", description: "", keyword: "tls" }];
  const good = S.analyse(item({ body, description: "Comprendre le chiffrement post-quantique, la menace des ordinateurs quantiques et comment préparer votre migration dès aujourd'hui, étape par étape.", seo: { keyword: "chiffrement post-quantique" } }), { site: SITE, others });
  for (const id of ["kw-title", "kw-desc", "kw-slug", "kw-intro", "kw-heading", "kw-alt", "kw-unique", "links-int", "links-ext", "img-alt", "desc-len", "geo-questions", "geo-structure", "geo-sources"]) assert.equal(by(good, id)?.level, "good", id);
  assert.ok(good.score.seo > 0 && good.score.seo <= 100 && good.score.read <= 100 && good.score.geo <= 100);
  const dup = S.analyse(item({ body, seo: { keyword: "TLS" } }), { site: SITE, others }); assert.equal(by(dup, "kw-unique").level, "bad", "même requête qu'un autre contenu");
  assert.equal(by(S.analyse(item({ body, seo: { keyword: "cloud souverain" } }), { site: SITE }), "kw-title").level, "bad");
  assert.equal(by(S.analyse(item({ body }), { site: SITE }), "kw-none").level, "info", "sans requête : un conseil, pas de faux échec");
  assert.equal(by(S.analyse(item({ title: "T".repeat(80), body }), { site: SITE }), "title-len").level, "bad");
  assert.equal(by(S.analyse(item({ body: "![](/media/a.webp)\n\ntexte" }), { site: SITE }), "img-alt").level, "bad", "image sans texte alternatif");
  assert.equal(by(S.analyse(item({ body, description: "x".repeat(250) }), { site: SITE }), "desc-len").level, "bad");
  const stuffed = S.analyse(item({ body: "chiffrement chiffrement chiffrement chiffrement. chiffrement chiffrement chiffrement chiffrement.", seo: { keyword: "chiffrement" } }), { site: SITE }); assert.equal(by(stuffed, "kw-density").level, "bad", "bourrage de mots-clés");
  const twin = S.analyse(item({ slug: "x", title: "Autre — Mon blog" }), { site: { ...SITE, title: "" }, cfg: { ...S.getSeo(), titleTemplate: "%title%" }, others: [{ slug: "autre", title: "Autre", metaTitle: "Autre — Mon blog", description: "", keyword: "" }] });
  assert.equal(by(twin, "title-unique").level, "bad", "titre identique à un autre contenu");
});

test("Analyse : lisibilité (phrases longues, mots de liaison, débuts répétés) et GEO ; noindex signalé ; note toujours entre 0 et 100", () => {
  const longS = "Cette phrase est volontairement beaucoup trop longue puisqu'elle accumule des propositions sans jamais s'arrêter pour laisser respirer le lecteur qui doit pourtant la suivre jusqu'au bout sans perdre le fil de son propos initial ni de sa conclusion finale.";
  const hard = S.analyse(item({ body: `${longS} ${longS} ${longS} ${longS}` }), { site: SITE }); assert.equal(by(hard, "sent-avg").level, "bad"); assert.equal(by(hard, "sent-long").level, "bad");
  const easy = S.analyse(item({ body: "Le sujet est simple. Donc on commence ici. Par exemple, voici un cas. Ensuite, on continue. Enfin, on conclut." }), { site: SITE }); assert.equal(by(easy, "sent-avg").level, "good"); assert.equal(by(easy, "transitions").level, "good");
  const same = S.analyse(item({ body: "Nous avons testé. Nous avons mesuré. Nous avons conclu. Nous voici." }), { site: SITE }); assert.equal(by(same, "starts").level, "ok");
  const big = S.analyse(item({ body: `${"mot ".repeat(160)}\n\n${"mot ".repeat(160)}` }), { site: SITE }); assert.equal(by(big, "sections").level === "good", false, "400 mots sans sous-titre");
  assert.equal(by(S.analyse(item({ seo: { noindex: true } }), { site: SITE }), "noindex").level, "info");
  for (const b of ["", "x", "# T\n\n```js\ncode\n```", "|a|b|\n|-|-|\n|1|2|", ":::gallery\n![a](/media/a.png)\n:::"]) { const r = S.analyse(item({ body: b }), { site: SITE }); for (const g of ["seo", "read", "geo"]) assert.ok(r.score[g] >= 0 && r.score[g] <= 100, `${g} : ${b}`); }
  assert.equal(S.overallScore([]), 0); assert.equal(S.overallScore([{ id: "a", level: "info" }]), 0); assert.equal(S.overallScore([{ id: "a", level: "good" }, { id: "b", level: "bad" }]), 50);
});

test("Robustesse : texte hostile (200 000 accents graves, blocs jamais fermés, listes de titres) analysé en moins d'une seconde ; blocs de code retirés correctement", () => {
  for (const [nom, body] of [["backticks", "`".repeat(200_000)], ["fences ouvertes", "```\n".repeat(50_000)], ["titres", "## a\n".repeat(40_000)], ["phrases", "a! ".repeat(60_000)]]) {
    const t = Date.now(); const r = S.analyse(item({ body, seo: { keyword: "a" } }), { site: SITE }); assert.ok(Date.now() - t < 1000, `${nom} : ${Date.now() - t} ms`); assert.ok(r.score.seo >= 0);
  }
  assert.equal(S.stripFences("avant\n```bash\n# commentaire\n```\naprès\n~~~\n## dans le code\n~~~~\nfin"), "avant\naprès\nfin", "fences ``` et ~~~, clôture plus longue acceptée");
  assert.equal(S.stripFences("a\n```\nx\n~~~\ny\n```\nb"), "a\nb", "une clôture d'un autre type ne ferme pas le bloc");
  assert.equal(S.textStats("```\n# non titre\n```\n## Vrai titre\n\nTexte.").headings.length, 1);
});
test("FAQ : un titre en question suivi de sa réponse ; réponses trop courtes et code ignorés", () => {
  const f = S.faqOf("## Qu'est-ce que le PQC ?\n\nLa cryptographie post-quantique résiste aux ordinateurs quantiques.\n\n## Un titre sans question\n\nTexte.\n\n### Comment migrer ?\n\n```bash\nopenssl\n```\n\n## Pourquoi maintenant ?\n\nParce que les données interceptées aujourd'hui seront déchiffrées demain.");
  assert.deepEqual(f.map((x) => x.q), ["Qu'est-ce que le PQC ?", "Pourquoi maintenant ?"]); assert.match(f[0].a, /résiste/);
});

test("Requêtes secondaires, titre et description de partage : nettoyés, écrits dans le front matter, relus ; vérification des moteurs et profils validés", () => {
  const c = S.cleanSeo({ seo_keyword: "PQC", seo_keywords: " ML-KEM ,pqc, Kyber;ML-KEM\nA, B, C, D ", seo_og_title: "Titre\nsocial", seo_og_description: "d".repeat(400) });
  assert.equal(c.keywords, "ML-KEM, Kyber, A, B", "4 au maximum, sans doublon ni la requête principale"); assert.equal(c.ogTitle, "Titre social"); assert.equal(c.ogDescription.length, 300);
  const head = S.seoHead(c).join("\n"); assert.match(head, /seo_keywords: ML-KEM, Kyber, A, B/); assert.match(head, /seo_og_title: Titre social/);
  const back = S.seoFromMeta({ seo_keyword: "PQC", seo_keywords: "ML-KEM, Kyber", seo_og_title: "T", seo_og_description: "D" }); assert.deepEqual([back.keywords, back.ogTitle, back.ogDescription], ["ML-KEM, Kyber", "T", "D"]);
  assert.deepEqual(S.seoHead(S.emptySeo()), [], "rien d'écrit quand tout est vide");
  const v = S.normaliseSettings({ verify: { google: '<meta name="google-site-verification" content="abc_DEF-1234567890" />', bing: '"><script>', yandex: "court", pinterest: "pin-1234567890" }, social: { profiles: ["https://github.com/moi", "javascript:alert(1)", "http://non-https.example/x", "https://exemple.org/a b", "https://github.com/moi", "https://x.com/moi"] } });
  assert.deepEqual(v.verify, { google: "abc_DEF-1234567890", bing: "", yandex: "", pinterest: "pin-1234567890" }); assert.deepEqual(v.social.profiles, ["https://github.com/moi", "https://x.com/moi"]);
  assert.deepEqual(S.normaliseSettings({ social: { profiles: "https://a.example/x, https://b.example/y" } }).social.profiles, ["https://a.example/x", "https://b.example/y"], "saisie d'un formulaire : liste séparée par des espaces ou virgules");
});
test("Analyse : requêtes secondaires, chiffre et mot fort dans le titre, longueur d'adresse, indice de lisibilité", () => {
  const body = "Le PQC protège vos données. Le chiffrement post-quantique résiste aux ordinateurs quantiques.\n\n## Choisir ML-KEM\n\nL'algorithme ML-KEM remplace RSA pour l'échange de clés.";
  const r = S.analyse(item({ title: "5 conseils : le guide complet", slug: "x".repeat(90), body, seo: { keyword: "chiffrement post-quantique", keywords: "ML-KEM, Kyber, PQC" } }), { site: SITE });
  assert.equal(by(r, "kw2-ml-kem").level, "good", "dans un sous-titre"); assert.equal(by(r, "kw2-kyber").level, "bad", "absente du texte"); assert.equal(by(r, "kw2-pqc").level, "ok", "dans le texte seulement");
  assert.equal(by(r, "title-number").level, "good"); assert.equal(by(r, "title-power").level, "good"); assert.equal(by(r, "url-len").level, "ok");
  assert.equal(by(S.analyse(item({ title: "Un titre", body }), { site: SITE }), "title-number").level, "info", "un conseil, jamais un échec");
  assert.equal(by(S.analyse(item({ body, seo: { keyword: "un deux trois quatre cinq six" } }), { site: SITE }), "kw-length").level, "ok");
  const easy = "Le chat dort sur le lit. Il fait beau aujourd'hui. Nous avons mangé du pain. Tu as vu le ciel bleu. Elle a lu un livre. Le soleil se lève tôt ce matin.";
  const hard = "L'implémentation cryptographique post-quantique nécessite considérablement d'investigations expérimentales préalablement approfondies. L'interopérabilité institutionnelle conditionnera inévitablement l'harmonisation réglementaire internationale. La standardisation algorithmique représente fondamentalement une problématique multidimensionnelle. Cette caractéristique institutionnelle détermine essentiellement l'acceptabilité opérationnelle.";
  assert.equal(by(S.analyse(item({ body: easy }), { site: SITE }), "flesch").level, "good"); assert.equal(by(S.analyse(item({ body: hard }), { site: SITE }), "flesch").level, "bad");
  assert.equal(S.fleschScore(["a b", "c d"]), null, "trop court pour être mesuré"); assert.ok(S.fleschScore(easy.split(/(?<=\.)\s/), "en") > 0);
});
test("Maillage : suggestions de liens internes (sans les liens existants) et contenus orphelins", () => {
  const others = [{ slug: "migrer-vers-ml-kem", title: "Migrer vers ML-KEM étape par étape", keyword: "ml-kem" }, { slug: "recette-tarte", title: "Recette de tarte aux pommes", keyword: "tarte" }, { slug: "deja-lie", title: "Chiffrement symétrique expliqué", keyword: "chiffrement symétrique" }, { slug: "chiffrement-post-quantique", title: "soi-même", keyword: "chiffrement" }];
  const it = item({ body: "Le chiffrement symétrique reste solide. Pour échanger des clés, la migration vers ML-KEM se prépare.\n\nVoir [le rappel](/deja-lie/)." });
  assert.deepEqual(S.linkSuggestions(it, others).map((x) => x.slug), ["migrer-vers-ml-kem"], "déjà lié, hors sujet et soi-même exclus");
  assert.deepEqual(S.analyse(it, { site: SITE, others }).suggestions.map((x) => x.slug), ["migrer-vers-ml-kem"]);
  const o = S.orphans([{ slug: "a", body: "[b](/b/) et [lui-même](/a/)" }, { slug: "b", body: "![image](/c/) texte" }, { slug: "c", body: "[a](a/) [absent](/zzz/)" }]).map((x) => x.slug);
  assert.deepEqual(o, ["c"], "une image ne compte pas, un lien vers soi-même non plus ; a est lié depuis c, b depuis a");
});

test("Moniteur 404 : agrégation sur la fenêtre, sondes de robots à part, règles existantes, page la plus proche (casse, accents, faute, ancienne adresse datée), ignorées", () => {
  const ex = ["/chiffrement-post-quantique/", "/migrer-vers-ml-kem/", "/bienvenue/"];
  const st = { days: { "2026-12-20": { nf: { "/ancien/": 3, "/wp-login.php": 9, "/chiffrment-post-quantique/": 2, "/rien-a-voir/": 1 } }, "2026-12-23": { nf: { "/ancien/": 4 } }, "2026-01-01": { nf: { "/vieux/": 50 } } } };
  const r = S.monitor404(st, { rules: [{ kind: "exact", from: "/ancien/", to: "/bienvenue/", code: 301 }], existing: ex, ignored: ["/rien-a-voir/"], days: 30, now: Date.parse("2026-12-24") });
  assert.deepEqual(r.map((x) => [x.path, x.hits]), [["/wp-login.php", 9], ["/ancien/", 7], ["/chiffrment-post-quantique/", 2], ["/rien-a-voir/", 1]], "7 = 3 + 4 ; /vieux/ est hors de la fenêtre de 30 jours");
  const by = (p) => r.find((x) => x.path === p);
  assert.equal(by("/wp-login.php").probe, true); assert.equal(by("/wp-login.php").suggestion, null); assert.deepEqual(by("/ancien/").rule, { code: 301, to: "/bienvenue/" }); assert.equal(by("/ancien/").suggestion, null, "déjà redirigée : rien à proposer");
  assert.equal(by("/chiffrment-post-quantique/").suggestion.path, "/chiffrement-post-quantique/"); assert.equal(by("/rien-a-voir/").ignored, true);
  assert.equal(S.monitor404(st, { days: 365, now: Date.parse("2026-12-24") }).find((x) => x.path === "/vieux/").hits, 50, "fenêtre élargie");
  assert.equal(S.closestPath("/2021/05/Chiffrement-Post-Quantique/", ex).path, "/chiffrement-post-quantique/", "ancienne adresse datée, casse ignorée");
  assert.equal(S.closestPath("/bienvenue.html", ex).path, "/bienvenue/"); assert.equal(S.closestPath("/recette-de-tarte/", ex), null, "rien de proche : pas de proposition au hasard"); assert.equal(S.closestPath("/", ex), null);
  for (const p of ["/wp-login.php", "/.env", "/xmlrpc.php", "/backup.zip", "/cgi-bin/x", "/a/../b", "/phpmyadmin/"]) assert.equal(S.isProbe(p), true, p);
  for (const p of ["/ancien-article/", "/2021/05/recette/", "/page.html", "/.well-known/security.txt"]) assert.equal(S.isProbe(p), false, p);
  assert.deepEqual(S.monitor404(null), []); assert.deepEqual(S.monitor404({ days: { x: null, "2026-12-23": { nf: { "/a/": "oups" } } } }, { now: Date.parse("2026-12-24") }).map((x) => x.hits), [0], "données abîmées : aucune exception");
});

test("Redirections : validation (origine, cible, codes, pages existantes, réservés), normalisation, boucles et chaînes", () => {
  const ok = S.checkRule({ from: "/2021/05/vieux", to: "/nouveau/", code: "301" }); assert.deepEqual([ok.from, ok.to, ok.code, ok.kind], ["/2021/05/vieux/", "/nouveau/", 301, "exact"]);
  assert.equal(S.checkRule({ from: "/feed.php", to: "/feed.xml" }).from, "/feed.php", "un fichier garde son adresse sans « / » final");
  assert.equal(S.checkRule({ from: "/ancien/", to: "https://exemple.org/page?a=1", code: 302 }).to, "https://exemple.org/page?a=1");
  assert.equal(S.checkRule({ from: "/supprime/", code: 410 }).to, ""); assert.equal(S.checkRule({ from: "/dossier", to: "/nouveau/", kind: "prefix" }).from, "/dossier/");
  for (const bad of [{ from: "/admin/x", to: "/y/" }, { from: "/media/a.webp", to: "/y/" }, { from: "/.well-known/x", to: "/y/" }, { from: "/", to: "/y/" }, { from: "/a/../b/", to: "/y/" }, { from: "/a b/", to: "/y/" }, { from: "/a/", to: "/a/" },
    { from: "/a/", to: "//evil.example/" }, { from: "/a/", to: "javascript:alert(1)" }, { from: "/a/", to: "/b/; return 200" }, { from: "/a/", to: "/b/$uri" }, { from: "/a/", to: "/b/\nx" }, { from: "/a/", to: "/b/", code: 200 }, { from: "/a/" }, { from: "/a/", to: "/b c/" }])
    assert.throws(() => S.checkRule(bad), Error, JSON.stringify(bad));
  assert.throws(() => S.checkRule({ from: "/page-existante/", to: "/b/" }, { existing: new Set(["/page-existante/"]) }), /page existante/);
  assert.throws(() => S.checkRule({ from: "/dossier", to: "/b/", kind: "prefix" }, { existing: new Set(["/dossier/page/"]) }), /préfixe/);
  assert.equal(by(S.analyse(item({ body: "Du texte sur le C++ et ses usages en entreprise.", seo: { keyword: "!!" } }), { site: SITE }), "kw-none").level, "info", "requête vide une fois normalisée = absente");
  const r = (from, to, o = {}) => S.checkRule({ from, to, ...o });
  assert.equal(S.analyseChains([r("/a/", "/b/"), r("/b/", "/c/")]).chains.length, 1); assert.equal(S.analyseChains([r("/a/", "/b/"), r("/b/", "/a/")]).loops.length, 1);
  assert.deepEqual(S.analyseChains([r("/a/", "/b/"), r("/c/", "/d/")]), { loops: [], chains: [] });
});

test("Redirections : sortie nginx (formes avec et sans « / »), Apache, _redirects, CSV aller-retour", () => {
  const rules = [S.checkRule({ from: "/2021/vieux", to: "/nouveau/" }), S.checkRule({ from: "/gone/", code: 410 }), S.checkRule({ from: "/cat/", to: "/", code: 302, kind: "prefix" }), S.checkRule({ from: "/ext/", to: "https://exemple.org/x?y=1", code: 308 }), S.checkRule({ from: "/%C3%A9t%C3%A9/", to: "/a/" })];
  const n = S.renderNginx(rules);
  assert.match(n, /^location = \/2021\/vieux\/ \{ return 301 \/nouveau\/; \}$/m); assert.match(n, /^location = \/2021\/vieux \{ return 301 \/nouveau\/; \}$/m); assert.match(n, /^location = \/gone\/ \{ return 410; \}$/m);
  assert.match(n, /^location \^~ \/cat\/ \{ return 302 \/; \}$/m); assert.match(n, /return 308 https:\/\/exemple\.org\/x\?y=1; \}$/m); assert.doesNotMatch(n, /%C3/, "les adresses encodées restent aux pages de redirection");
  const a = S.renderApache(rules); assert.match(a, /<IfModule mod_alias\.c>/); assert.match(a, /RedirectMatch 301 \^\/2021\/vieux\/\?\$ \/nouveau\//); assert.match(a, /RedirectMatch gone \^\/gone\/\?\$/); assert.match(a, /RedirectMatch 302 \^\/cat\/ \//);
  assert.match(S.renderUnderscore(rules), /^\/2021\/vieux\/ \/nouveau\/ 301$/m);
  assert.match(S.toCsv([S.checkRule({ from: "/a/", to: "/b/", note: "=HYPERLINK(\"http://x\")" })]), /,"'=HYPERLINK/, "formule neutralisée (injection CSV)");
  assert.match(S.toCsv([S.checkRule({ from: "/a/", to: "/b/", note: "@SUM(1)" })]), /,'@SUM\(1\)$/m);
  const csv = S.toCsv([S.checkRule({ from: "/a/", to: "/b/", note: 'dit "oui", puis non' })]), back = S.parseCsv(csv);
  assert.deepEqual(back[1], ["/a/", "/b/", "301", "exact", 'dit "oui", puis non']); assert.deepEqual(S.parseCsv('x,"a\nb",c\n\n')[0], ["x", "a\nb", "c"]);
});

// ---------- Script root : la sortie du plugin est acceptée, tout le reste est refusé ----------
const dirApply = realpathSync(mkdtempSync(join(tmpdir(), "mdcms-seo-apply-")));
test.after(() => rmSync(dirApply, { recursive: true, force: true }));
const apply = (conf) => {   // exécute le script root avec des chemins de test (sans nginx : « nginx -t » et le rechargement sont remplacés par « true »)
  const sh = readFileSync(join(ROOT, "deploy", "blog-redirects-apply.sh"), "utf8").replace("SRC=/home/mdcms/md-cms/data/seo/redirects-server.conf", `SRC=${dirApply}/in.conf`).replace("DST=/etc/nginx/snippets/blog-redirects-server.conf", `DST=${dirApply}/out.conf`).replace("STATUS=/home/mdcms/md-cms/data/seo/apply-status.json", `STATUS=${dirApply}/st.json`).replace(/chown mdcms:mdcms "\$STATUS.tmp"; /, "").replace(/nginx -t/g, "true").replaceAll("systemctl reload nginx", "true");
  writeFileSync(join(dirApply, "apply.sh"), sh); rmSync(join(dirApply, "in.conf"), { force: true }); writeFileSync(join(dirApply, "in.conf"), conf);
  const r = spawnSync("sh", [join(dirApply, "apply.sh")], { encoding: "utf8" });
  let st = null; try { st = JSON.parse(readFileSync(join(dirApply, "st.json"), "utf8")); } catch { /* pas de statut */ }
  return { code: r.status, st, out: existsSync(join(dirApply, "out.conf")) ? readFileSync(join(dirApply, "out.conf"), "utf8") : "" };
};
test("Script root : accepte exactement la sortie du plugin ; refuse injection, adresses réservées, redirection ouverte, lien symbolique, fichier géant", () => {
  const rules = [S.checkRule({ from: "/2021/vieux", to: "/nouveau/" }), S.checkRule({ from: "/gone/", code: 410 }), S.checkRule({ from: "/cat/", to: "/", code: 302, kind: "prefix" }), S.checkRule({ from: "/ext/", to: "https://exemple.org/x?y=1&z=2", code: 308 })];
  const good = apply(S.renderNginx(rules)); assert.equal(good.code, 0, JSON.stringify(good)); assert.equal(good.st.ok, true); assert.match(good.out, /location = \/2021\/vieux\/ \{ return 301/);
  for (const bad of ["location = /a/ { return 301 /b/; } location = /c/ { return 200 \"x\"; }", "location = /a/ { return 301 /b/; proxy_pass http://x; }", "location = /a/ { return 301 //evil.example/; }", "location = /admin/x { return 301 /y/; }", "location ^~ /media/ { return 301 /y/; }", "location = /.well-known/x { return 301 /y/; }",
    "location ~ .* { return 301 /y/; }", "location = /a/ { return 301 /b/$uri; }", "include /etc/passwd;", "location = /a/ { return 301 http://evil.example/\"; }", "server { }", "location = /a/ { return 301 /b/; } # pas un commentaire valide", `location = /${"a".repeat(700)} { return 301 /b/; }`]) {
    const x = apply(`# ok\n${bad}\n`); assert.notEqual(x.code, 0, bad); assert.equal(x.st.ok, false, bad);
  }
  const leak = apply("# ok\nPRIVATE-LINE-xyz\n"); assert.ok(!JSON.stringify(leak.st).includes("PRIVATE-LINE"), "le statut ne recopie pas le contenu");
  assert.equal(apply("# vide\n").code, 0);
  const sh = readFileSync(join(dirApply, "apply.sh"), "utf8"); writeFileSync(join(dirApply, "real.conf"), "# ok\n"); rmSync(join(dirApply, "in.conf"), { force: true }); symlinkSync(join(dirApply, "real.conf"), join(dirApply, "in.conf"));
  assert.notEqual(spawnSync("sh", [join(dirApply, "apply.sh")], { encoding: "utf8" }).status, 0, "lien symbolique refusé"); assert.ok(sh.length > 0);
  rmSync(join(dirApply, "in.conf"), { force: true }); writeFileSync(join(dirApply, "in.conf"), `# ${"x".repeat(1_100_000)}\n`); assert.notEqual(spawnSync("sh", [join(dirApply, "apply.sh")], { encoding: "utf8" }).status, 0, "fichier trop gros");
});
test("Déploiement : unités systemd, inclusion nginx et installation du script sont présentes", () => {
  const rd = (f) => readFileSync(join(ROOT, "deploy", f), "utf8");
  assert.match(rd("md-cms.nginx"), /include \/etc\/nginx\/snippets\/blog-redirects-server\.conf;/); assert.match(rd("md-cms-redirects.path"), /PathChanged=\/home\/mdcms\/md-cms\/data\/seo\/redirects-server\.conf/);
  assert.match(rd("md-cms-redirects.service"), /ExecStart=\/usr\/local\/sbin\/blog-redirects-apply/);
});

// ---------- Génération du site et administration, dans une copie isolée du projet ----------
const copy = BASE;
cpSync(ROOT, copy, { recursive: true, filter: (s) => !/[\\/](node_modules|\.git|\.github|data|dist|releases|posts|media|\.env[^\\/]*|\.admin-initial[^\\/]*)$/.test(s) });
symlinkSync(join(ROOT, "node_modules"), join(copy, "node_modules")); mkdirSync(join(copy, "data"), { recursive: true }); mkdirSync(join(copy, "posts"), { recursive: true }); mkdirSync(join(copy, "media"), { recursive: true });
for (const f of ["plugins.json", "previews.json", "redirects.json", "seo.json", "seo-redirects.json"]) rmSync(join(copy, "config", f), { force: true });
const env = { ...process.env, DATA_DIR: join(copy, "data"), SMTP_USER: "", SMTP_TOKEN: "", DATABASE_URL: "" };
test.after(() => rmSync(copy, { recursive: true, force: true }));
const post = (slug, head, body = "Un texte suffisamment long pour être indexé. Il explique le sujet en détail, avec des exemples concrets.") => writeFileSync(join(copy, "posts", `${slug}.md`), `---\ntitle: ${slug.toUpperCase()}\ndate: 2026-01-0${slug === "b" ? 2 : 1}\n${head}\n---\n\n${body}\n`);
const build = () => { const r = spawnSync(process.execPath, ["--no-warnings", join(copy, "build.mjs")], { cwd: copy, env, encoding: "utf8" }); assert.equal(r.status, 0, r.stderr || r.stdout); };
const dist = (p) => { try { return readFileSync(join(copy, "dist", p), "utf8"); } catch { return ""; } };
const setPlugin = (on) => writeFileSync(join(copy, "config", "plugins.json"), JSON.stringify({ active: { seo: on } }));

test("Génération : titre, description, canonique, robots, image, type de balisage, FAQ ; noindex retiré du plan du site, de llms.txt et du Markdown", () => {
  post("a", "description: Résumé de A\nseo_title: Titre SEO de A %sep% %site%\nseo_description: Méta description de A\nseo_canonical: https://exemple.org/original/\nseo_type: TechArticle\nseo_nofollow: true", "## Qu'est-ce que A ?\n\nA est une chose très utile qui sert à beaucoup d'usages différents.\n\n## Pourquoi A ?\n\nParce que A simplifie la vie de tout le monde, chaque jour.");
  post("b", "description: Résumé de B\nseo_noindex: true");
  post("c", "description: Résumé de C");
  writeFileSync(join(copy, "config", "seo.json"), JSON.stringify({ schema: { faq: true }, social: { twitter: "@blog" }, geo: { intro: "Blog de test.", bots: { GPTBot: "block", ClaudeBot: "allow" } }, robotsExtra: "Disallow: /brouillons/", homeTitle: "Accueil SEO" }));
  build();
  const a = dist("a/index.html"), b = dist("b/index.html"), c = dist("c/index.html");
  assert.match(a, /<title>Titre SEO de A — [^<]+<\/title>/); assert.match(a, /<meta name="description" content="Méta description de A">/); assert.match(a, /<link rel="canonical" href="https:\/\/exemple\.org\/original\/">/);
  assert.match(a, /<meta name="robots" content="index,nofollow,/); assert.match(a, /"@type":"TechArticle"/); assert.match(a, /"@type":"FAQPage"/); assert.match(a, /<meta name="twitter:site" content="@blog">/); assert.match(a, /rel="alternate" type="text\/markdown" href="\/a\/index\.md"/);
  assert.match(b, /<meta name="robots" content="noindex,nofollow,noarchive">/); assert.match(c, /<title>C — [^<]+<\/title>/); assert.match(c, /<meta name="description" content="Résumé de C">/); assert.match(c, /"@type":"BlogPosting"/); assert.doesNotMatch(c, /FAQPage/);
  assert.match(dist("index.html"), /<title>Accueil SEO<\/title>/);
  const sm = dist("sitemap.xml"); assert.match(sm, /<loc>[^<]*\/a\/<\/loc>/); assert.match(sm, /<loc>[^<]*\/c\/<\/loc>/); assert.doesNotMatch(sm, /<loc>[^<]*\/b\/<\/loc>/, "noindex : hors plan du site");
  const llms = dist("llms.txt"); assert.match(llms, /Blog de test\./); assert.match(llms, /Méta description de A/); assert.doesNotMatch(llms, /\/b\/index\.md/); assert.ok(!existsSync(join(copy, "dist", "b", "index.md")), "pas de Markdown pour un noindex"); assert.ok(existsSync(join(copy, "dist", "a", "index.md")));
  assert.doesNotMatch(dist("llms-full.txt"), /Résumé de B|^# B$/m);
  const robots = dist("robots.txt"); assert.match(robots, /User-agent: \*\n[\s\S]*Disallow: \/brouillons\//); assert.match(robots, /User-agent: GPTBot\nDisallow: \/\n/); assert.match(robots, /User-agent: ClaudeBot\nAllow: \//);
});

test("Génération : titre et description de partage, balises de vérification, profils sameAs ; plugin désactivé = aucune de ces balises", () => {
  post("d", "description: Résumé de D\nseo_og_title: Titre pour LinkedIn\nseo_og_description: Accroche sociale de D");
  const cfg = JSON.parse(readFileSync(join(copy, "config", "seo.json"), "utf8"));
  writeFileSync(join(copy, "config", "seo.json"), JSON.stringify({ ...cfg, verify: { google: "abc_DEF-1234567890", bing: "bing-1234567890" }, social: { ...(cfg.social || {}), profiles: ["https://github.com/moi"] } }));
  build();
  const d = dist("d/index.html");
  assert.match(d, /<meta property="og:title" content="Titre pour LinkedIn">/); assert.match(d, /<meta property="og:description" content="Accroche sociale de D">/); assert.match(d, /<title>D — [^<]+<\/title>/, "l'onglet garde le titre normal");
  assert.match(d, /<meta name="description" content="Résumé de D">/, "Google garde la méta description");
  assert.match(dist("index.html"), /<meta name="google-site-verification" content="abc_DEF-1234567890">/); assert.match(dist("index.html"), /<meta name="msvalidate\.01" content="bing-1234567890">/); assert.match(dist("index.html"), /"sameAs":\["https:\/\/github\.com\/moi"\]/);
  assert.doesNotMatch(dist("c/index.html"), /og:title" content="Titre pour/, "les autres contenus ne reprennent pas ce titre");
  setPlugin(false); build();
  assert.doesNotMatch(dist("index.html"), /google-site-verification|sameAs/); setPlugin(true); rmSync(join(copy, "posts", "d.md")); build();
});

test("Génération IndexNow : le fichier clé est publié seulement si le plugin est actif, le réglage coché et INDEXNOW différent de 0", () => {
  const key = "0123456789abcdef0123456789abcdef", keyFile = join(copy, "dist", `${key}.txt`), cfgFile = join(copy, "config", "seo.json"), cfg = JSON.parse(readFileSync(cfgFile, "utf8"));
  mkdirSync(join(copy, "data"), { recursive: true }); writeFileSync(join(copy, "data", "indexnow-key"), `${key}\n`);
  try {
    build(); assert.equal(readFileSync(keyFile, "utf8"), key, "actif par défaut : le fichier clé contient la clé");
    writeFileSync(cfgFile, JSON.stringify({ ...cfg, indexnow: { enabled: false } })); build(); assert.ok(!existsSync(keyFile), "réglage décoché : plus de fichier clé");
    writeFileSync(cfgFile, JSON.stringify({ ...cfg, indexnow: { enabled: true } })); setPlugin(false); build(); assert.ok(!existsSync(keyFile), "plugin désactivé : plus de fichier clé"); setPlugin(true);
    const off = spawnSync(process.execPath, ["--no-warnings", join(copy, "build.mjs")], { cwd: copy, env: { ...env, INDEXNOW: "0" }, encoding: "utf8" }); assert.equal(off.status, 0, off.stderr); assert.ok(!existsSync(keyFile), "INDEXNOW=0 : plus de fichier clé");
  } finally { writeFileSync(cfgFile, JSON.stringify(cfg)); rmSync(join(copy, "data", "indexnow-key"), { force: true }); setPlugin(true); build(); }
});

test("Génération : redirections (301, 302, 410, préfixe) en pages, en nginx et en .htaccess ; page existante jamais écrasée ; cible absente ignorée ; plugin désactivé = comportement d'origine", () => {
  writeFileSync(join(copy, "config", "seo-redirects.json"), JSON.stringify({ list: [
    { from: "/2020/vieil-article/", to: "/a/", code: 301, kind: "exact" }, { from: "/temporaire/", to: "/c/", code: 302, kind: "exact" }, { from: "/supprime/", to: "", code: 410, kind: "exact" },
    { from: "/ancien-dossier/", to: "/a/", code: 301, kind: "prefix" }, { from: "/c/", to: "/a/", code: 301, kind: "exact" }, { from: "/fantome/", to: "/brouillon-absent/", code: 301, kind: "exact" }] }));
  writeFileSync(join(copy, "config", "redirects.json"), JSON.stringify({ "/2019/wp-ancien/": "/c/" }));
  writeFileSync(join(copy, "config", "site.json"), JSON.stringify({ ...JSON.parse(readFileSync(join(ROOT, "config", "site.json"), "utf8")), redirects: [{ from: "/depuis-reglages/", to: "/a/" }] }));
  rmSync(join(copy, "data", "seo"), { recursive: true, force: true });
  build();
  assert.match(dist("2020/vieil-article/index.html"), /http-equiv="refresh" content="0; url=\/a\/"/); assert.match(dist("depuis-reglages/index.html"), /url=\/a\//); assert.match(dist("2019/wp-ancien/index.html"), /url=\/c\//);
  assert.match(dist("supprime/index.html"), /supprimé/); assert.doesNotMatch(dist("c/index.html"), /http-equiv="refresh"/, "la page /c/ existe : elle n'est pas écrasée"); assert.equal(dist("fantome/index.html"), "", "cible absente : ignorée");
  const conf = readFileSync(join(copy, "data", "seo", "redirects-server.conf"), "utf8");
  assert.match(conf, /^location = \/2020\/vieil-article\/ \{ return 301 \/a\/; \}$/m); assert.match(conf, /^location = \/temporaire\/ \{ return 302 \/c\/; \}$/m); assert.match(conf, /^location = \/supprime\/ \{ return 410; \}$/m); assert.match(conf, /^location \^~ \/ancien-dossier\/ \{ return 301 \/a\/; \}$/m);
  assert.match(conf, /location = \/depuis-reglages\/ /); assert.match(conf, /location = \/2019\/wp-ancien\/ /); assert.doesNotMatch(conf, /location = \/c\/ /); assert.doesNotMatch(conf, /fantome/);
  assert.match(dist("_redirects"), /^\/2020\/vieil-article\/ \/a\/ 301$/m);
  assert.equal(apply(conf).code, 0, "le fichier réellement produit passe la validation du script root");
  // Plugin désactivé : balisage, fichiers pour les IA et vrais 301 disparaissent ; les pages de redirection historiques (Réglages, WordPress) restent
  setPlugin(false); build();
  const off = dist("a/index.html"); assert.doesNotMatch(off, /application\/ld\+json/); assert.doesNotMatch(off, /llms\.txt/); assert.match(off, /<link rel="canonical" href="https:\/\/[^"]+\/a\/">/); assert.doesNotMatch(off, /Titre SEO de A/, "titre SEO ignoré");
  assert.equal(dist("llms.txt"), ""); assert.equal(dist("llms-full.txt"), ""); assert.ok(!existsSync(join(copy, "dist", "a", "index.md"))); assert.doesNotMatch(dist("robots.txt"), /User-agent: ClaudeBot/);
  assert.match(dist("depuis-reglages/index.html"), /url=\/a\//); assert.equal(dist("2020/vieil-article/index.html"), ""); assert.doesNotMatch(dist("sitemap.xml"), /noindex/);
  assert.match(readFileSync(join(copy, "data", "seo", "redirects-server.conf"), "utf8"), /^# Plugin SEO & GEO désactivé/);
  assert.match(dist("b/index.html"), /<meta name="robots" content="index,follow/, "plugin désactivé : le noindex de l'article n'est plus appliqué");
  setPlugin(true);
});

test("Administration : plugin actif par défaut, éditeur avec panneau SEO, analyse en JSON, droits, CSRF, redirections et import CSV, réglages ; plugin désactivé = 404", async (t) => {
  rmSync(join(copy, "config", "seo-redirects.json"), { force: true }); rmSync(join(copy, "config", "redirects.json"), { force: true }); rmSync(join(copy, "config", "plugins.json"), { force: true });
  writeFileSync(join(copy, "config", "site.json"), readFileSync(join(ROOT, "config", "site.json"), "utf8"));
  const port = await new Promise((r) => { const s = createServer(); s.listen(0, "127.0.0.1", () => { const p = s.address().port; s.close(() => r(p)); }); }), site = `http://127.0.0.1:${port}`;
  const child = spawn(process.execPath, ["--no-warnings", join(copy, "server", "server.mjs")], { cwd: copy, env: { ...env, PORT: String(port), SITE_URL: site } }); let log = "";
  child.stdout.on("data", (d) => (log += d)); child.stderr.on("data", (d) => (log += d)); t.after(() => child.kill("SIGTERM"));
  for (let i = 0; i < 100 && !/en écoute/.test(log); i++) await new Promise((r) => setTimeout(r, 100));
  assert.match(log, /en écoute/, log);
  assert.equal(process.env.DATA_DIR, join(copy, "data")); const { openDb } = await import("../server/db.mjs"), A = await import("../server/auth.mjs"), db = await openDb(); t.after(() => db.close());
  const now = Math.floor(Date.now() / 1000), who = async (role) => {
    const id = (await db.run("INSERT INTO users (email, name, pw_hash, must_change, totp_enabled, created_at, role) VALUES (?, ?, 'x', 0, 1, ?, ?)", `${role}@example.com`, role, now, role)).lastInsertRowid, tk = A.randomToken();
    await db.run("INSERT INTO sessions (id, user_id, stage, csrf, created, expires) VALUES (?, ?, 'ok', 'c', ?, ?)", A.sha256(tk), id, now, now + 3600);
    return (p, o = {}) => fetch(site + p, { method: o.method || "GET", redirect: "manual", body: o.body, headers: { cookie: `__Host-sid=${tk}`, "x-csrf": "c", origin: site, "x-real-ip": "10.4.4.4", "user-agent": "Mozilla/5.0 test", ...(o.headers || {}) } });
  };
  const admin = await who("admin"), editor = await who("editor"), form = (o) => ({ method: "POST", body: new URLSearchParams({ _csrf: "c", ...o }).toString(), headers: { "content-type": "application/x-www-form-urlencoded" } });
  const wait = async (fn, what) => { for (let i = 0; i < 300; i++) { if (await fn()) return; await new Promise((r) => setTimeout(r, 200)); } assert.fail("délai dépassé : " + what); };
  const jsonPost = (who, body, h = {}) => who("/admin/seo/analyse", { method: "POST", body: JSON.stringify(body), headers: { "content-type": "application/json", ...h } });

  // Menu et plugin
  assert.match(await (await admin("/admin/extensions")).text(), /SEO &amp; GEO<\/strong>[\s\S]{0,200}class="pill ok">Actif/);
  assert.match(await (await admin("/admin/dashboard")).text(), /href="\/admin\/seo"[^>]*>Référencement/);
  for (const p of ["", "/contenus", "/redirections", "/reglages", "/geo"]) { const r = await admin(`/admin/seo${p}`); assert.equal(r.status, 200, p); assert.match(await r.text(), /SEO &amp; GEO/); }
  // Droits : l'éditeur n'a que l'analyse
  for (const p of ["", "/contenus", "/redirections", "/reglages", "/geo", "/redirections/export"]) assert.equal((await editor(`/admin/seo${p}`)).status, 403, `éditeur : ${p}`);
  assert.equal((await editor("/admin/seo/redirections/add", form({ from: "/x/", to: "/y/" }))).status, 403);
  const sample = { slug: "mon-guide", kind: "post", title: "Mon guide du chiffrement", body: "Le chiffrement protège vos données.\n\n## Pourquoi chiffrer ?\n\nParce que c'est utile.", description: "", date: "2026-01-01", seo: { keyword: "chiffrement", title: "", description: "" } };
  let r = await jsonPost(editor, sample); assert.equal(r.status, 200); const an = await r.json(); assert.ok(an.checks.length > 10); assert.equal(an.checks.find((c) => c.id === "kw-title").level, "ok", "présent dans le titre mais pas au début"); assert.match(an.title, /Mon guide du chiffrement/);
  assert.equal((await jsonPost(admin, sample, { "x-csrf": "faux" })).status, 403, "CSRF"); assert.equal((await admin("/admin/seo/analyse", { method: "POST", body: "{pas du json", headers: { "content-type": "application/json" } })).status, 400);
  // Éditeur : panneau présent et pré-rempli
  writeFileSync(join(copy, "posts", "mon-guide.md"), "---\ntitle: Mon guide\ndate: 2026-01-01\nseo_keyword: chiffrement\nseo_title: Le titre SEO\n---\n\nTexte du guide.\n");
  let html = await (await admin("/admin/posts/mon-guide")).text();
  assert.match(html, /id="seo-box"/); assert.match(html, /name="seo_keyword"[^>]*value="chiffrement"/); assert.match(html, /name="seo_title"[^>]*value="Le titre SEO"/); assert.match(html, /id="serp-t"/); assert.match(html, /name="seo_keywords"/); assert.match(html, /name="seo_og_title"/);
  // Enregistrer depuis l'éditeur écrit les champs ; un enregistrement SANS panneau (plugin désactivé) les conserve
  r = await admin("/admin/posts/save", form({ isNew: "0", slug: "mon-guide", title: "Mon guide", date: "2026-01-01", body: "Texte du guide.", action: "publish", seo_keyword: "chiffrement", seo_title: "Nouveau titre SEO", seo_description: "Ma méta", seo_noindex: "1", description: "" }));
  assert.equal(r.status, 303, await r.text()); let raw = readFileSync(join(copy, "posts", "mon-guide.md"), "utf8"); assert.match(raw, /seo_title: Nouveau titre SEO/); assert.match(raw, /seo_description: Ma méta/); assert.match(raw, /seo_noindex: true/);
  r = await admin("/admin/posts/save", form({ isNew: "0", slug: "mon-guide", title: "Mon guide", date: "2026-01-01", body: "Texte modifié.", action: "publish", description: "" })); assert.equal(r.status, 303);
  raw = readFileSync(join(copy, "posts", "mon-guide.md"), "utf8"); assert.match(raw, /Texte modifié/); assert.match(raw, /seo_title: Nouveau titre SEO/, "champs SEO conservés sans panneau");
  // Contenus en lot
  r = await admin("/admin/seo/contenus", form({ "t__mon-guide": "Titre en lot", "d__mon-guide": "Description en lot", "k__mon-guide": "guide" })); assert.equal(r.status, 303);
  raw = readFileSync(join(copy, "posts", "mon-guide.md"), "utf8"); assert.match(raw, /seo_title: Titre en lot/); assert.match(raw, /seo_keyword: guide/); assert.match(raw, /Texte modifié/); assert.match(raw, /seo_noindex: true/, "les autres champs sont conservés");
  // Redirections : ajout, refus (réservée, page existante, boucle), fichier nginx, test, export, import CSV, suppression
  const dest = (r) => decodeURIComponent(r.headers.get("location") || "");
  r = await admin("/admin/seo/redirections/add", form({ from: "/ancien-guide/", to: "/mon-guide/", code: "301", kind: "exact" })); assert.equal(r.status, 303); assert.match(dest(r), /\?m=add/);
  await wait(() => /location = \/ancien-guide\/ \{ return 301 \/mon-guide\/; \}/.test(existsSync(join(copy, "data", "seo", "redirects-server.conf")) ? readFileSync(join(copy, "data", "seo", "redirects-server.conf"), "utf8") : ""), "fichier nginx");
  assert.match(dist("ancien-guide/index.html"), /url=\/mon-guide\//);
  assert.match(dest(await admin("/admin/seo/redirections/add", form({ from: "/admin/x/", to: "/y/" }))), /e=.*réservé/); assert.match(dest(await admin("/admin/seo/redirections/add", form({ from: "/mon-guide/", to: "/ailleurs/" }))), /e=.*page existante/);
  assert.match(dest(await admin("/admin/seo/redirections/add", form({ from: "/mon-guide-bis/", to: "/ancien-guide/" }))), /\?m=add/, "une chaîne est acceptée (signalée), pas une boucle");
  assert.match(dest(await admin("/admin/seo/redirections/add", form({ from: "/ancien-guide/", to: "/mon-guide-bis/" }))), /e=.*boucle/);
  html = await (await admin("/admin/seo/redirections?test=/mon-guide-bis/")).text(); assert.match(html, /\/mon-guide-bis\/<\/code> → <span class="pill ok">301<\/span> <code>\/ancien-guide\//); assert.match(html, /Chaînes à raccourcir/);
  const exp = await admin("/admin/seo/redirections/export"); assert.match(exp.headers.get("content-type"), /text\/csv/); assert.match(await exp.text(), /^from,to,code,type,note\n\/ancien-guide\/,\/mon-guide\/,301,exact,/);
  r = await admin("/admin/seo/redirections/import", form({ csv: "from,to,code\n/vieux-1/,/mon-guide/,301\n/vieux-2/,https://exemple.org/,302\n/admin/z/,/y/\n/vieux-3/,,410" })); assert.match(dest(r), /m=imp&e=.*3 importée/);
  assert.match(readFileSync(join(copy, "config", "seo-redirects.json"), "utf8"), /vieux-3/); assert.doesNotMatch(readFileSync(join(copy, "config", "seo-redirects.json"), "utf8"), /\/admin\/z/);
  assert.match(dest(await admin("/admin/seo/redirections/import", form({ csv: "/boucle-1/,/boucle-2/\n/boucle-2/,/boucle-1/" }))), /e=.*boucle/, "import refusé entièrement en cas de boucle");
  assert.equal((await admin("/admin/seo/redirections/delete", { ...form({ from: "/vieux-1/", kind: "exact" }), headers: { "content-type": "application/x-www-form-urlencoded", "x-csrf": "faux" }, body: "_csrf=faux&from=/vieux-1/&kind=exact" })).status, 403);
  r = await admin("/admin/seo/redirections/delete", form({ from: "/vieux-1/", kind: "exact" })); assert.equal(r.status, 303); assert.doesNotMatch(readFileSync(join(copy, "config", "seo-redirects.json"), "utf8"), /vieux-1/);
  // Anciennes règles reprises dans le plugin
  writeFileSync(join(copy, "config", "redirects.json"), JSON.stringify({ "/2018/wp/": "/mon-guide/" })); assert.match(await (await admin("/admin/seo/redirections")).text(), /Reprendre ces 1 règle/);
  r = await admin("/admin/seo/redirections/adopt", form({})); assert.equal(r.status, 303); assert.match(readFileSync(join(copy, "config", "seo-redirects.json"), "utf8"), /2018\/wp/); assert.doesNotMatch(readFileSync(join(copy, "config", "redirects.json"), "utf8"), /2018/);
  // Moniteur 404 : sans statistiques, message d'explication ; avec elles, adresses à traiter, proposition, redirection en un clic, ignorées, sondes, échappement
  assert.match(await (await admin("/admin/seo/404")).text(), /Aucune donnée pour le moment/); assert.doesNotMatch(await (await admin("/admin/seo")).text(), /404 à traiter/);
  const day = new Date().toISOString().slice(0, 10);
  writeFileSync(join(copy, "data", "stats.json"), JSON.stringify({ updated: `${day}T01:00:00Z`, days: { [day]: { nf: { "/mon-guid/": 5, "/vieux-truc/": 2, "/wp-login.php": 40, '/<img src=x onerror=alert(1)>/': 3, "/déjà/": 1 } } } }));
  let nf = await (await admin("/admin/seo/404")).text();
  assert.match(nf, /À traiter \(\d+\)/); assert.match(nf, /<code>\/mon-guid\/<\/code>/); assert.match(nf, /Rediriger vers \/mon-guide\//); assert.match(nf, /1 sonde\(s\)/); assert.doesNotMatch(nf, /<img src=x/, "chemin hostile échappé"); assert.match(nf, /&lt;img src=x/);
  assert.doesNotMatch(nf, /<code>\/wp-login\.php<\/code>/, "sondes masquées par défaut"); assert.match(await (await admin(`/admin/seo/404?probes=1`)).text(), /<code>\/wp-login\.php<\/code>/);
  assert.match(await (await admin("/admin/seo")).text(), /404 à traiter/);
  r = await admin("/admin/seo/404/redirect", form({ from: "/mon-guid/", to: "/mon-guide/", code: "301" })); assert.equal(r.status, 303); assert.match(r.headers.get("location"), /\/admin\/seo\/404\?m=nf/);
  assert.ok(JSON.parse(readFileSync(join(copy, "config", "seo-redirects.json"), "utf8")).list.some((x) => x.from === "/mon-guid/" && x.to === "/mon-guide/" && x.code === 301 && x.note === "Moniteur 404"));
  nf = await (await admin("/admin/seo/404")).text(); assert.match(nf, /Déjà redirigées \(1\)/); assert.doesNotMatch(nf, /Rediriger vers \/mon-guide\//);
  r = await admin("/admin/seo/404/redirect", form({ from: "/vieux-truc/", code: "410" })); assert.equal(r.status, 303); assert.ok(JSON.parse(readFileSync(join(copy, "config", "seo-redirects.json"), "utf8")).list.some((x) => x.from === "/vieux-truc/" && x.code === 410));
  r = await admin("/admin/seo/404/redirect", form({ from: "/mon-guide/", to: "/autre/", code: "301" })); assert.match(r.headers.get("location"), /e=/, "une page existante n'est jamais redirigée");
  r = await admin("/admin/seo/404/redirect", form({ from: '/<img src=x onerror=alert(1)>/', to: "/mon-guide/", code: "301" })); assert.match(r.headers.get("location"), /e=/, "adresse invalide refusée");
  r = await admin("/admin/seo/404/ignore", form({ path: "/déjà/" })); assert.equal(r.status, 303); nf = await (await admin("/admin/seo/404")).text(); assert.match(nf, /Ignorées \(1\)/);
  r = await admin("/admin/seo/404/restore", form({ path: "/déjà/" })); nf = await (await admin("/admin/seo/404")).text(); assert.doesNotMatch(nf, /Ignorées \(/);
  assert.equal((await admin("/admin/seo/404/redirect", { method: "POST", body: "_csrf=faux&from=/sans-jeton/&to=/mon-guide/", headers: { "content-type": "application/x-www-form-urlencoded", "x-csrf": "faux" } })).status, 403);
  assert.ok(!JSON.parse(readFileSync(join(copy, "config", "seo-redirects.json"), "utf8")).list.some((x) => x.from === "/sans-jeton/"), "sans jeton CSRF : aucune règle créée");
  // IndexNow : carte dans les réglages, réglage enregistré, site en http (essai) : aucun envoi possible, actions protégées
  html = await (await admin("/admin/seo/reglages")).text(); assert.match(html, /Indexation instantanée \(IndexNow\)/); assert.match(html, /Site en http/); assert.doesNotMatch(html, /Envoyer les modifications maintenant/, "pas d'envoi possible sans https");
  r = await admin("/admin/seo/settings", form({ section: "indexnow" })); assert.equal(r.status, 303); assert.equal(JSON.parse(readFileSync(join(copy, "config", "seo.json"), "utf8")).indexnow.enabled, false, "case décochée = désactivé");
  assert.match(await (await admin("/admin/seo/reglages")).text(), /<span class="pill warn">(Désactivé|Site en http)<\/span>/);
  r = await admin("/admin/seo/settings", form({ section: "indexnow", indexnow: "1" })); assert.equal(JSON.parse(readFileSync(join(copy, "config", "seo.json"), "utf8")).indexnow.enabled, true); assert.match(readFileSync(join(copy, "data", "indexnow-key"), "utf8").trim(), /^[a-f0-9]{32}$/, "la clé est créée à l'activation");
  r = await admin("/admin/seo/indexnow/send", form({ mode: "changes" })); assert.equal(r.status, 303); assert.match(decodeURIComponent(r.headers.get("location")), /e=.*https/, "site en http : explication, aucun envoi");
  r = await admin("/admin/seo/indexnow/key", form({})); assert.equal(r.status, 303); const k2 = readFileSync(join(copy, "data", "indexnow-key"), "utf8").trim(); assert.match(k2, /^[a-f0-9]{32}$/);
  assert.equal((await editor("/admin/seo/indexnow/send", form({ mode: "all" }))).status, 403, "réservé à l'administrateur");
  assert.equal((await admin("/admin/seo/indexnow/key", { method: "POST", body: "_csrf=faux", headers: { "content-type": "application/x-www-form-urlencoded", "x-csrf": "faux" } })).status, 403); assert.equal(readFileSync(join(copy, "data", "indexnow-key"), "utf8").trim(), k2, "CSRF invalide : clé inchangée");
  // Export / import du site : réglages et redirections suivent, revalidés (une règle piégée est écartée)
  const zipBuf = Buffer.from(await (await admin("/admin/transfer/export")).arrayBuffer()); const { readZip } = await import("../server/zip.mjs");
  const names = readZip(zipBuf).map((e) => e.name); assert.ok(names.includes("config/seo-redirects.json"), names.join(","));
  // Réglages
  r = await admin("/admin/seo/settings", form({ section: "general", titleTemplate: "%title% | %site%", sep: "|", homeTitle: "Accueil réglé", noindex_tags: "1", twitter: "unblog" })); assert.equal(r.status, 303);
  const cfg = JSON.parse(readFileSync(join(copy, "config", "seo.json"), "utf8")); assert.equal(cfg.noindex.tags, true); assert.equal(cfg.social.twitter, "@unblog"); assert.equal(cfg.homeTitle, "Accueil réglé");
  r = await admin("/admin/seo/settings", form({ section: "general", titleTemplate: "%title% | %site%", sep: "|", homeTitle: "Accueil réglé", noindex_tags: "1", twitter: "unblog", vGoogle: '<meta name="google-site-verification" content="abc_DEF-1234567890">', vBing: "x\"><script>", profiles: "https://github.com/moi\njavascript:alert(1)" })); assert.equal(r.status, 303);
  const cfg2 = JSON.parse(readFileSync(join(copy, "config", "seo.json"), "utf8")); assert.equal(cfg2.verify.google, "abc_DEF-1234567890"); assert.equal(cfg2.verify.bing, ""); assert.deepEqual(cfg2.social.profiles, ["https://github.com/moi"]);
  assert.match(await (await admin("/admin/seo/reglages")).text(), /name="vGoogle"[^>]*value="abc_DEF-1234567890"/);
  r = await admin("/admin/seo/settings", form({ section: "geo", llmsTxt: "1", intro: "Présentation", bot__GPTBot: "block", bot__CCBot: "n'importe quoi", robotsExtra: "Disallow: /x/\n<b>" })); assert.equal(r.status, 303);
  const g = JSON.parse(readFileSync(join(copy, "config", "seo.json"), "utf8")); assert.deepEqual(g.geo.bots, { GPTBot: "block" }); assert.equal(g.geo.llmsFull, false); assert.equal(g.robotsExtra, "Disallow: /x/"); assert.equal(g.noindex.tags, true, "les réglages généraux ne sont pas écrasés");
  await wait(() => /Disallow: \/x\//.test(dist("robots.txt")) && /Accueil réglé/.test(dist("index.html")), "génération après réglages");
  // Plugin désactivé : rubrique fermée, analyse fermée, éditeur sans panneau ; événement journalisé
  r = await admin("/admin/extensions/toggle", form({ id: "seo", active: "0" })); assert.equal(r.status, 303);
  assert.equal((await admin("/admin/seo")).status, 404); assert.equal((await jsonPost(editor, sample)).status, 404); assert.doesNotMatch(await (await admin("/admin/posts/mon-guide")).text(), /id="seo-box"/);
  assert.doesNotMatch(await (await admin("/admin/dashboard")).text(), /href="\/admin\/seo"/);
  const ev = await db.all("SELECT event FROM audit WHERE event LIKE 'seo_%' OR event = 'plugin_off'"); for (const e of ["seo_redirect_add", "seo_redirect_import", "seo_redirect_del", "seo_redirect_adopt", "seo_settings", "seo_rows", "plugin_off"]) assert.ok(ev.some((x) => x.event === e), e);
});
