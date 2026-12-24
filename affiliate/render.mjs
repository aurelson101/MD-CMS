// Rendu HTML des encarts : sobre, accessible, sans JavaScript requis (le comptage de clics est optionnel), thèmes clair/sombre via aff.css.
import { esc } from "../lib/markdown.mjs";
import { markdown } from "../lib/markdown.mjs";
import { affDb } from "./store.mjs";
import { getAffConfig, engineOn } from "./config.mjs";
import { reconcile, pruneArticles, headingFor, verifyUrl } from "./engine.mjs";
import { logAff } from "./store.mjs";
import { effectiveMode } from "./service.mjs";
import { loadDictionary, SHOP_SECTIONS } from "./dictionary.mjs";
import { searchUrl, itemId } from "./engine.mjs";

// Pictogrammes génériques locaux (jamais d'image de produit générée)
const P = {
  server: '<rect x="3" y="4" width="18" height="6" rx="1"/><rect x="3" y="14" width="18" height="6" rx="1"/><path d="M7 7h.01M7 17h.01"/>',
  ssd: '<rect x="3" y="7" width="18" height="10" rx="2"/><path d="M7 11h4M16 12h.01M16 14h.01"/>',
  network: '<rect x="3" y="14" width="18" height="6" rx="1"/><path d="M7 17h.01M11 17h.01M15 17h.01M12 14V9M8 9h8V5H8z"/>',
  security: '<path d="M12 3l8 3v6c0 4.5-3.2 7.8-8 9-4.8-1.2-8-4.5-8-9V6z"/><path d="M9 12l2 2 4-4"/>',
  book: '<path d="M5 4h11a3 3 0 013 3v13H8a3 3 0 01-3-3z"/><path d="M5 17a3 3 0 013-3h11"/>',
  gpu: '<rect x="2" y="7" width="18" height="9" rx="1"/><circle cx="8.5" cy="11.5" r="2.5"/><circle cx="15" cy="11.5" r="2.5"/><path d="M5 16v3M20 9h2v5h-2"/>',
  nas: '<rect x="4" y="3" width="16" height="18" rx="2"/><path d="M8 8h8M8 12h8M8 16h3"/>',
  ups: '<rect x="3" y="6" width="18" height="12" rx="2"/><path d="M13 9l-3 3h4l-3 3"/>',
  hub: '<rect x="3" y="9" width="18" height="6" rx="2"/><path d="M7 12h.01M11 12h.01M15 12h2"/>',
  monitor: '<rect x="3" y="4" width="18" height="12" rx="1"/><path d="M8 20h8M12 16v4"/>',
  keyboard: '<rect x="2" y="6" width="20" height="12" rx="2"/><path d="M6 10h.01M10 10h.01M14 10h.01M18 10h.01M7 14h10"/>',
  cable: '<path d="M4 9h4v6H4zM16 9h4v6h-4zM8 12h8"/>',
  ram: '<rect x="2" y="8" width="20" height="8" rx="1"/><path d="M6 8v8M10 8v8M14 8v8M18 8v8M5 16v3M19 16v3"/>',
  router: '<rect x="3" y="13" width="18" height="7" rx="1"/><path d="M7 16.5h.01M11 16.5h.01M8 13L6 6M16 13l2-7"/>',
  rack: '<rect x="5" y="2" width="14" height="20" rx="1"/><path d="M5 8h14M5 14h14M8 5h.01M8 11h.01M8 17h.01"/>',
  generic: '<path d="M3 7l9-4 9 4v10l-9 4-9-4zM3 7l9 4 9-4M12 11v10"/>',
};
export const icon = (k) => `<svg class="aff-i" viewBox="0 0 24 24" width="28" height="28" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false">${P[k] || P.generic}</svg>`;

const REL = "sponsored nofollow noopener";
export const LEGAL_PATH = "/programme-affiliation-amazon/";
export const DEFAULT_DISCLOSURE = { fr: "En tant que Partenaire Amazon, je réalise un bénéfice sur les achats remplissant les conditions requises. Liens d'affiliation : le prix pour vous reste identique.", en: "As an Amazon Associate I earn from qualifying purchases. Affiliate links: the price you pay is unchanged." };
const disclosure = (cfg, lang) => {
  const txt = (lang === "en" ? cfg.legal.disclosureEn : cfg.legal.disclosureFr) || DEFAULT_DISCLOSURE[lang] || DEFAULT_DISCLOSURE.fr;
  return `${esc(txt)}${cfg.legal.enabled ? ` <a href="${LEGAL_PATH}">${lang === "en" ? "Learn more" : "En savoir plus"}</a>` : ""}`;
};
const WORDS = { fr: { see: "Voir les produits sur Amazon.fr", offer: "Voir l'offre sur Amazon", asof: "au", vary: "peut varier" }, en: { see: "See products on Amazon.fr", offer: "See the offer on Amazon", asof: "as of", vary: "may vary" } };
const fmtDate = (t) => new Date(t).toLocaleDateString("fr-FR", { day: "2-digit", month: "2-digit", year: "numeric" });

