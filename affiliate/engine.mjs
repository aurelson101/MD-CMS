// Moteur local déterministe : analyse un article -> sujets, mots-clés, recommandations notées 0-100.
// Aucun appel réseau, aucun produit inventé : seulement des recherches Amazon génériques (liens /s?k=…&tag=…).
import { createHash } from "node:crypto";
import { loadDictionary } from "./dictionary.mjs";
import { affDb, logAff } from "./store.mjs";

export const norm = (s) => String(s || "").normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase();
const esc = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
const RE_CACHE = new Map();   // expressions compilées une seule fois
const termRe = (t) => RE_CACHE.get(t) || (RE_CACHE.set(t, mk(t)), RE_CACHE.get(t));
const mk = (t) => new RegExp(`(?<![a-z0-9])${esc(norm(t)).replace(/\s+/g, "\\s+")}s?(?![a-z0-9])`, "g");
const count = (re, text) => (text.match(re) || []).length;

const FR = ["le", "la", "les", "des", "une", "un", "est", "pour", "dans", "avec", "que", "qui", "sur", "pas", "vous", "nous", "cette", "sont", "aux", "mais", "par"];
const EN = ["the", "and", "for", "with", "that", "this", "are", "you", "your", "from", "have", "not", "can", "will", "into", "which", "when", "how"];
export function detectLang(text) {
  const w = norm(text).split(/[^a-z]+/).slice(0, 3000);
  let f = 0, e = 0;
  for (const x of w) { if (FR.includes(x)) f++; else if (EN.includes(x)) e++; }
  return e > f * 1.2 ? "en" : "fr";
}

// Intention commerciale : l'article parle-t-il de matériel, de choix, d'installation ?
const INTENT = ["materiel", "hardware", "configuration", "config requise", "prerequis", "recommande", "choisir", "achat", "acheter", "budget", "mini-pc", "mini pc", "serveur", "installation", "installer", "deployer", "homelab", "laboratoire", "benchmark", "performances", "compatible"];

// Empreinte = contenu de l'article + réglages qui influencent le résultat (une modification de l'un ou l'autre déclenche la réanalyse)
export const contentHash = (p, cfg) => createHash("sha256").update([p.title, p.description, p.tags.join(","), p.body, cfg ? JSON.stringify([cfg.amazon.partnerTag, cfg.amazon.marketplace, cfg.engine, cfg.exclusions, cfg.priorities, cfg.mode, DICT_VERSION]) : ""].join("\u0001")).digest("hex").slice(0, 32);

