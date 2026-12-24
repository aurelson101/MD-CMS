// Plugin « SEO & GEO » : réglages, champs SEO par contenu, analyse (mot-clé, lisibilité, moteurs IA) et redirections (301, 302, 307, 308, 410).
// Module sans effet de bord à l'import : tout ce qui touche au disque est dans les fonctions get/save. Utilisé par le build, l'administration et les tests.
import { readFileSync, writeFileSync, mkdirSync, renameSync } from "node:fs";
import { join } from "node:path";
import { ROOT } from "./config.mjs";
import { plainText } from "./markdown.mjs";

export const SEO_ID = "seo";
const FILE = (n) => join(ROOT, "config", n);
const readJson = (n, d) => { try { return JSON.parse(readFileSync(FILE(n), "utf8")); } catch { return d; } };
const writeJson = (n, v) => { mkdirSync(join(ROOT, "config"), { recursive: true }); const f = FILE(n); writeFileSync(`${f}.tmp`, JSON.stringify(v, null, 1)); renameSync(`${f}.tmp`, f); };

// ---------- Réglages ----------
// Robots d'IA connus (mêmes jetons que le robots.txt du build). « follow » = suivre le pare-feu (WAF) ; « allow » / « block » = forcer dans le robots.txt.
export const AI_BOTS = ["GPTBot", "OAI-SearchBot", "ChatGPT-User", "ClaudeBot", "Claude-User", "Claude-SearchBot", "PerplexityBot", "Google-Extended", "Applebot-Extended", "CCBot", "Bytespider", "Amazonbot", "cohere-ai", "Meta-ExternalAgent", "MistralAI-User"];
export const SCHEMA_TYPES = { BlogPosting: "Article de blog", TechArticle: "Article technique", NewsArticle: "Actualité", Article: "Article" };
export const DEFAULTS = {
  titleTemplate: "%title% %sep% %site%", sep: "—",
  homeTitle: "", homeDescription: "",
  noindex: { tags: false, archives: false, series: false, search: true },
  social: { image: "", twitter: "", profiles: [] },
  verify: { google: "", bing: "", yandex: "", pinterest: "" },
  indexnow: { enabled: true },   // IndexNow actif par défaut (comportement d'avant le plugin) ; INDEXNOW=0 dans .env le coupe quoi qu'on règle
  schema: { faq: false, defaultType: "BlogPosting" },
  geo: { llmsTxt: true, llmsFull: true, markdown: true, intro: "", bots: {} },
  robotsExtra: "",
};
// Profils publics du site (balisage sameAs) : https uniquement, sans identifiants ni caractères pouvant sortir d'un attribut
const PROFILE_RE = /^https:\/\/[A-Za-z0-9.-]+\.[A-Za-z]{2,}(\/[A-Za-z0-9._~%/@+-]*)?$/;
const TEMPLATE_RE = /^[\p{L}\p{N} %|·•–—:~/_.,'’()&+!-]{1,120}$/u;
const oneLine = (s, n) => String(s ?? "").replace(/[\r\n\t]+/g, " ").replace(/\s{2,}/g, " ").trim().slice(0, n);
// Lignes autorisées dans la zone « robots.txt supplémentaire » (ajoutées au groupe « User-agent: * ») : jamais de User-agent libre, qui casserait les groupes, jamais de HTML
const ROBOTS_LINE = /^(Disallow|Allow|Crawl-delay):\s?[A-Za-z0-9*._~%/$?=&:-]{0,160}$/;
export const cleanRobots = (v) => String(v ?? "").replace(/\r/g, "").split("\n").map((l) => l.trim()).filter((l) => l && !l.startsWith("#")).filter((l) => ROBOTS_LINE.test(l)).slice(0, 60).join("\n");

export function normaliseSettings(raw = {}) {
  const r = raw && typeof raw === "object" ? raw : {};
  const bool = (v, d) => (typeof v === "boolean" ? v : d);
  const tpl = String(r.titleTemplate ?? DEFAULTS.titleTemplate);
  const bots = {};
  for (const b of AI_BOTS) { const v = r.geo?.bots?.[b]; if (v === "allow" || v === "block") bots[b] = v; }
  const image = String(r.social?.image ?? "").replace(/^\/media\//, "");
  const code = (v) => { const t = String(v ?? "").trim(); const m = t.match(/content=["']([^"']+)["']/); const c = m ? m[1] : t; return /^[A-Za-z0-9_-]{8,100}$/.test(c) ? c : ""; };   // le code seul, ou la balise collée en entier
  const profiles = [...new Set((Array.isArray(r.social?.profiles) ? r.social.profiles : String(r.social?.profiles ?? "").split(/[\s,]+/)).map((u) => String(u).trim()).filter((u) => PROFILE_RE.test(u)))].slice(0, 8);
  return {
    titleTemplate: TEMPLATE_RE.test(tpl) && tpl.includes("%title%") ? tpl : DEFAULTS.titleTemplate,
    sep: ["—", "–", "-", "|", "·", "•", "»", ":"].includes(r.sep) ? r.sep : DEFAULTS.sep,
    homeTitle: oneLine(r.homeTitle, 120), homeDescription: oneLine(r.homeDescription, 300),
    noindex: { tags: bool(r.noindex?.tags, false), archives: bool(r.noindex?.archives, false), series: bool(r.noindex?.series, false), search: true },
    social: { profiles, image: /^[a-z0-9][a-z0-9._-]{0,100}\.(png|jpg|webp|gif)$/.test(image) ? image : "", twitter: /^@?[A-Za-z0-9_]{1,15}$/.test(String(r.social?.twitter ?? "")) ? String(r.social.twitter).replace(/^@?/, "@") : "" },
    indexnow: { enabled: bool(r.indexnow?.enabled, true) },
    verify: { google: code(r.verify?.google), bing: code(r.verify?.bing), yandex: code(r.verify?.yandex), pinterest: code(r.verify?.pinterest) },
    schema: { faq: bool(r.schema?.faq, false), defaultType: SCHEMA_TYPES[r.schema?.defaultType] ? r.schema.defaultType : "BlogPosting" },
    geo: { llmsTxt: bool(r.geo?.llmsTxt, true), llmsFull: bool(r.geo?.llmsFull, true), markdown: bool(r.geo?.markdown, true), intro: oneLine(r.geo?.intro, 600), bots },
    robotsExtra: cleanRobots(r.robotsExtra),
  };
}
export const getSeo = () => normaliseSettings(readJson("seo.json", {}));
export const saveSeo = (v) => { const s = normaliseSettings(v); writeJson("seo.json", s); return s; };

// ---------- Champs SEO d'un contenu (front matter « seo_* ») ----------
const canonicalOf = (v) => { const s = String(v ?? "").trim(); return /^(https?:\/\/[A-Za-z0-9.-]+(:\d+)?(\/[A-Za-z0-9._~%/?=&+:@,-]*)?|\/[A-Za-z0-9._~%/?=&+:@,-]*)$/.test(s) && s.length <= 300 ? s : ""; };
const imageOf = (v) => { const n = String(v ?? "").replace(/^\/media\//, ""); return /^[a-z0-9][a-z0-9._-]{0,100}\.(png|jpg|webp|gif)$/.test(n) ? n : ""; };
export const emptySeo = () => ({ title: "", description: "", keyword: "", canonical: "", noindex: false, nofollow: false, image: "", type: "", keywords: "", ogTitle: "", ogDescription: "" });
// Accepte un objet { title, … } ou les champs plats d'un formulaire (seo_title, …)
// Requêtes secondaires : jusqu'à 4, séparées par des virgules, sans doublon ni la requête principale
const keywordsOf = (v, main = "") => { const seen = new Set(String(main).toLowerCase().trim() ? [String(main).toLowerCase().trim()] : []); return String(v ?? "").split(/[,;\n]/).map((k) => oneLine(k, 60)).filter((k) => k && !seen.has(k.toLowerCase()) && seen.add(k.toLowerCase())).slice(0, 4).join(", "); };
export function cleanSeo(d = {}) {
  const src = d.seo && typeof d.seo === "object" ? d.seo : { title: d.seo_title, description: d.seo_description, keyword: d.seo_keyword, canonical: d.seo_canonical, noindex: d.seo_noindex, nofollow: d.seo_nofollow, image: d.seo_image, type: d.seo_type, keywords: d.seo_keywords, ogTitle: d.seo_og_title, ogDescription: d.seo_og_description };
  const on = (v) => v === true || v === "1" || v === "true";
  return { title: oneLine(src.title, 120), description: oneLine(src.description, 300), keyword: oneLine(src.keyword, 80), canonical: canonicalOf(src.canonical), noindex: on(src.noindex), nofollow: on(src.nofollow), image: imageOf(src.image), type: SCHEMA_TYPES[src.type] ? src.type : "", keywords: keywordsOf(src.keywords, oneLine(src.keyword, 80)), ogTitle: oneLine(src.ogTitle, 120), ogDescription: oneLine(src.ogDescription, 300) };
}
// Lecture du front matter (objet meta brut du parseur de content.mjs)
export const seoFromMeta = (m = {}) => cleanSeo({ seo: { title: m.seo_title, description: m.seo_description, keyword: m.seo_keyword, canonical: m.seo_canonical, noindex: m.seo_noindex, nofollow: m.seo_nofollow, image: m.seo_image, type: m.seo_type, keywords: m.seo_keywords, ogTitle: m.seo_og_title, ogDescription: m.seo_og_description } });
// Lignes de front matter à écrire (rien si vide)
export function seoHead(seo) {
  const s = cleanSeo({ seo: seo || {} }), out = [];
  if (s.title) out.push(`seo_title: ${s.title}`);
  if (s.description) out.push(`seo_description: ${s.description}`);
  if (s.keyword) out.push(`seo_keyword: ${s.keyword}`);
  if (s.canonical) out.push(`seo_canonical: ${s.canonical}`);
  if (s.noindex) out.push("seo_noindex: true");
  if (s.nofollow) out.push("seo_nofollow: true");
  if (s.image) out.push(`seo_image: ${s.image}`);
  if (s.type) out.push(`seo_type: ${s.type}`);
  if (s.keywords) out.push(`seo_keywords: ${s.keywords}`);
  if (s.ogTitle) out.push(`seo_og_title: ${s.ogTitle}`);
  if (s.ogDescription) out.push(`seo_og_description: ${s.ogDescription}`);
  return out;
}

// ---------- Métadonnées finales d'un contenu ----------
const fill = (tpl, vars) => tpl.replace(/%(title|site|sep)%/g, (_, k) => vars[k]).replace(/\s{2,}/g, " ").trim();
// Titre de l'onglet : titre SEO s'il existe (les variables %title% %site% %sep% y sont acceptées), sinon le modèle du site
export const seoTitle = (it, cfg, siteTitle) => fill(it.seo?.title || cfg.titleTemplate, { title: it.title, site: siteTitle, sep: cfg.sep });
export const metaDescription = (it, site) => it.seo?.description || it.description || it.excerpt || site.description;
export function resolveMeta(it, cfg, site) {
  const s = it.seo || emptySeo();
  return { title: seoTitle(it, cfg, site.title), shortTitle: s.title ? fill(s.title, { title: it.title, site: site.title, sep: cfg.sep }) : it.title, description: metaDescription(it, site), canonical: s.canonical, noindex: s.noindex, nofollow: s.nofollow, image: s.image || "", type: s.type || cfg.schema.defaultType, ogTitle: s.ogTitle, ogDescription: s.ogDescription };
}
// Questions-réponses d'un article : un titre se terminant par « ? » suivi de son premier paragraphe (pour le balisage FAQPage)
export function faqOf(body) {
  const out = [], lines = String(body || "").replace(/\r/g, "").split("\n");
  for (let i = 0; i < lines.length && out.length < 10; i++) {
    const h = lines[i].match(/^#{2,4}\s+(.+?\?)\s*$/);
    if (!h) continue;
    const para = [];
    for (let j = i + 1; j < lines.length; j++) { const l = lines[j]; if (/^#{1,6}\s/.test(l)) break; if (!l.trim()) { if (para.length) break; continue; } if (/^(```|~~~|:::|\|)/.test(l.trim())) break; para.push(l); }
    const a = plainText(para.join(" ")).slice(0, 600);
    if (a.length >= 20) out.push({ q: plainText(h[1]).slice(0, 200), a });
  }
  return out;
}

// ---------- Analyse (type Yoast / Rank Math) ----------
const norm = (s) => String(s ?? "").toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/[’']/g, " ").replace(/[^\p{L}\p{N}\s-]/gu, " ").replace(/\s+/g, " ").trim();
const kwRe = (kw) => { const words = norm(kw).split(" ").filter(Boolean).map((w) => w.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")); return words.length ? new RegExp(`(?<![\\p{L}\\p{N}])${words.map((w) => `${w}(?:s|x)?`).join("[\\s-]+")}(?![\\p{L}\\p{N}])`, "gu") : null; };
const countKw = (text, re) => (re ? (norm(text).match(re) || []).length : 0);
const TRANSITIONS = ["en effet", "par exemple", "cependant", "donc", "ainsi", "car", "mais", "or", "pourtant", "enfin", "d'abord", "ensuite", "puis", "de plus", "en outre", "par ailleurs", "en revanche", "toutefois", "néanmoins", "c'est pourquoi", "par conséquent", "en conclusion", "en résumé", "notamment", "parce que", "afin de", "lorsque", "tandis que", "alors que", "d'ailleurs", "finalement", "premièrement", "deuxièmement", "sinon", "autrement dit", "bref", "pour finir", "avant tout", "en particulier", "du coup", "however", "therefore", "for example", "moreover", "because", "finally", "then", "first", "second", "in addition", "although", "thus", "but", "so that", "for instance", "in conclusion", "also"].map(norm);
const hasTransition = (s) => { const n = ` ${norm(s)} `; return TRANSITIONS.some((t) => n.includes(` ${t} `)); };
// Retire les blocs de code clôturés (``` ou ~~~), ligne par ligne : une expression régulière sur « tout jusqu'à la clôture » est quadratique sur un texte hostile
// (200 000 accents graves : 7 s de blocage). Un bloc jamais refermé va jusqu'à la fin, comme en CommonMark.
export function stripFences(body) {
  const out = []; let fence = "";
  for (const line of String(body || "").replace(/\r/g, "").split("\n")) {
    if (fence) { const m = line.match(/^ {0,3}(`{3,}|~{3,})[ \t]*$/); if (m && m[1][0] === fence[0] && m[1].length >= fence.length) fence = ""; continue; }
    const o = line.match(/^ {0,3}(`{3,}|~{3,})/); if (o) { fence = o[1]; continue; }
    out.push(line);
  }
  return out.join("\n");
}
const prose = (body) => stripFences(body).replace(/<!--more-->/g, "");
export function textStats(body) {
  const p = prose(body), text = plainText(p), words = text ? text.split(" ").length : 0;
  const headings = [...p.matchAll(/^(#{2,6})\s+(.+?)\s*#*\s*$/gm)].map((m) => ({ level: m[1].length, text: plainText(m[2]) }));
  const paras = p.split(/\n\s*\n/).map((x) => x.trim()).filter((x) => x && !/^(#|!\[|>|\||:::|<!--|[-*+] |\d+\. )/.test(x));
  const sentences = paras.flatMap((x) => plainText(x).split(/(?<=[.!?…])\s+(?=[A-ZÀ-ÖØ-ÞŒ0-9«"“(])/u).map((s) => s.trim()).filter((s) => s.split(" ").length >= 2));
  const images = [...p.matchAll(/!\[([^\]]*)\]\(([^)\s]+)/g)].map((m) => ({ alt: m[1].trim(), src: m[2] }));
  const links = [...p.matchAll(/(?<!!)\[([^\]]*)\]\(([^)\s]+)/g)].map((m) => ({ text: m[1], href: m[2] }));
  const external = links.filter((l) => /^https?:\/\//i.test(l.href)), internal = links.filter((l) => !/^https?:\/\//i.test(l.href) && !/^(mailto:|tel:|#)/.test(l.href));
  return { text, words, headings, paras, sentences, images, links, external, internal, lists: /^\s*([-*+]|\d+\.)\s/m.test(p), tables: /^\s*\|.+\|\s*$/m.test(p) };
}
// Syllabes (approximation par groupes de voyelles, « e » muet final retiré) : suffisant pour un indice de lisibilité, pas pour de la phonétique
const syllables = (w) => { const t = norm(w).replace(/[^a-z]/g, ""); if (!t) return 0; let n = (t.match(/[aeiouy]+/g) || []).length; if (n > 1 && /(e|es|ent)$/.test(t) && !/[aeiouy](e|es)$/.test(t)) n--; return Math.max(1, n); };
// Indice de facilité de lecture : Kandel & Moles pour le français, Flesch pour l'anglais (0 à 100, plus haut = plus facile)
export function fleschScore(sentences, lang = "fr") {
  const words = sentences.flatMap((x) => x.split(" ")).filter((w) => /\p{L}/u.test(w));
  if (sentences.length < 3 || words.length < 30) return null;
  const asl = words.length / sentences.length, asw = words.reduce((a, w) => a + syllables(w), 0) / words.length;
  const v = lang === "fr" ? 207 - 1.015 * asl - 73.6 * asw : 206.835 - 1.015 * asl - 84.6 * asw;
  return Math.max(0, Math.min(100, Math.round(v)));
}
const POWER = ["guide", "complet", "meilleur", "meilleurs", "simple", "facile", "gratuit", "essentiel", "ultime", "pratique", "astuces", "conseils", "secret", "rapide", "exemple", "définitif", "efficace", "sécurisé", "pas à pas", "checklist", "erreurs", "comparatif", "best", "ultimate", "easy", "free", "complete", "tips", "step by step"];
// Contenus qui parlent du même sujet et que ce texte ne cite pas encore : mots de leur titre ou leur requête présents dans ce texte, en excluant les liens existants
export function linkSuggestions(it, others = [], max = 5) {
  const body = prose(it.body), text = ` ${norm(plainText(body))} `, linked = new Set([...body.matchAll(/\]\(\/?([a-z0-9][a-z0-9-]*)\/?[)#?\s]/g)].map((m) => m[1]));
  const STOP = new Set(["avec", "dans", "pour", "plus", "comment", "quoi", "sans", "sous", "vers", "entre", "cette", "votre", "notre", "leur", "guide", "article", "blog"]);
  return others.filter((o) => o.slug && o.slug !== it.slug && !linked.has(o.slug)).map((o) => {
    const kw = o.keyword ? norm(o.keyword) : "", words = [...new Set(norm(o.title).split(" ").filter((w) => w.length >= 5 && !STOP.has(w)))];
    const hit = words.filter((w) => text.includes(` ${w}`)).length;
    return { slug: o.slug, title: o.title, score: (kw && text.includes(` ${kw} `) ? 3 : 0) + hit };
  }).filter((x) => x.score >= 2).sort((a, b) => b.score - a.score).slice(0, max).map(({ slug, title }) => ({ slug, title }));
}
// Contenus sans aucun lien interne entrant venant d'un autre contenu publié (Rank Math les appelle « pages orphelines »)
export function orphans(items) {
  const slugs = new Set(items.map((i) => i.slug)), inbound = new Map(items.map((i) => [i.slug, 0]));
  for (const it of items) { const seen = new Set(); for (const m of prose(it.body).matchAll(/(?<!!)\[[^\]\n]{0,200}\]\(\/?([a-z0-9][a-z0-9-]*)\/?(?:[)#?\s])/g)) if (m[1] !== it.slug && slugs.has(m[1]) && !seen.has(m[1])) { seen.add(m[1]); inbound.set(m[1], inbound.get(m[1]) + 1); } }
  return items.filter((i) => !inbound.get(i.slug));
}
const C = (group, id, level, text) => ({ group, id, level, text });   // level : good | ok | bad | info
// Poids des vérifications dans la note d'un groupe. Défaut : toutes égales. Voir overallScore().
export const WEIGHTS = {};
// TODO(human) : définissez comment les vérifications se combinent en une note de 0 à 100.
// Entrée : la liste des vérifications d'un groupe ({ id, level: good | ok | bad | info }) ; « info » n'est jamais comptée.
// Défaut ci-dessous : bon = 1, moyen = 0,5, mauvais = 0, poids WEIGHTS[id] ou 1. Pistes : pondérer plus fort le mot-clé dans le titre
// et la méta description, plafonner la note quand une vérification « bad » critique échoue, arrondir par paliers de 5…
export function overallScore(checks) {
  const scored = checks.filter((c) => c.level !== "info");
  if (!scored.length) return 0;
  const w = (c) => WEIGHTS[c.id] ?? 1, value = { good: 1, ok: 0.5, bad: 0 };
  return Math.round((100 * scored.reduce((a, c) => a + w(c) * value[c.level], 0)) / scored.reduce((a, c) => a + w(c), 0));
}
export const scoreLevel = (n) => (n >= 75 ? "good" : n >= 45 ? "ok" : "bad");

// it : { slug, kind, title, description, excerpt, body, seo, image, date, checked, changes } ; ctx : { cfg, site, others: [{ slug, title, metaTitle, description, keyword }], media: { <fichier>: { alt } } }
export function analyse(it, { cfg = getSeo(), site = { title: "", description: "" }, others = [] } = {}) {
  const s = it.seo || emptySeo(), m = resolveMeta({ ...it, seo: s }, cfg, site), st = textStats(it.body), kw0 = s.keyword.trim(), re = kw0 ? kwRe(kw0) : null, kw = re ? kw0 : "", out = [];   // « C++ » ou « ! » se réduisent à rien une fois normalisés : traités comme une requête absente
  const post = it.kind !== "page", desc = m.description, own = Boolean(s.description || it.description);
  // --- Référencement ---
  if (!kw) out.push(C("seo", "kw-none", "info", "Aucune requête principale : saisissez le mot ou l'expression que les lecteurs tapent dans Google pour activer l'analyse complète."));
  if (kw) {
    const t = norm(m.shortTitle), at = re ? t.search(new RegExp(re.source, "u")) : -1;
    out.push(at < 0 ? C("seo", "kw-title", "bad", "La requête principale est absente du titre.") : at <= Math.max(10, t.length / 3) ? C("seo", "kw-title", "good", "La requête principale est au début du titre.") : C("seo", "kw-title", "ok", "La requête principale est dans le titre, mais pas au début : le début pèse plus."));
    out.push(countKw(desc, re) ? C("seo", "kw-desc", "good", "La requête principale figure dans la méta description.") : C("seo", "kw-desc", "bad", "La requête principale est absente de la méta description."));
    const slugWords = norm(kw).replace(/-/g, " ").split(" ").filter(Boolean), slugN = norm(String(it.slug || "").replace(/-/g, " "));
    out.push(slugWords.every((w) => slugN.includes(w.replace(/(s|x)$/, ""))) ? C("seo", "kw-slug", "good", "L'adresse (slug) contient la requête principale.") : C("seo", "kw-slug", "ok", "L'adresse ne contient pas la requête principale (à ne changer que sur un contenu non publié : modifier une adresse en ligne exige une redirection)."));
    const first = st.paras[0] ? plainText(st.paras[0]) : "";
    out.push(countKw(first, re) ? C("seo", "kw-intro", "good", "La requête principale figure dans le premier paragraphe.") : C("seo", "kw-intro", "bad", "La requête principale est absente du premier paragraphe."));
    out.push(st.headings.some((h) => countKw(h.text, re)) ? C("seo", "kw-heading", "good", "La requête principale figure dans un sous-titre.") : C("seo", "kw-heading", st.headings.length ? "bad" : "ok", "La requête principale est absente des sous-titres."));
    const n = countKw(st.text, re), dens = st.words ? (n * (norm(kw).split(" ").length) * 100) / st.words : 0, d = dens.toFixed(1).replace(".", ",");
    out.push(!n ? C("seo", "kw-density", "bad", "La requête principale n'apparaît pas dans le texte.") : dens < 0.4 ? C("seo", "kw-density", "ok", `Densité de ${d} % (${n} fois) : un peu faible, visez 0,5 à 2,5 %.`) : dens <= 2.5 ? C("seo", "kw-density", "good", `Densité de ${d} % (${n} fois) : bien dosée.`) : dens <= 3.5 ? C("seo", "kw-density", "ok", `Densité de ${d} % (${n} fois) : élevée, variez le vocabulaire.`) : C("seo", "kw-density", "bad", `Densité de ${d} % (${n} fois) : sur-optimisation probable, le texte paraît forcé.`));
    if (st.images.length) out.push(st.images.some((i) => countKw(i.alt, re)) ? C("seo", "kw-alt", "good", "Une image a un texte alternatif contenant la requête principale.") : C("seo", "kw-alt", "ok", "Aucun texte alternatif d'image ne contient la requête principale."));
    const dup = others.find((o) => o.slug !== it.slug && o.keyword && norm(o.keyword) === norm(kw));
    out.push(dup ? C("seo", "kw-unique", "bad", `Cette requête principale est déjà celle de « ${dup.title} » : les deux contenus se feront concurrence (cannibalisation).`) : C("seo", "kw-unique", "good", "Cette requête principale n'est utilisée par aucun autre contenu."));
  }
  if (kw) {
    const nw = norm(kw).split(" ").length;
    if (nw > 4) out.push(C("seo", "kw-length", "ok", `Requête principale de ${nw} mots : plus elle est longue, moins elle est tapée. Visez 1 à 4 mots.`));
    for (const k2 of s.keywords.split(",").map((x) => x.trim()).filter(Boolean)) {
      const r2 = kwRe(k2); if (!r2) continue;
      const inText = countKw(st.text, r2), inHead = st.headings.some((h) => countKw(h.text, r2)), inMeta = countKw(m.shortTitle, r2) || countKw(desc, r2);
      out.push(!inText ? C("seo", `kw2-${norm(k2).replace(/ /g, "-")}`, "bad", `La requête secondaire « ${k2} » n'apparaît pas dans le texte.`) : inHead || inMeta ? C("seo", `kw2-${norm(k2).replace(/ /g, "-")}`, "good", `La requête secondaire « ${k2} » est présente (${inText} fois)${inHead ? " et dans un sous-titre" : " et dans le titre ou la description"}.`) : C("seo", `kw2-${norm(k2).replace(/ /g, "-")}`, "ok", `La requête secondaire « ${k2} » est dans le texte mais ni dans un sous-titre ni dans le titre : placez-la dans l'un des deux.`));
    }
  }
  const tl = m.shortTitle.length;   // ce que l'auteur maîtrise : le nom du site ajouté par le modèle n'est pas compté
  out.push(tl < 30 ? C("seo", "title-len", "ok", `Titre court (${tl} caractères) : visez 30 à 60.`) : tl <= 60 ? C("seo", "title-len", "good", `Titre de ${tl} caractères : il s'affichera en entier.`) : tl <= 70 ? C("seo", "title-len", "ok", `Titre de ${tl} caractères : la fin risque d'être tronquée (60 conseillés, nom du site compris dans Google).`) : C("seo", "title-len", "bad", `Titre de ${tl} caractères : il sera tronqué dans Google.`));
  out.push(/\d/.test(m.shortTitle) ? C("seo", "title-number", "good", "Le titre contient un chiffre : les titres chiffrés attirent plus de clics.") : C("seo", "title-number", "info", "Un chiffre dans le titre (« 5 façons de… ») augmente souvent le taux de clic."));
  if (POWER.some((p) => ` ${norm(m.shortTitle)} `.includes(` ${norm(p)} `))) out.push(C("seo", "title-power", "good", "Le titre contient un mot qui donne envie de cliquer (guide, complet, simple…)."));
  const slugLen = String(it.slug || "").length;
  if (slugLen) out.push(slugLen > 75 ? C("seo", "url-len", "ok", `Adresse de ${slugLen} caractères : au-delà de 75, Google la tronque. Raccourcissez-la.`) : C("seo", "url-len", "good", "L'adresse est de longueur raisonnable."));
  out.push(!desc ? C("seo", "desc-len", "bad", "Aucune méta description.") : desc.length < 70 ? C("seo", "desc-len", "bad", `Méta description trop courte (${desc.length} caractères) : visez 120 à 160.`) : desc.length < 120 ? C("seo", "desc-len", "ok", `Méta description de ${desc.length} caractères : un peu courte (120 à 160).`) : desc.length <= 160 ? C("seo", "desc-len", "good", `Méta description de ${desc.length} caractères : longueur idéale.`) : desc.length <= 200 ? C("seo", "desc-len", "ok", `Méta description de ${desc.length} caractères : elle sera coupée vers 160.`) : C("seo", "desc-len", "bad", `Méta description de ${desc.length} caractères : trop longue, elle sera coupée.`));
  if (!own && desc) out.push(C("seo", "desc-auto", "ok", "La méta description est un extrait automatique : écrivez-en une qui donne envie de cliquer."));
  const dupT = others.find((o) => o.slug !== it.slug && norm(o.metaTitle) === norm(m.title)), dupD = own ? others.find((o) => o.slug !== it.slug && o.description && norm(o.description) === norm(desc)) : null;
  out.push(dupT ? C("seo", "title-unique", "bad", `Même titre que « ${dupT.title} » : chaque page doit avoir un titre unique.`) : C("seo", "title-unique", "good", "Le titre est unique sur le site."));
  if (dupD) out.push(C("seo", "desc-unique", "bad", `Même méta description que « ${dupD.title} ».`));
  const minW = post ? 300 : 150;
  out.push(st.words >= minW ? C("seo", "words", "good", `${st.words} mots : contenu suffisamment développé.`) : st.words >= minW / 2 ? C("seo", "words", "ok", `${st.words} mots : un peu court (${minW} conseillés au minimum).`) : C("seo", "words", "bad", `${st.words} mots : contenu trop mince pour se positionner.`));
  if (st.words > 300 && st.headings.length < 2) out.push(C("seo", "headings", "ok", "Ajoutez des sous-titres (##) : ils structurent le texte et alimentent les extraits enrichis."));
  out.push(st.internal.length ? C("seo", "links-int", "good", `${st.internal.length} lien(s) interne(s) : bon pour le maillage.`) : C("seo", "links-int", "ok", "Aucun lien interne : reliez ce contenu à d'autres pages du site."));
  out.push(st.external.length ? C("seo", "links-ext", "good", `${st.external.length} lien(s) sortant(s) vers d'autres sites.`) : C("seo", "links-ext", "info", "Aucun lien sortant : citer une source fiable renforce la crédibilité."));
  if (!st.images.length && !it.image) out.push(C("seo", "images", "ok", "Aucune image : une illustration améliore l'engagement et les partages."));
  const noAlt = st.images.filter((i) => !i.alt).length;
  if (st.images.length) out.push(noAlt ? C("seo", "img-alt", "bad", `${noAlt} image(s) sans texte alternatif.`) : C("seo", "img-alt", "good", "Toutes les images ont un texte alternatif."));
  out.push(s.image || it.image || cfg.social.image ? C("seo", "social", "good", "Une image de partage est définie (réseaux sociaux).") : C("seo", "social", "ok", "Pas d'image de partage : une carte générée sera utilisée."));
  if (s.noindex) out.push(C("seo", "noindex", "info", "Cette page est exclue de Google (noindex) et du plan du site."));
  if (s.canonical) out.push(C("seo", "canonical", "info", `Adresse canonique personnalisée : ${s.canonical}`));
  // --- Lisibilité ---
  const avg = st.sentences.length ? st.sentences.reduce((a, x) => a + x.split(" ").length, 0) / st.sentences.length : 0, long = st.sentences.filter((x) => x.split(" ").length > 25).length, longPct = st.sentences.length ? (long * 100) / st.sentences.length : 0;
  if (st.sentences.length >= 3) {
    out.push(avg <= 20 ? C("read", "sent-avg", "good", `Phrases de ${avg.toFixed(0)} mots en moyenne : faciles à lire.`) : avg <= 25 ? C("read", "sent-avg", "ok", `Phrases de ${avg.toFixed(0)} mots en moyenne : un peu longues (20 conseillés).`) : C("read", "sent-avg", "bad", `Phrases de ${avg.toFixed(0)} mots en moyenne : raccourcissez.`));
    out.push(longPct <= 25 ? C("read", "sent-long", "good", `${longPct.toFixed(0)} % de phrases de plus de 25 mots.`) : longPct <= 35 ? C("read", "sent-long", "ok", `${longPct.toFixed(0)} % de phrases de plus de 25 mots : coupez les plus longues.`) : C("read", "sent-long", "bad", `${longPct.toFixed(0)} % de phrases de plus de 25 mots : trop.`));
    const tr = st.sentences.filter(hasTransition).length, trPct = (tr * 100) / st.sentences.length;
    out.push(trPct >= 20 ? C("read", "transitions", "good", `${trPct.toFixed(0)} % des phrases utilisent un mot de liaison.`) : trPct >= 10 ? C("read", "transitions", "ok", `${trPct.toFixed(0)} % des phrases utilisent un mot de liaison : ajoutez-en (donc, car, en effet, par exemple…).`) : C("read", "transitions", "bad", `Seulement ${trPct.toFixed(0)} % des phrases utilisent un mot de liaison : le texte paraît haché.`));   // seuils adaptés aux textes techniques, riches en listes et en commandes
    let run = 1, maxRun = 1;
    for (let i = 1; i < st.sentences.length; i++) { const a = norm(st.sentences[i].split(" ")[0]), b = norm(st.sentences[i - 1].split(" ")[0]); run = a && a === b ? run + 1 : 1; maxRun = Math.max(maxRun, run); }
    const fl = fleschScore(st.sentences, site.lang || "fr");
    if (fl !== null) out.push(fl >= 50 ? C("read", "flesch", "good", `Indice de lisibilité de ${fl}/100 : texte facile à lire.`) : fl >= 30 ? C("read", "flesch", "ok", `Indice de lisibilité de ${fl}/100 : un peu dense (acceptable pour un sujet technique).`) : C("read", "flesch", "bad", `Indice de lisibilité de ${fl}/100 : texte difficile, préférez des mots et des phrases plus courts.`));
    out.push(maxRun >= 3 ? C("read", "starts", "ok", `${maxRun} phrases de suite commencent par le même mot : variez les débuts.`) : C("read", "starts", "good", "Les débuts de phrase sont variés."));
  }
  const bigPara = st.paras.filter((x) => plainText(x).split(" ").length > 150).length;
  if (st.paras.length) out.push(bigPara ? C("read", "para-len", "ok", `${bigPara} paragraphe(s) de plus de 150 mots : aérez le texte.`) : C("read", "para-len", "good", "Les paragraphes sont de longueur raisonnable."));
  if (st.words > 300) {
    const blocks = prose(it.body).split(/^#{2,6}\s+.*$/m).map((b) => plainText(b).split(" ").filter(Boolean).length), worst = Math.max(...blocks);
    out.push(worst <= 300 ? C("read", "sections", "good", "Un sous-titre revient au moins tous les 300 mots.") : C("read", "sections", worst > 450 ? "bad" : "ok", `Une section de ${worst} mots n'a aucun sous-titre : découpez-la.`));
  }
  if (st.words > 0 && st.words < 50) out.push(C("read", "too-short", "info", "Texte trop court pour mesurer la lisibilité."));
  // --- Moteurs IA (GEO) ---
  const first = st.paras[0] ? plainText(st.paras[0]) : "";
  out.push(first.length >= 60 && first.length <= 400 ? C("geo", "geo-intro", "good", "Le début du texte répond directement au sujet : les assistants IA citent volontiers ces passages.") : C("geo", "geo-intro", "ok", "Ouvrez par un paragraphe de 1 à 3 phrases qui répond au sujet : c'est le passage le plus souvent repris par les IA."));
  out.push(st.headings.some((h) => /\?\s*$/.test(h.text)) ? C("geo", "geo-questions", "good", "Des sous-titres posés en questions : format idéal pour les réponses des IA.") : C("geo", "geo-questions", "ok", "Aucun sous-titre en forme de question (« Comment… ? », « Pourquoi… ? ») : ils correspondent aux requêtes posées aux assistants."));
  out.push(st.lists || st.tables ? C("geo", "geo-structure", "good", "Listes ou tableaux présents : contenu facile à extraire.") : C("geo", "geo-structure", "ok", "Aucune liste ni tableau : les contenus structurés sont plus faciles à citer."));
  out.push(st.external.length ? C("geo", "geo-sources", "good", "Des sources externes sont citées.") : C("geo", "geo-sources", "ok", "Citez au moins une source : les moteurs IA privilégient les contenus qui s'appuient sur des références."));
  const fresh = post && (it.checked || it.changes?.length || it.date), age = fresh ? (Date.now() - new Date((it.changes?.at?.(-1)?.[0]) || it.checked || it.date).getTime()) / 86400000 : 0;
  if (post) out.push(age <= 365 ? C("geo", "geo-fresh", "good", "Contenu daté ou mis à jour il y a moins d'un an.") : C("geo", "geo-fresh", "ok", "Contenu ancien : une mise à jour (note de mise à jour, date de vérification) signale sa fraîcheur."));
  out.push(own ? C("geo", "geo-desc", "good", "Une description est écrite à la main : elle est reprise dans llms.txt.") : C("geo", "geo-desc", "ok", "Pas de description écrite : llms.txt et les aperçus IA utiliseront un extrait automatique."));
  if (post && cfg.schema.faq) { const f = faqOf(it.body).length; out.push(f >= 2 ? C("geo", "geo-faq", "good", `${f} question(s) détectée(s) : le balisage FAQPage est ajouté.`) : C("geo", "geo-faq", "info", "Le balisage FAQPage est activé : il faut au moins 2 sous-titres en question suivis d'une réponse.")); }
  const by = (g) => out.filter((c) => c.group === g);
  const score = { seo: overallScore(by("seo")), read: overallScore(by("read")), geo: overallScore(by("geo")) };
  return { checks: out, suggestions: linkSuggestions(it, others), score, level: { seo: scoreLevel(score.seo), read: scoreLevel(score.read), geo: scoreLevel(score.geo) } };
}

// ---------- Redirections ----------
export const CODES = { 301: "301 — Déplacée définitivement", 302: "302 — Déplacée temporairement", 307: "307 — Temporaire (méthode conservée)", 308: "308 — Définitive (méthode conservée)", 410: "410 — Supprimée (Gone)" };
// Début d'adresse que l'application ou le serveur gère déjà : jamais redirigeable (sinon on couperait l'administration, les médias ou l'API)
const PROTECTED = new Set(["admin", "api", "media", "plugins", "relecture", "og", "themes", "assets", ".well-known", "robots.txt", "sitemap.xml", "llms.txt", "llms-full.txt", "feed.xml", "feed.json", "comments.xml", "search.json", "sw.js", "favicon.ico", "favicon.svg"]);
const FROM_RE = /^\/[A-Za-z0-9._~%-]+(\/[A-Za-z0-9._~%-]+)*\/?$/, TO_RE = /^(\/(?!\/)[A-Za-z0-9._~%/?=&+:@,-]*|https?:\/\/[A-Za-z0-9.-]+(:\d+)?(\/[A-Za-z0-9._~%/?=&+:@,-]*)?)$/;
export const normFrom = (v) => { const s = String(v ?? "").trim().replace(/^https?:\/\/[^/]+/i, ""); return s.startsWith("/") ? s : `/${s}`; };
// Validation d'une règle : renvoie la règle normalisée ou lève une erreur lisible. existing : adresses réelles (pages, articles) à ne jamais écraser.
export function checkRule(r, { existing = new Set() } = {}) {
  const code = Number(r.code) || 301, kind = r.kind === "prefix" ? "prefix" : "exact", from0 = normFrom(r.from);
  if (!CODES[code]) throw new Error("Code de redirection inconnu.");
  if (!FROM_RE.test(from0) || from0.length > 200 || from0.includes("..") || from0 === "/") throw new Error("Adresse d'origine invalide : un chemin comme /ancien-article/ (lettres, chiffres, - _ . ~ et /).");
  const bare = from0.replace(/\/$/, ""), from = kind === "prefix" ? `${bare}/` : /\.[a-z0-9]{1,5}$/i.test(bare) ? bare : `${bare}/`;
  if (PROTECTED.has(from.split("/")[1])) throw new Error(`« ${from.split("/")[1]} » est réservé au fonctionnement du site.`);
  if (kind === "prefix" && [...existing].some((p) => p.startsWith(from))) throw new Error(`Au moins une page existante commence par ${from} : une redirection par préfixe la rendrait inaccessible.`);
  if (kind === "exact" && existing.has(from)) throw new Error(`${from} est une page existante : la rediriger la rendrait inaccessible. Supprimez-la ou changez son adresse d'abord.`);
  let to = "";
  if (code !== 410) {
    to = String(r.to ?? "").trim();
    if (!TO_RE.test(to) || to.length > 300) throw new Error("Destination invalide : un chemin (/nouvel-article/) ou une adresse https://… sans espace ni caractère spécial.");
    if (to === from || to === from0) throw new Error("L'origine et la destination sont identiques.");
  }
  return { from, to, code, kind, note: oneLine(r.note, 120), created: /^\d{4}-\d{2}-\d{2}$/.test(r.created || "") ? r.created : new Date().toISOString().slice(0, 10) };
}
export const getRules = () => (readJson("seo-redirects.json", {}).list || []).filter((r) => r && typeof r.from === "string");
export const saveRules = (list) => writeJson("seo-redirects.json", { list: list.slice(0, 5000) });
// Chaînes et boucles : A → B → C. Renvoie la première boucle trouvée (liste d'adresses) ou null ; chains = règles dont la cible est elle-même redirigée.
export function analyseChains(rules) {
  const map = new Map(rules.filter((r) => r.kind === "exact" && r.code !== 410 && r.to.startsWith("/")).map((r) => [r.from, r.to]));
  const loops = [], chains = [];
  for (const [from] of map) {
    const seen = [from]; let cur = map.get(from);
    while (cur && map.has(cur) && !seen.includes(cur) && seen.length < 12) { seen.push(cur); cur = map.get(cur); }
    if (cur && seen.includes(cur)) { if (!loops.some((l) => l.includes(from))) loops.push([...seen, cur]); } else if (seen.length > 1) chains.push([...seen, cur]);
  }
  return { loops, chains };
}
// ---------- Moniteur 404 ----------
// Source : data/stats.json, écrit par scripts/stats.mjs (agrégation du journal nginx : chemin → nombre de 404 par jour, sans IP). Rien n'est enregistré par le serveur web lui-même.
// Adresses typiques des robots qui sondent un site (WordPress, PHP, fichiers de configuration…) : classées à part, jamais proposées en redirection.
const PROBE_RE = /(\.(php\d?|aspx?|jsp|cgi|env|git|svn|sql|bak|old|ini|log|zip|tar|gz|rar|7z|yml|yaml|conf)$)|wp-(admin|content|includes|login|json)|xmlrpc|phpmyadmin|cgi-bin|\.\.|\/\.(?!well-known)|\/(vendor|node_modules|backup|config|setup|install)\//i;
export const isProbe = (path) => PROBE_RE.test(String(path));
const bigrams = (t) => { const x = ` ${t} `, out = new Map(); for (let i = 0; i < x.length - 1; i++) { const g = x.slice(i, i + 2); out.set(g, (out.get(g) || 0) + 1); } return out; };
// Coefficient de Dice sur les paires de lettres : 1 = identique, 0 = rien en commun
const dice = (a, b) => { if (!a || !b) return 0; if (a === b) return 1; const A = bigrams(a), B = bigrams(b); let hit = 0; for (const [g, n] of A) hit += Math.min(n, B.get(g) || 0); return (2 * hit) / (a.length + 1 + b.length + 1); };
const lastSeg = (p) => norm(String(p).split("?")[0].split("/").filter(Boolean).pop() || "").replace(/\.[a-z0-9]{1,5}$/, "");
// Contenu existant le plus proche d'une adresse introuvable (même dernier segment d'adresse, accents, casse ou faute de frappe près) ; null sous le seuil
export function closestPath(path, existing, min = 0.6) {
  const want = lastSeg(path); if (!want) return null;
  let best = null, bestScore = 0;
  for (const e of existing) { const sc = dice(want, lastSeg(e)); if (sc > bestScore) { bestScore = sc; best = e; } }
  return best && bestScore >= min ? { path: best, score: Math.round(bestScore * 100) / 100 } : null;
}
export const getIgnored404 = () => (Array.isArray(readJson("seo-404.json", {}).ignored) ? readJson("seo-404.json", {}).ignored.filter((x) => typeof x === "string").slice(0, 500) : []);
export const saveIgnored404 = (list) => writeJson("seo-404.json", { ignored: [...new Set(list.map((x) => String(x).slice(0, 120)))].slice(0, 500) });
// stats : contenu de stats.json ; rules : règles de redirection effectives ; existing : adresses des contenus publiés ; days : fenêtre en jours
export function monitor404(stats, { rules = [], existing = [], ignored = [], days = 30, now = Date.now() } = {}) {
  const since = new Date(now - days * 86400_000).toISOString().slice(0, 10), agg = new Map(), ign = new Set(ignored);
  for (const [day, d] of Object.entries(stats?.days || {})) {
    if (day < since) continue;
    for (const [path, n] of Object.entries(d?.nf || {})) { const k = String(path).slice(0, 120), cur = agg.get(k) || { path: k, hits: 0, last: "", first: day }; cur.hits += Number(n) || 0; if (day > cur.last) cur.last = day; if (day < cur.first) cur.first = day; agg.set(k, cur); }
  }
  const covered = (path) => rules.find((r) => (r.kind === "exact" && (r.from === path || r.from === `${path}/` || r.from.replace(/\/$/, "") === path.replace(/\/$/, ""))) || (r.kind === "prefix" && path.startsWith(r.from)));
  return [...agg.values()].map((x) => { const rule = covered(x.path), probe = isProbe(x.path); return { ...x, probe, ignored: ign.has(x.path), rule: rule ? { code: rule.code, to: rule.to } : null, suggestion: probe || rule ? null : closestPath(x.path, existing) }; }).sort((a, b) => b.hits - a.hits);
}
// Règles anciennes : « Réglages → Redirections » (site.json) et import WordPress (config/redirects.json), lisibles ici sans les déplacer
export function legacyRules(site) {
  const out = [];
  for (const r of site?.redirects || []) { try { out.push({ ...checkRule({ from: r.from, to: r.to }), source: "reglages" }); } catch { /* ligne ignorée */ } }
  const wp = readJson("redirects.json", {});
  for (const [from, to] of Object.entries(wp).slice(0, 5000)) { try { out.push({ ...checkRule({ from, to }), source: "wordpress" }); } catch { /* ligne ignorée */ } }
  return out;
}
// Règles effectives : celles du plugin d'abord, puis les anciennes ; une adresse n'apparaît qu'une fois
export function allRules(site) {
  const seen = new Set(), out = [];
  for (const r of [...getRules().map((x) => ({ ...x, source: "seo" })), ...legacyRules(site)]) { const k = `${r.kind}:${r.from}`; if (!seen.has(k)) { seen.add(k); out.push(r); } }
  return out;
}
// Grammaire fermée : cette forme exacte est la seule que blog-redirects-apply accepte
const NGINX_FROM = /^\/[A-Za-z0-9._~/-]+$/;
export function renderNginx(rules) {
  const L = ["# Généré par l'administration (SEO & GEO → Redirections) : ne pas modifier à la main"];
  let n = 0;
  for (const r of rules) {
    if (n >= 4000) break;
    const forms = r.kind === "prefix" ? [`^~ ${r.from}`] : [`= ${r.from}`, ...(r.from.endsWith("/") && r.from.length > 1 ? [`= ${r.from.slice(0, -1)}`] : [])];
    if (!NGINX_FROM.test(r.from)) continue;
    const act = r.code === 410 ? "return 410;" : `return ${r.code} ${r.to};`;
    for (const f of forms) L.push(`location ${f} { ${act} }`);
    n++;
  }
  return `${L.join("\n")}\n`;
}
const reApache = (s) => s.replace(/[.+*?^${}()|[\]\\]/g, "\\$&");
// Hébergement mutualisé : mod_alias (RedirectMatch). Exact : l'adresse avec ou sans « / » final.
export function renderApache(rules) {
  const L = rules.filter((r) => NGINX_FROM.test(r.from)).slice(0, 4000).map((r) => {
    const pat = r.kind === "prefix" ? `^${reApache(r.from)}` : `^${reApache(r.from.replace(/\/$/, ""))}/?$`;
    return r.code === 410 ? `  RedirectMatch gone ${pat}` : `  RedirectMatch ${r.code} ${pat} ${r.to}`;
  });
  return L.length ? `<IfModule mod_alias.c>\n${L.join("\n")}\n</IfModule>\n` : "";
}
// Netlify / Cloudflare Pages : fichier _redirects
export const renderUnderscore = (rules) => rules.filter((r) => r.kind === "exact" && NGINX_FROM.test(r.from)).slice(0, 2000).map((r) => (r.code === 410 ? `${r.from} /404/ 410` : `${r.from} ${r.to} ${r.code}`)).join("\n") + "\n";
// CSV : from,to,code,kind,note (guillemets doublés)
// Une cellule qui commence par = + - @ (ou tabulation, retour chariot) serait exécutée comme formule par un tableur : on la neutralise avec une apostrophe
const csvCell = (v) => { let s = String(v ?? ""); if (/^[=+\-@\t\r]/.test(s)) s = `'${s}`; return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s; };
export const toCsv = (rules) => ["from,to,code,type,note", ...rules.map((r) => [r.from, r.to, r.code, r.kind, r.note].map(csvCell).join(","))].join("\n") + "\n";
export function parseCsv(text) {
  const rows = []; let cur = [], cell = "", q = false;
  const s = String(text).replace(/^﻿/, "").replace(/\r\n?/g, "\n");
  for (let i = 0; i < s.length; i++) {
    const c = s[i];
    if (q) { if (c === '"') { if (s[i + 1] === '"') { cell += '"'; i++; } else q = false; } else cell += c; }
    else if (c === '"') q = true; else if (c === ",") { cur.push(cell); cell = ""; } else if (c === "\n") { cur.push(cell); rows.push(cur); cur = []; cell = ""; } else cell += c;
  }
  if (cell || cur.length) { cur.push(cell); rows.push(cur); }
  return rows.filter((r) => r.some((x) => x.trim()));
}
