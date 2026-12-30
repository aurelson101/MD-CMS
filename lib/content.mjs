// Lecture / écriture des articles et pages (fichiers Markdown).
import { copyFileSync, readdirSync, readFileSync, writeFileSync, existsSync, unlinkSync, mkdirSync, renameSync } from "node:fs";
import { join } from "node:path";
import { ROOT, getSite } from "./config.mjs";
import { markdown, plainText, MORE_MARKER } from "./markdown.mjs";
import { allLanguages } from "./i18n.mjs";
import { seoFromMeta, seoHead, cleanSeo } from "./seo.mjs";

export const SLUG_RE = /^[a-z0-9]+(-[a-z0-9]+)*$/;
export const RESERVED = new Set(["admin", "api", "tags", "archives", "assets", "feed", "style", "favicon", "avatar", "robots", "new", "save", "page", "recherche", "media", "albums", "series", "relecture", "import", "search", "llms", "llms-full", "sitemap", "commencer", "glossaire", "programme-affiliation-amazon", "materiel-recommande", "boutique", "themes"]);
const dirOf = (kind) => join(ROOT, kind === "page" ? "pages" : "posts");

// Date du jour en France (AAAA-MM-JJ) : un article daté dans le futur est « programmé » et n'est publié qu'à cette date.
export const todayParis = () => new Date().toLocaleDateString("sv-SE", { timeZone: "Europe/Paris" });
// Heure courante en France (HH:MM). Un article daté d'aujourd'hui avec une heure ultérieure reste « programmé » jusqu'à cette heure.
export const timeParis = () => new Date().toLocaleTimeString("fr-FR", { timeZone: "Europe/Paris", hour: "2-digit", minute: "2-digit" }).replace("h", ":");
export const isFuture = (date, time) => (date || "") > todayParis() || ((date || "") === todayParis() && /^\d{2}:\d{2}$/.test(time || "") && time > timeParis());