const warned = new Set();   // un seul message de journal par lien refusé et par build
const refuse = (r) => { if (!warned.has(r.id)) { warned.add(r.id); logAff("error", "link_refused", `${r.slug} : lien sans Tracking ID valide, non publié`); } return false; };

// Éléments affichables : les données Amazon expirées sont ignorées (retour automatique au lien de recherche)
function pickable(rows, cfg, now, limit = cfg.engine.maxPerArticle) {
  const products = rows.filter((r) => r.kind === "product" && r.status === "active" && r.expires && r.expires > now && cfg._products === true);
  const supersede = new Set(products.map((p) => p.parent).filter(Boolean));
  const list = rows.filter((r) => r.status === "active" && (verifyUrl(cfg, r.url).ok || refuse(r))).filter((r) => (r.status === "active") && (r.kind !== "product" || products.includes(r)) && !(r.kind !== "product" && supersede.has(r.id)));
  // « Optimisation » : les recommandations qui reçoivent des clics remontent un peu (performances historiques, bonus plafonné à 10 points)
  const rank = (r) => r.score + (cfg.automation.optimize ? Math.min(10, Math.round(Math.log2(1 + (r.clicks || 0)) * 2)) : 0);
  return list.sort((a, b) => b.locked - a.locked || rank(b) - rank(a) || a.position - b.position).slice(0, limit);
}

const itemHtml = (r, cfg, now, lang) => {
  const W = WORDS[lang] || WORDS.fr;
  const real = r.kind === "product";
  const img = real && r.image ? `<img class="aff-img" src="${esc(r.image)}" alt="" width="56" height="56" loading="lazy" decoding="async">` : icon(r.icon);
  const price = real && cfg.amazon.showPrices && r.price && r.price_at && now - r.price_at < cfg.amazon.dataTtlHours * 3600_000 ? `<span class="aff-price">${esc(r.price)} <small>(${W.asof} ${fmtDate(r.price_at)}, ${W.vary})</small></span>` : "";
  return `<li class="aff-item">${img}<span class="aff-t"><a href="${esc(r.url)}" rel="${REL}" data-aff="${esc(r.id)}">${esc(r.title)}</a><small>${real ? W.offer : W.see}</small>${price}</span></li>`;
};
export const boxHtml = (heading, rows, cfg, { id = "aff-h", cls = "", lang = "fr", limit, intro = "" } = {}) => {
  const now = Date.now(), list = pickable(rows, cfg, now, limit);
  if (!list.length) return "";
  return `<aside class="aff${cls}" aria-labelledby="${id}"><h2 id="${id}">${esc(heading)}</h2>${intro ? `<p class="aff-intro">${esc(intro)}</p>` : ""}<ul class="aff-list">${list.map((r) => itemHtml(r, cfg, now, lang)).join("")}</ul><p class="aff-note">${disclosure(cfg, lang)}</p></aside>`;
};

// Page « Programme Partenaires Amazon » (mention d'affiliation), générée automatiquement ; mise à jour avec le Tracking ID et la place de marché
export const legalPageHtml = (cfg, siteTitle) => cfg.legal.body.trim() ? markdown(cfg.legal.body) : `<p>${esc(siteTitle)} participe au <strong>Programme Partenaires d'Amazon EU</strong>, un programme d'affiliation qui permet à des éditeurs de sites de percevoir une rémunération grâce à la création de liens vers ${esc(cfg.amazon.marketplace.replace(/^www\./, ""))}.</p>
<p><strong>${esc(cfg.legal.disclosureFr || DEFAULT_DISCLOSURE.fr.split(" Liens")[0])}</strong></p>
<h2>Comment cela fonctionne</h2>
<ul><li>Certains articles contiennent un encart « matériel recommandé ». Les liens de cet encart mènent vers des pages de recherche ou de produits d'Amazon.fr et contiennent un identifiant de suivi (<code>${esc(cfg.amazon.partnerTag)}</code>).</li>
<li>Si vous achetez après avoir cliqué, Amazon peut me verser une commission. <strong>Le prix que vous payez reste le même.</strong></li>
<li>Ces liens sont signalés par l'attribut <code>rel="sponsored nofollow"</code> afin de ne pas influencer le référencement.</li></ul>
<h2>Indépendance éditoriale</h2>
<p>Les encarts sont générés automatiquement à partir du sujet de l'article. Ils proposent des <strong>catégories ou recherches de produits</strong> et ne constituent ni un test, ni un avis, ni une recommandation d'un produit précis. Je ne prétends pas avoir testé les produits proposés. Le contenu des articles n'est pas rédigé en fonction de ces liens.</p>
<h2>Prix, disponibilité et données Amazon</h2>
<p>Les prix et la disponibilité affichés sur Amazon.fr peuvent changer à tout moment : seuls ceux affichés sur le site d'Amazon au moment de l'achat font foi. Lorsque des informations produit issues d'Amazon sont affichées, elles sont actualisées régulièrement et datées.</p>
<h2>Vos données</h2>
<p>Ce site ne dépose aucun cookie pour suivre les clics sur ces liens : un compteur anonyme (sans adresse IP ni identifiant) mesure uniquement le nombre de clics. Une fois sur Amazon.fr, la politique de confidentialité et les cookies d'Amazon s'appliquent.</p>
<h2>Contact</h2>
<p>Une question sur ces liens ? Utilisez la page de contact ou les commentaires du blog. <em>Amazon et le logo Amazon sont des marques d'Amazon.com, Inc. ou de ses filiales.</em></p>`;

