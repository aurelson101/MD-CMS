// Tests du moteur d'affiliation : node --test tests/*.test.mjs   (base SQLite temporaire, aucun accès réseau)
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

process.env.DATA_DIR = mkdtempSync(join(tmpdir(), "aff-test-"));
process.env.APP_KEY = "a".repeat(64);
process.env.AFFILIATE_CONFIG_FILE = join(process.env.DATA_DIR, "affiliate-config.json");   // hermétique : valeurs par défaut, jamais la config réelle
const { analyze, verifyUrl, searchUrl, detectLang, contentHash } = await import("../affiliate/engine.mjs");
const { getAffConfig } = await import("../affiliate/config.mjs");
const { placeInBody, boxHtml } = await import("../affiliate/render.mjs");

const cfg = { ...getAffConfig(), exclusions: { topics: [], queries: [], slugs: [] }, priorities: {} };
const post = (title, body, tags = [], description = "") => ({ slug: "t", title, body, tags, description });

test("un article Proxmox obtient mini-PC, SSD et réseau avec un score élevé", () => {
  const a = analyze(post("Cluster Proxmox à 3 nœuds", "Proxmox VE, Ceph, SSD NVMe et switch 10gbe pour le homelab. ".repeat(20), ["Proxmox", "Ceph"]), cfg);
  assert.ok(a.potential >= 85);
  assert.ok(a.picks.length >= 2 && a.picks.length <= cfg.engine.maxPerArticle);
  assert.ok(a.picks.every((p) => p.score >= cfg.engine.minScore) && !a.fallback);
});
test("pas deux recommandations de la même famille", () => {
  const a = analyze(post("Proxmox et Docker", "proxmox docker mini pc ssd ".repeat(40), ["Proxmox", "Docker"]), cfg);
  const cats = a.picks.map((p) => p.need.cat);
  assert.equal(new Set(cats).size, cats.length);
});
test("une mention isolée ne déclenche pas de produit ciblé (repli générique)", () => {
  const a = analyze(post("Un article de droit", "Texte juridique sur le RGPD. ".repeat(60) + " Linux une fois."), cfg);
  assert.ok(a.fallback && a.picks.every((p) => p.topic === "generic"));
});
test("la garantie « une pub par article » se désactive", () => {
  const off = { ...cfg, engine: { ...cfg.engine, guaranteeAll: false } };
  assert.equal(analyze(post("Titre seul", ""), off).picks.length, 0);
});
test("détection de langue", () => { assert.equal(detectLang("The quick brown fox and the dog are in the garden with you"), "en"); assert.equal(detectLang("Le serveur est dans la salle pour les sauvegardes"), "fr"); });
test("liens Amazon : format, tag, URLSearchParams", () => {
  const u = searchUrl(cfg, "cle securite fido2");
  assert.equal(u, "https://www.amazon.fr/s?k=cle+securite+fido2&tag=votretag-21");
  assert.ok(verifyUrl(cfg, u).ok);
});
test("verifyUrl refuse tout lien sans le bon Tracking ID ou hors place de marché", () => {
  for (const bad of ["https://www.amazon.fr/s?k=ssd", "https://www.amazon.fr/s?k=ssd&tag=autre-21", "http://www.amazon.fr/s?k=a&tag=votretag-21", "https://www.amazon.com/s?k=a&tag=votretag-21", "https://www.amazon.fr/s?tag=votretag-21", "pas une url", "https://evil.example/?tag=votretag-21"]) assert.equal(verifyUrl(cfg, bad).ok, false, bad);
  assert.ok(verifyUrl(cfg, "https://www.amazon.fr/dp/B0TEST0001?tag=votretag-21").ok);
});
test("l'empreinte change avec le contenu ET avec les réglages (tag, seuil)", () => {
  const p = post("A", "b"); const h = contentHash(p, cfg);
  assert.notEqual(h, contentHash({ ...p, body: "c" }, cfg));
  assert.notEqual(h, contentHash(p, { ...cfg, amazon: { ...cfg.amazon, partnerTag: "autre-21" } }));
  assert.notEqual(h, contentHash(p, { ...cfg, engine: { ...cfg.engine, minScore: 90 } }));
});
const row = (o) => ({ id: "a1b2c3d4e5f6", slug: "t", status: "active", kind: "search", title: "SSD <b>x</b>", url: "https://www.amazon.fr/s?k=ssd&tag=votretag-21", icon: "ssd", score: 80, position: 0, locked: 0, clicks: 0, ...o });
test("encart : échappement HTML, rel sponsored, mention d'affiliation", () => {
  const h = boxHtml("Titre <i>", [row()], { ...cfg, _products: false });
  assert.match(h, /rel="sponsored nofollow noopener"/); assert.match(h, /Partenaire Amazon/);
  assert.ok(!h.includes("<b>x</b>") && !h.includes("<i>"));
});
test("encart : un lien invalide n'est jamais publié", () => {
  assert.equal(boxHtml("T", [row({ url: "https://www.amazon.fr/s?k=ssd" })], { ...cfg, _products: false }), "");
});
test("encart : les produits expirés sont ignorés (retour aux recherches)", () => {
  const prod = row({ id: "ffffffffffff", kind: "product", asin: "B0X", parent: "a1b2c3d4e5f6", expires: Date.now() - 1000, url: "https://www.amazon.fr/dp/B0X?tag=votretag-21", title: "Produit expiré" });
  const search = row({ status: "replaced" });
  assert.equal(boxHtml("T", [prod, search], { ...cfg, _products: true }), "");   // la recherche remplacée reste masquée tant que le produit est « actif » mais expiré : le nettoyage la réactive
  const h = boxHtml("T", [prod, row()], { ...cfg, _products: true });
  assert.match(h, /SSD/); assert.ok(!h.includes("Produit expiré"));
});
test("placement : jamais dans une citation ni une liste", () => {
  const html = "<blockquote>\n<p>cité</p>\n</blockquote>\n<p>vrai intro</p>\n<h2>a</h2><h2>b</h2><h2>c</h2><h2>d</h2>";
  const out = placeInBody(html, '<aside class="aff" aria-labelledby="aff-h"></aside>', { ...cfg, placements: { ...cfg.placements, afterIntro: true, middle: true } });
  assert.ok(out.indexOf("vrai intro") < out.indexOf('class="aff"'));
  assert.equal((out.match(/class="aff"/g) || []).length, 2);
});