// Construit un lien de recherche Amazon avec le Tracking ID (URL / URLSearchParams uniquement)
export function searchUrl(cfg, query) {
  const u = new URL(`https://${cfg.amazon.marketplace.replace(/^https?:\/\//, "")}/s`);
  u.searchParams.set("k", query);
  u.searchParams.set("tag", cfg.amazon.partnerTag);
  return u.toString();
}
// Garde-fou de rémunération : un lien n'est publié que s'il pointe vers la bonne place de marché ET porte exactement votre Tracking ID.
// (Les URL de produits fournies par l'API contiennent déjà le tag : elles sont vérifiées, jamais modifiées.)
export function verifyUrl(cfg, url) {
  let u; try { u = new URL(url); } catch { return { ok: false, reason: "URL illisible" }; }
  const host = cfg.amazon.marketplace.replace(/^https?:\/\//, "");
  if (u.protocol !== "https:") return { ok: false, reason: "protocole non HTTPS" };
  if (u.hostname !== host) return { ok: false, reason: `hôte inattendu (${u.hostname})` };
  if (u.searchParams.get("tag") !== cfg.amazon.partnerTag) return { ok: false, reason: "Tracking ID absent ou différent" };
  if (u.pathname === "/s" && !u.searchParams.get("k")) return { ok: false, reason: "recherche sans mot-clé" };
  return { ok: true };
}
export const itemId = (slug, kind, key) => createHash("sha1").update(`${slug}|${kind}|${key}`).digest("hex").slice(0, 12);

const DICT = loadDictionary();
const DICT_VERSION = createHash("sha1").update(JSON.stringify(DICT)).digest("hex").slice(0, 8);

// Familles génériques utilisées quand un article n'a aucun lien commercial marqué (garantie « une pub par article »)
const GENERIC = [
  { q: "livre administration systeme reseau", label: "Livres d'administration système et réseau", icon: "book", cat: "book" },
  { q: "mini pc serveur", label: "Mini-PC pour votre laboratoire", icon: "server", cat: "compute" },
  { q: "cle securite fido2", label: "Clé de sécurité FIDO2", icon: "security", cat: "auth" },
];

export function analyze(post, cfg) {
  const lang = detectLang(`${post.title} ${post.description} ${post.body}`);
  const title = norm(post.title), desc = norm(post.description), tags = post.tags.map(norm);
  const bodyNoCode = norm(post.body.replace(/```[\s\S]*?```/g, " "));
  const code = norm((post.body.match(/```[\s\S]*?```/g) || []).join(" "));
  const intentHits = INTENT.reduce((n, t) => n + (norm(post.title + " " + post.description + " " + bodyNoCode).includes(t) ? 1 : 0), 0);
  const intent = Math.min(12, intentHits * 2);
  const excluded = new Set(cfg.exclusions.topics);
  const topics = [];
  for (const t of DICT) {
    if (excluded.has(t.id)) continue;
    const res = t.terms.map(termRe);
    const inTitle = res.some((r) => count(r, title) > 0), inDesc = res.some((r) => count(r, desc) > 0);
    const inTags = tags.some((g) => res.some((r) => count(r, g) > 0));
    const freq = res.reduce((n, r) => n + count(r, bodyNoCode), 0), codeFreq = res.reduce((n, r) => n + count(r, code), 0);
    const words = Math.max(300, bodyNoCode.split(/\s+/).length);
    const density = (freq + codeFreq * 0.3) / words * 1000;                       // occurrences pour 1000 mots
    const fScore = Math.min(25, Math.round(Math.log2(1 + freq) * 5 + Math.min(8, density * 2)));
    let s = (inTitle ? 30 : 0) + (inTags ? 25 : 0) + (inDesc ? 5 : 0) + fScore;
    if (s === 0) continue;
    s += Math.round(t.prio * 0.8) + Math.round(intent * (s >= 30 ? 1 : 0.4)) + (cfg.priorities[t.id] || 0);
    // Une simple mention isolée (aucun titre/tag, peu d'occurrences) ne suffit jamais.
    if (!inTitle && !inTags && freq < 4) s = Math.min(s, 45);
    topics.push({ id: t.id, label: t.label, score: Math.max(0, Math.min(100, s)), evidence: { title: inTitle, tags: inTags, freq }, needs: t.needs });
  }
  topics.sort((a, b) => b.score - a.score);
  const potential = topics[0]?.score || 0;
  const keywords = [...new Set(topics.slice(0, 6).flatMap((t) => [t.label]))];
  // Recommandations : besoins des meilleurs sujets, notés, dédoublonnés par famille
  const cands = [];
  for (const t of topics.slice(0, 4)) for (const n of t.needs) {
    if (cfg.exclusions.queries.includes(n.q)) continue;
    cands.push({ topic: t.id, topicLabel: t.label, need: n, score: Math.round(t.score * n.w) });
  }
  cands.sort((a, b) => b.score - a.score);
  const picked = [], cats = new Set(), qs = new Set();
  for (const c of cands) {
    if (c.score < cfg.engine.minScore || cats.has(c.need.cat) || qs.has(c.need.q)) continue; // pas de répétition inutile
    picked.push(c); cats.add(c.need.cat); qs.add(c.need.q);
    if (picked.length >= cfg.engine.maxPerArticle) break;
  }
  let fallback = false;
  if (!picked.length && cfg.engine.guaranteeAll) {                                  // repli : meilleurs besoins disponibles, puis familles génériques
    fallback = true;
    for (const c of cands) { if (c.score < 40 || cats.has(c.need.cat) || qs.has(c.need.q)) continue; picked.push({ ...c, score: Math.max(c.score, 35) }); cats.add(c.need.cat); qs.add(c.need.q); if (picked.length >= Math.min(2, cfg.engine.maxPerArticle)) break; }
    if (!picked.length) for (const g of GENERIC.slice(0, Math.min(3, cfg.engine.maxPerArticle))) picked.push({ topic: "generic", topicLabel: "", need: { ...g, w: 1 }, score: 30 });
  }
  return { lang, topics: topics.slice(0, 6).map(({ needs, ...t }) => t), keywords, potential, picks: picked, fallback };
}

// Heading "Matériel recommandé pour votre infrastructure Proxmox" : on garde une formulation neutre
export const headingFor = (a) => {
  const l = a.picks[0]?.topicLabel; if (!l) return "Sélection de matériel et de lectures pour l'informatique";
  return /^(le |la |l'|votre |vos )/i.test(l) ? `Matériel recommandé pour ${l}` : `Matériel recommandé pour votre infrastructure ${l}`;
};

// Réconcilie la base avec le résultat de l'analyse (sans jamais toucher aux associations verrouillées / bloquées)
export function reconcile(post, cfg, { force = false } = {}) {
  if (!cfg.automation.links) return { changed: false };                            // « génération automatique des liens » désactivée : on conserve l'existant
  const db = affDb(), hash = contentHash(post, cfg);
  const row = db.prepare("SELECT hash FROM aff_articles WHERE slug = ?").get(post.slug);
  if (row && row.hash === hash && !force) return { changed: false };
  const a = analyze(post, cfg), now = Date.now();
  const semi = cfg.mode !== "auto", wanted = new Map(a.picks.map((c, i) => [itemId(post.slug, "search", c.need.q), { c, i }]));
  const existing = db.prepare("SELECT * FROM aff_items WHERE slug = ? AND source = 'local'").all(post.slug);
  const ins = db.prepare(`INSERT INTO aff_items (id, slug, kind, title, description, category, query, url, icon, keywords, topic, score, source, created, status, position) VALUES (?, ?, 'search', ?, ?, ?, ?, ?, ?, ?, ?, ?, 'local', ?, ?, ?)`);
  db.exec("BEGIN");
  try {
    if (!semi) db.prepare("UPDATE aff_items SET status = 'active' WHERE slug = ? AND status = 'pending'").run(post.slug);   // passage en mode automatique : on publie les propositions en attente
    for (const e of existing) if (!wanted.has(e.id) && !e.locked && e.status !== "blocked") db.prepare("DELETE FROM aff_items WHERE id = ?").run(e.id); // association devenue obsolète
    for (const [id, { c, i }] of wanted) {
      const url = searchUrl(cfg, c.need.q), keywords = [c.need.q, c.topicLabel].filter(Boolean).join(", ");
      const ex = existing.find((e) => e.id === id);
      if (ex) db.prepare("UPDATE aff_items SET score = ?, url = ?, topic = ?, keywords = ?, position = CASE WHEN locked = 1 THEN position ELSE ? END WHERE id = ?").run(c.score, url, c.topic, keywords, i, id);
      else ins.run(id, post.slug, c.need.label, `Recherche Amazon : ${c.need.q}`, c.need.cat, c.need.q, url, c.need.icon, keywords, c.topic, c.score, now, semi ? "pending" : "active", i);
    }
    db.prepare(`INSERT INTO aff_articles (slug, hash, lang, topics, keywords, potential, analyzed) VALUES (?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(slug) DO UPDATE SET hash = excluded.hash, lang = excluded.lang, topics = excluded.topics, keywords = excluded.keywords, potential = excluded.potential, analyzed = excluded.analyzed`)
      .run(post.slug, hash, a.lang, JSON.stringify(a.topics), JSON.stringify(a.keywords), a.potential, now);
    db.exec("COMMIT");
  } catch (e) { db.exec("ROLLBACK"); logAff("error", "analyze_fail", `${post.slug}: ${e.message}`); throw e; }
  return { changed: true, analysis: a };
}

// Supprime les données d'articles qui n'existent plus
export const pruneArticles = (slugs) => {
  const db = affDb(), keep = new Set(slugs);
  for (const r of db.prepare("SELECT slug FROM aff_articles").all()) if (!keep.has(r.slug)) { db.prepare("DELETE FROM aff_articles WHERE slug = ?").run(r.slug); db.prepare("DELETE FROM aff_items WHERE slug = ?").run(r.slug); }
};