// Plan de monétisation d'un build : analyse (si l'article a changé), puis fournit les encarts
export function affiliatePlan(posts, { off: pluginOff = false } = {}) {
  let cfg = getAffConfig();
  const off = { on: false, cfg, legal: () => "", shop: () => "", forPost: () => ({}), hardware: () => "", forTag: () => "", home: () => "", sidebar: () => "" };
  if (pluginOff || !engineOn(cfg)) return off;
  let db;
  try {
    cfg = { ...cfg, _products: effectiveMode(cfg) === "api" };   // API indisponible / inéligible : retour immédiat aux recherches
    db = affDb();
    if (cfg.automation.analyze && cfg.engine.autoMatch) { for (const p of posts) reconcile(p, cfg); pruneArticles(posts.map((p) => p.slug)); }
  } catch (e) { console.error("[affiliate] analyse :", e.message); return off; }
  const bySlug = new Map();                                   // une seule requête pour tout le build
  for (const r of db.prepare("SELECT * FROM aff_items").all()) (bySlug.get(r.slug) || bySlug.set(r.slug, []).get(r.slug)).push(r);
  const rowsOf = (slug) => bySlug.get(slug) || [];
  const arts = new Map(db.prepare("SELECT slug, topics FROM aff_articles").all().map((r) => [r.slug, r.topics]));
  const disabled = new Set(db.prepare("SELECT slug FROM aff_articles WHERE disabled = 1").all().map((r) => r.slug));
  const slugs = new Set(cfg.exclusions.slugs);
  const topicRows = (match) => { // agrège les recommandations d'articles selon un filtre
    const seen = new Set(), out = [];
    for (const p of posts) { if (disabled.has(p.slug) || slugs.has(p.slug) || !match(p)) continue; for (const r of rowsOf(p.slug)) if (!seen.has(r.query || r.id)) { seen.add(r.query || r.id); out.push(r); } }
    return out;
  };
  return {
    on: true, cfg, legal: (siteTitle) => legalPageHtml(cfg, siteTitle),
    forPost(p, lang = "fr") {
      if (disabled.has(p.slug) || slugs.has(p.slug) || p.draft) return {};
      const rows = rowsOf(p.slug);
      if (!rows.some((r) => r.status === "active")) return {};
      const t = JSON.parse(arts.get(p.slug) || "[]")[0];
      const strong = t && t.score >= cfg.engine.minScore;           // sujet peu commercial : titre générique, sans prétendre à un lien fort
      const head = lang === "en" ? (strong ? `Recommended hardware for ${t.label}` : "Hardware and reading for IT professionals") : headingFor({ picks: [{ topicLabel: strong ? t.label : "" }] });
      const html = boxHtml(head, rows, cfg, { lang });
      if (!html) return {};
      return { html, heading: head };
    },
    hardware: () => { // page « Matériel recommandé » : un encart par famille de sujet
      if (!cfg.placements.hardwarePage) return "";
      const by = new Map();
      for (const r of topicRows(() => true)) { if (r.status !== "active") continue; (by.get(r.topic) || by.set(r.topic, []).get(r.topic)).push(r); }
      const names = new Map(loadDictionary().map((t) => [t.id, t.label]));
      const title = (id) => { const l = names.get(id); return id === "generic" || !l ? "Matériel et lectures pour l'informatique" : `Matériel pour ${l}`; };
      return [...by].sort((a, b) => b[1].length - a[1].length).map(([t, rows], i) => boxHtml(title(t), rows, cfg, { id: `aff-hw${i}` })).filter(Boolean).join("\n");
    },
    // Boutique : rayons issus du dictionnaire (aucune saisie), triés par pertinence pour les sujets réellement traités sur le blog
    shop: () => {
      if (!cfg.shop.enabled) return "";
      const rel = new Map();                                                    // sujet -> meilleur score dans les articles
      for (const json of arts.values()) for (const t of JSON.parse(json || "[]")) rel.set(t.id, Math.max(rel.get(t.id) || 0, t.score));
      const needs = new Map();                                                  // requête -> { besoin, pertinence }
      for (const t of loadDictionary()) for (const n of t.needs) { const r = Math.round((rel.get(t.id) || 0) * n.w), cur = needs.get(n.q); if (!cur || r > cur.rel) needs.set(n.q, { n, rel: r, topic: t.id }); }
      const now = Date.now(), ins = db.prepare(`INSERT INTO aff_items (id, slug, kind, title, description, category, query, url, icon, keywords, topic, score, source, created, status, position) VALUES (?, 'boutique', 'search', ?, ?, ?, ?, ?, ?, ?, ?, ?, 'local', ?, 'active', 0) ON CONFLICT(id) DO UPDATE SET url = excluded.url, title = excluded.title, score = excluded.score, icon = excluded.icon`);
      const keep = new Set();
      for (const [q, { n, rel: r, topic }] of needs) { const id = itemId("boutique", "search", q); keep.add(id); ins.run(id, n.label, `Recherche Amazon : ${q}`, n.cat, q, searchUrl(cfg, q), n.icon, q, topic, r, now); }
      for (const e of db.prepare("SELECT id FROM aff_items WHERE slug = 'boutique' AND locked = 0").all()) if (!keep.has(e.id)) db.prepare("DELETE FROM aff_items WHERE id = ?").run(e.id);
      const rows = db.prepare("SELECT * FROM aff_items WHERE slug = 'boutique'").all();
      return SHOP_SECTIONS.filter((s) => !cfg.shop.hidden.includes(s.id)).map((s, i) => {
        const list = rows.filter((r) => s.cats.includes(r.category)).sort((a, b) => b.score - a.score);
        return boxHtml(s.label, list, cfg, { id: `aff-shop${i}`, limit: cfg.shop.perSection, intro: s.intro });
      }).filter(Boolean).join("\n");
    },
    forTag: (t) => cfg.placements.tags ? boxHtml(`Matériel pour « ${t.name} »`, topicRows((p) => p.tags.includes(t.name)), cfg, { id: "aff-tag" }) : "",
    home: () => cfg.placements.home ? boxHtml("Matériel recommandé", topicRows(() => true).sort((a, b) => b.score - a.score), cfg, { id: "aff-home" }) : "",
    sidebar: () => cfg.placements.sidebar ? boxHtml("Matériel", topicRows(() => true).sort((a, b) => b.score - a.score), cfg, { id: "aff-side", cls: " aff-side" }) : "",
  };
}