// Image à la une : /media/<fichier> ou nom de fichier seul ; toute autre valeur est ignorée
export const coverName = (v) => { const n = String(v || "").replace(/^\/media\//, ""); return /^[a-z0-9][a-z0-9._-]{0,100}\.(png|jpg|webp|gif)$/.test(n) ? n : ""; };
// Premier paragraphe « rédigé » : on saute titres, images, citations, listes, tableaux, code et notes entièrement en italique
const leadText = (body) => {
  const p = body.split(/\n\s*\n/).map((x) => x.trim()).find((x) => x && !/^(#|!\[|>|```|~~~|\||:::|<!--|[-*+] |\d+\. )/.test(x) && !/^([*_]{1,2})[\s\S]+\1$/.test(x) && plainText(x).length >= 60);
  return p ? plainText(p) : "";
};
const focusOf = (v) => { const m = String(v || "").match(/^(\d{1,3}),\s*(\d{1,3})$/); return m && +m[1] <= 100 && +m[2] <= 100 ? `${+m[1]},${+m[2]}` : ""; };
// Blocs réutilisables (Réglages) : « === nom === » suivi du Markdown ; {{bloc:nom}} dans un article est remplacé au rendu (une seule passe, pas d'imbrication)
export const parseBlocks = (text) => {
  const out = {}, parts = String(text || "").replace(/\r\n/g, "\n").split(/^===\s*([a-z0-9-]{1,40})\s*===\s*$/m);
  for (let i = 1; i < parts.length; i += 2) out[parts[i]] = (parts[i + 1] || "").trim();
  return out;
};
export const expandBlocks = (body) => {
  const b = getSite().blocks;
  if (!b?.enabled || !body.includes("{{bloc:")) return body;
  const map = parseBlocks(b.text);
  return body.replace(/\{\{bloc:([a-z0-9-]{1,40})\}\}/g, (all, n) => (n in map ? map[n] : all));
};
// Journal des mises à jour visibles : [["AAAA-MM-JJ", "note"], …] (JSON sur une ligne), 10 entrées au plus
const changesOf = (v) => { try { const a = JSON.parse(v); return Array.isArray(a) ? a.filter((x) => Array.isArray(x) && /^\d{4}-\d{2}-\d{2}$/.test(x[0]) && typeof x[1] === "string").slice(-10).map((x) => [x[0], x[1].slice(0, 200)]) : []; } catch { return []; } };
export function parse(raw, slug, kind) {
  const m = raw.replace(/\r\n/g, "\n").match(/^---\n([\s\S]*?)\n---\n?([\s\S]*)$/);
  if (!m) throw new Error(`${slug}: front matter manquant`);
  const meta = {};
  for (const l of m[1].split("\n")) {
    const kv = l.match(/^(\w+):\s*(.*)$/);
    if (kv) meta[kv[1]] = kv[2].replace(/^(["'])(.*)\1$/, "$2");
  }
  if (!meta.title) throw new Error(`${slug}: title requis`);
  if (kind === "post" && !/^\d{4}-\d{2}-\d{2}$/.test(meta.date || "")) throw new Error(`${slug}: date AAAA-MM-JJ requise`);
  const tags = (meta.tags || "").replace(/^\[|\]$/g, "").split(",").map((t) => t.trim()).filter(Boolean);
  const body = m[2].replace(/^\n+/, "");
  const src = expandBlocks(body);
  const text = plainText(src);
  const cut = src.split(/^[ \t]*<!--more-->[ \t]*$/m);
  return {
    slug, kind, title: meta.title, date: meta.date || "", description: meta.description || "", seo: seoFromMeta(meta), tags,
    image: coverName(meta.image), order: Number(meta.order) || 99, draft: meta.draft === "true", comments: meta.comments !== "off", series: meta.series || "", focus: focusOf(meta.focus), checked: kind === "post" && /^\d{4}-\d{2}-\d{2}$/.test(meta.checked || "") ? meta.checked : "", autonews: kind === "post" && meta.newsletter === "auto", pinned: kind === "post" && meta.pinned === "true", start: kind === "post" ? Math.min(99, Math.max(0, parseInt(meta.start, 10) || 0)) : 0, changes: kind === "post" ? changesOf(meta.changes) : [],
    time: /^([01]\d|2[0-3]):[0-5]\d$/.test(meta.time || "") ? meta.time : "",
    scheduled: kind === "post" && isFuture(meta.date, /^([01]\d|2[0-3]):[0-5]\d$/.test(meta.time || "") ? meta.time : ""),
    minutes: Math.max(1, Math.round(text.split(" ").length / 200)), body, text,
    excerpt: ((t) => (t.length > 240 ? `${t.slice(0, 240).replace(/\s+\S*$/, "")}…` : t))(leadText(src) || text),
    teaserHtml: cut.length > 1 ? markdown(cut[0]) : "",
    html: markdown(src),
  };
}

export function listItems(kind, { drafts = false } = {}) {
  const dir = dirOf(kind);
  if (!existsSync(dir)) return [];
  const items = readdirSync(dir)
    .filter((f) => f.endsWith(".md") && SLUG_RE.test(f.slice(0, -3)))
    .map((f) => parse(readFileSync(join(dir, f), "utf8"), f.slice(0, -3), kind))
    .filter((p) => drafts || (!p.draft && !p.scheduled));
  return kind === "page" ? items.sort((a, b) => a.order - b.order) : items.sort((a, b) => b.date.localeCompare(a.date));
}

export function readItem(kind, slug) {
  if (!SLUG_RE.test(slug)) return null;
  const f = join(dirOf(kind), `${slug}.md`);
  return existsSync(f) ? parse(readFileSync(f, "utf8"), slug, kind) : null;
}

const oneLine = (s) => String(s ?? "").replace(/[\r\n]+/g, " ").trim();

export function saveItem(kind, d) {
  const slug = oneLine(d.slug);
  if (!SLUG_RE.test(slug) || RESERVED.has(slug) || slug.length > 80) throw new Error("Adresse (slug) invalide ou réservée : utilisez a-z, 0-9 et des tirets.");
  if (allLanguages().some((l) => l.code === slug)) throw new Error(`« ${slug} » est un code de langue : il sert aux adresses des traductions (/${slug}/…). Choisissez une autre adresse.`);
  const title = oneLine(d.title);
  if (!title || title.length > 200) throw new Error("Titre requis (200 caractères max).");
  const description = oneLine(d.description).slice(0, 300);
  const tags = oneLine(d.tags).split(",").map((t) => t.trim().slice(0, 40)).filter(Boolean).slice(0, 15).join(", ");
  const head = [`title: ${title}`];
  if (kind === "post") {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(d.date || "")) throw new Error("Date invalide (AAAA-MM-JJ).");
    head.push(`date: ${d.date}`);
    if (/^([01]\d|2[0-3]):[0-5]\d$/.test(d.time || "")) head.push(`time: ${d.time}`);
  } else head.push(`order: ${Math.min(99, Math.max(1, parseInt(d.order, 10) || 99))}`);
  if (description) head.push(`description: ${description}`);
  head.push(...seoHead(cleanSeo(d)));   // champs du plugin SEO & GEO (titre, méta description, requête, canonique, robots, image, type)
  if (tags && kind === "post") head.push(`tags: ${tags}`);
  const series = oneLine(d.series).slice(0, 80);
  if (series && kind === "post") head.push(`series: ${series}`);
  if (kind === "post" && d.autonews === "1") head.push("newsletter: auto");
  if (kind === "post" && d.pinned === "1") head.push("pinned: true");
  if (kind === "post" && parseInt(d.start, 10) > 0) head.push(`start: ${Math.min(99, parseInt(d.start, 10))}`);
  if (kind === "post" && Array.isArray(d.changes) && d.changes.length) head.push(`changes: ${JSON.stringify(changesOf(JSON.stringify(d.changes)))}`);
  if (kind === "post" && /^\d{4}-\d{2}-\d{2}$/.test(d.checked || "")) head.push(`checked: ${d.checked}`);
  const image = coverName(d.image);
  if (image && kind === "post") head.push(`image: ${image}`);
  if (image && kind === "post" && focusOf(d.focus) && focusOf(d.focus) !== "50,50") head.push(`focus: ${focusOf(d.focus)}`);
  if (d.draft) head.push("draft: true");
  if (d.comments === false) head.push("comments: off");
  const body = String(d.body ?? "").replace(/\r\n/g, "\n");
  if (body.length > 200_000) throw new Error("Contenu trop long.");
  const dir = dirOf(kind);
  mkdirSync(dir, { recursive: true });
  const file = join(dir, `${slug}.md`);
  const tmp = `${file}.tmp`;
  writeFileSync(tmp, `---\n${head.join("\n")}\n---\n\n${body.trim()}\n`);
  renameSync(tmp, file);
  return slug;
}

export function deleteItem(kind, slug) {
  if (!SLUG_RE.test(slug)) throw new Error("Slug invalide.");
  const f = join(dirOf(kind), `${slug}.md`);
  if (existsSync(f)) unlinkSync(f);
  if (kind === "post") deleteTranslation(slug);
}

// Traductions d'un article : posts/<slug>.<langue>.md (ex. mon-article.en.md ; ignorées par listItems : le point n'est pas valide dans un slug).
// Publiée si draft: false. URL publique : /<langue>/<slug>/ (langue par défaut : à la racine, sans préfixe).
const LANG_RE = /^[a-z]{2,3}(-[a-z]{2,4})?$/;
const trFile = (slug, lang) => join(dirOf("post"), `${slug}.${lang}.md`);
export function readTranslation(slug, lang = "en") {
  if (!SLUG_RE.test(slug) || !LANG_RE.test(lang) || !existsSync(trFile(slug, lang))) return null;
  try { return parse(readFileSync(trFile(slug, lang), "utf8"), slug, "post"); } catch { return null; }
}
export function saveTranslation(slug, { title, description, body, date, draft }, lang = "en") {
  if (!SLUG_RE.test(slug) || !LANG_RE.test(lang) || !existsSync(join(dirOf("post"), `${slug}.md`))) throw new Error("Article introuvable.");
  const t = oneLine(title).slice(0, 200);
  if (!t) throw new Error("Titre traduit requis.");
  const text = String(body ?? "").replace(/\r\n/g, "\n");
  if (text.length > 200_000) throw new Error("Contenu trop long.");
  const head = [`title: ${t}`, `date: ${date}`];
  const d = oneLine(description).slice(0, 300);
  if (d) head.push(`description: ${d}`);
  if (draft) head.push("draft: true");
  const tmp = `${trFile(slug, lang)}.tmp`;
  writeFileSync(tmp, `---\n${head.join("\n")}\n---\n\n${text.trim()}\n`);
  renameSync(tmp, trFile(slug, lang));
}
// Version d'avant une régénération ou une suppression : un fichier caché à côté de la traduction (ignoré par le site et l'export)
const prevFile = (slug, lang) => join(dirOf("post"), `.${slug}.${lang}.prev`);
export const hasPreviousTranslation = (slug, lang) => SLUG_RE.test(slug) && LANG_RE.test(lang) && existsSync(prevFile(slug, lang));
export function keepTranslation(slug, lang) {
  if (SLUG_RE.test(slug) && LANG_RE.test(lang) && existsSync(trFile(slug, lang))) copyFileSync(trFile(slug, lang), prevFile(slug, lang));
}
// Échange la version actuelle et la précédente : la restauration peut elle-même être annulée
export function restoreTranslation(slug, lang) {
  if (!hasPreviousTranslation(slug, lang)) throw new Error("Aucune version précédente.");
  const previous = readFileSync(prevFile(slug, lang));
  if (existsSync(trFile(slug, lang))) copyFileSync(trFile(slug, lang), prevFile(slug, lang)); else unlinkSync(prevFile(slug, lang));
  writeFileSync(trFile(slug, lang), previous);
}
// Sans langue : supprime toutes les traductions de l'article
export function deleteTranslation(slug, lang) {
  if (!SLUG_RE.test(slug)) return;
  for (const l of lang ? [lang] : listTranslationLangs(slug).map((x) => x.lang)) if (LANG_RE.test(l) && existsSync(trFile(slug, l))) unlinkSync(trFile(slug, l));
  if (!lang) for (const f of existsSync(dirOf("post")) ? readdirSync(dirOf("post")) : []) if (f.startsWith(`.${slug}.`) && f.endsWith(".prev")) unlinkSync(join(dirOf("post"), f)); // article supprimé
}
// Toutes les traductions présentes sur le disque : [{ slug, lang }] (une seule lecture du dossier)
export function scanTranslations() {
  const out = [];
  try { for (const f of readdirSync(dirOf("post"))) { const m = f.match(/^(.+)\.([a-z]{2,3}(?:-[a-z]{2,4})?)\.md$/); if (m && SLUG_RE.test(m[1])) out.push({ slug: m[1], lang: m[2] }); } } catch { /* dossier absent */ }
  return out;
}
export const listTranslationLangs = (slug) => scanTranslations().filter((x) => x.slug === slug).map((x) => ({ lang: x.lang, draft: Boolean(readTranslation(slug, x.lang)?.draft) }));

export { MORE_MARKER };