// Insère l'encart dans le HTML de l'article selon les emplacements actifs ; la fin d'article est gérée par le gabarit
export function placeInBody(html, box, cfg) {
  if (!box) return html;
  const b = box.replace('id="aff-h"', 'id="aff-h2"').replace('aria-labelledby="aff-h"', 'aria-labelledby="aff-h2"');
  let out = html;
  // On n'insère qu'à la racine du document (jamais dans une citation, une liste, un tableau, un bloc de code…)
  const OPEN = /<(blockquote|ul|ol|table|details|div|figure|pre|section|aside)[\s>]/g, CLOSE = /<\/(blockquote|ul|ol|table|details|div|figure|pre|section|aside)>/g;
  const atRoot = (h, i) => { const before = h.slice(0, i); return (before.match(OPEN) || []).length === (before.match(CLOSE) || []).length; };
  if (cfg.placements.afterIntro) {
    for (let i = out.indexOf("</p>"); i > 0; i = out.indexOf("</p>", i + 4)) if (atRoot(out, i)) { out = out.slice(0, i + 4) + box.replace(/aff-h/g, "aff-h-intro") + out.slice(i + 4); break; }
  }
  if (cfg.placements.middle) {
    const hs = [...out.matchAll(/<h2[\s>]/g)].map((m) => m.index).filter((i) => atRoot(out, i));
    if (hs.length >= 4) { const i = hs[Math.floor(hs.length / 2)]; out = out.slice(0, i) + b.replace(/aff-h2/g, "aff-h-mid") + out.slice(i); }
  }
  return out;
}
