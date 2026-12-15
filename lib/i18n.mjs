// Langues du site : langue par défaut (français ou anglais), langues activées, langues ajoutées à la main, traduction de l'interface publique.
// Module pur (aucune dépendance au serveur) : utilisé par build.mjs, par le serveur et par les tests.
//   config/languages.json  : { default, enabled: [codes], custom: [{ code, name, native, locale, dir }], auto: { enabled, langs, publish, maxPerDay } }
//   config/ui/<code>.json  : table « phrase française -> phrase dans la langue » de l'interface publique (modifiable, ou traduite automatiquement)
import { readFileSync, writeFileSync, renameSync, mkdirSync, existsSync } from "node:fs";
import { join } from "node:path";
import { ROOT } from "./config.mjs";

const cfgFile = () => process.env.LANG_CONFIG_FILE || join(ROOT, "config", "languages.json");
const uiDir = () => process.env.LANG_UI_DIR || join(ROOT, "config", "ui");

// Langues proposées d'office (nom en français, nom natif, balise de langue pour Open Graph, sens d'écriture)
export const CATALOG = [
  ["fr", "Français", "Français", "fr_FR"], ["en", "Anglais", "English", "en_US"], ["es", "Espagnol", "Español", "es_ES"], ["de", "Allemand", "Deutsch", "de_DE"],
  ["it", "Italien", "Italiano", "it_IT"], ["pt", "Portugais", "Português", "pt_PT"], ["nl", "Néerlandais", "Nederlands", "nl_NL"], ["pl", "Polonais", "Polski", "pl_PL"],
  ["ro", "Roumain", "Română", "ro_RO"], ["sv", "Suédois", "Svenska", "sv_SE"], ["da", "Danois", "Dansk", "da_DK"], ["fi", "Finnois", "Suomi", "fi_FI"],
  ["cs", "Tchèque", "Čeština", "cs_CZ"], ["hu", "Hongrois", "Magyar", "hu_HU"], ["el", "Grec", "Ελληνικά", "el_GR"], ["tr", "Turc", "Türkçe", "tr_TR"],
  ["ru", "Russe", "Русский", "ru_RU"], ["uk", "Ukrainien", "Українська", "uk_UA"], ["ar", "Arabe", "العربية", "ar_AR", "rtl"], ["he", "Hébreu", "עברית", "he_IL", "rtl"],
  ["hi", "Hindi", "हिन्दी", "hi_IN"], ["zh", "Chinois", "中文", "zh_CN"], ["ja", "Japonais", "日本語", "ja_JP"], ["ko", "Coréen", "한국어", "ko_KR"],
  ["vi", "Vietnamien", "Tiếng Việt", "vi_VN"], ["id", "Indonésien", "Bahasa Indonesia", "id_ID"], ["ca", "Catalan", "Català", "ca_ES"], ["br", "Breton", "Brezhoneg", "br_FR"],
].map(([code, name, native, locale, dir = "ltr"]) => ({ code, name, native, locale, dir }));

// Adresses qu'une langue ne peut pas prendre : elles servent déjà à autre chose sur le site
const TAKEN = new Set(["admin", "api", "tags", "feed", "media", "assets", "albums", "series", "relecture", "recherche", "archives", "boutique", "static", "css", "js"]);
export const validCode = (c) => /^[a-z]{2,3}(-[a-z]{2,4})?$/.test(String(c)) && !TAKEN.has(String(c));

const DEFAULTS = () => ({ default: "fr", enabled: ["en"], custom: [], auto: { enabled: false, langs: [], publish: false, maxPerDay: 20 } });
export function getLangConfig() {
  let s = {}; try { s = JSON.parse(readFileSync(cfgFile(), "utf8")); } catch { /* défauts */ }
  const d = DEFAULTS();
  const custom = (Array.isArray(s.custom) ? s.custom : []).filter((l) => validCode(l?.code)).map((l) => ({ code: l.code, name: String(l.name || l.code).slice(0, 40), native: String(l.native || l.name || l.code).slice(0, 40), locale: /^[a-z]{2,3}_[A-Z]{2}$/.test(l.locale) ? l.locale : `${l.code.slice(0, 2)}_${l.code.slice(0, 2).toUpperCase()}`, dir: l.dir === "rtl" ? "rtl" : "ltr" }));
  const known = new Set([...CATALOG.map((l) => l.code), ...custom.map((l) => l.code)]);
  const def = known.has(s.default) ? s.default : d.default;
  return {
    default: def, custom,
    enabled: [...new Set((Array.isArray(s.enabled) ? s.enabled : d.enabled).filter((c) => known.has(c) && c !== def))],
    auto: { ...d.auto, ...(s.auto || {}), langs: [...new Set(((s.auto || {}).langs || []).filter((c) => known.has(c) && c !== def))], maxPerDay: Math.min(200, Math.max(1, Number((s.auto || {}).maxPerDay) || d.auto.maxPerDay)) },
  };
}
export function saveLangConfig(c) {
  mkdirSync(join(cfgFile(), ".."), { recursive: true });
  writeFileSync(`${cfgFile()}.tmp`, JSON.stringify(c, null, 2)); renameSync(`${cfgFile()}.tmp`, cfgFile());
}
export const patchLangConfig = (fn) => { const c = getLangConfig(); fn(c); saveLangConfig(c); return getLangConfig(); };

export const allLanguages = (c = getLangConfig()) => [...CATALOG, ...c.custom.filter((x) => !CATALOG.some((y) => y.code === x.code))];
export const langInfo = (code, c = getLangConfig()) => allLanguages(c).find((l) => l.code === code) || null;
export const defaultLang = (c = getLangConfig()) => c.default;
export const enabledLangs = (c = getLangConfig()) => c.enabled;                      // langues de traduction (hors langue par défaut)
export const intlLocale = (code, c) => (langInfo(code, c)?.locale || "fr_FR").replace("_", "-");

// ---------- Interface publique : phrase française -> anglais (les autres langues viennent de config/ui/<code>.json) ----------
export const UI_EN = {
  "Accueil": "Home", "Albums": "Albums", "Albums photo.": "Photo albums.", "Aller au contenu": "Skip to content", "Archives": "Archives", "Article": "Article",
  "Article ancien.": "Old article.", "Articles": "Articles", "Aucun article sélectionné pour le moment.": "No articles selected yet.", "Aucun article.": "No articles.",
  "Aucun commentaire pour le moment.": "No comments yet.", "Aucun tag": "No tags", "Auteur": "Author", "Boutique": "Shop",
  "Cet article vous a aidé ?": "Did this article help you?", "Cet article vous a plu ?": "Did you enjoy this article?",
  "Cette adresse n'existe pas ou a été déplacée. Essayez la recherche, ou ouvrez l'un des articles ci-dessous.": "This address does not exist or has moved. Try the search, or open one of the articles below.",
  "Cette page a été déplacée :": "This page has moved:", "Cette page n'existe pas.": "This page does not exist.", "Chercher": "Search",
  "Choisir mes sujets (facultatif)": "Choose my topics (optional)", "Confidentialité": "Privacy", "Contenu relu et vérifié à cette date": "Content reviewed and verified on this date",
  "Copier le lien": "Copy link", "Derniers articles": "Latest articles", "Derniers commentaires publiés": "Latest published comments", "Dernière vérification": "Last checked",
  "Définitions des termes techniques utilisés sur le blog.": "Definitions of the technical terms used on the blog.", "Désinscription en un clic.": "Unsubscribe in one click.",
  "E-mail": "Email", "E-mail (jamais publié)": "Email (never published)", "Envoyer": "Send", "Envoyer la remarque": "Send the note", "Fil d'Ariane": "Breadcrumb",
  "Flux RSS": "RSS feed", "Glossaire": "Glossary", "Instructif": "Informative", "JavaScript est nécessaire pour la recherche. Consultez les": "JavaScript is required for search. See the",
  "Laisser un commentaire": "Leave a comment", "Les commentaires sont fermés pour cet article.": "Comments are closed for this article.", "Les plus lus": "Most read",
  "Les séries d'articles du blog.": "The blog's article series.", "Lien vers cette section": "Link to this section", "Lire l'article →": "Read the article →", "Lire la suite →": "Read more →",
  "Matériel recommandé": "Recommended gear", "Me prévenir par e-mail des réponses (nécessite l'e-mail)": "Notify me of replies by email (requires your email)",
  "Mentions légales": "Legal notice", "Menu": "Menu", "Mis à jour le": "Updated on", "Mots-clés…": "Keywords…", "Newsletter": "Newsletter", "Nom": "Name",
  "Page déplacée": "Page moved", "Page introuvable": "Page not found", "Pagination": "Pagination", "Par où commencer": "Where to start", "Partager": "Share",
  "Partager l'article": "Share the article", "Partager…": "Share…", "Pas de résumé : un extrait automatique est utilisé.": "No summary: an automatic excerpt is used.",
  "Passage concerné (facultatif)": "Relevant passage (optional)", "Plan du site": "Site map", "Principal": "Main", "Programme Amazon": "Amazon programme",
  "Protégé par reCAPTCHA :": "Protected by reCAPTCHA:", "Publicité": "Advertisement", "Publié après modération.": "Published after moderation.",
  "Recevoir les nouveaux articles": "Get new articles", "Recevoir les prochains articles": "Get upcoming articles", "Recherche": "Search", "Rechercher": "Search",
  "Rechercher dans le blog.": "Search the blog.", "Rechercher…": "Search…", "Remarque": "Note", "Retour à l'accueil": "Back to home", "Réagir à l'article": "React to the article",
  "Récents": "Recent", "Répondre": "Reply", "S'abonner": "Subscribe", "Sans choix, vous recevez tous les articles.": "If you choose nothing, you receive all articles.",
  "Sommaire": "Table of contents", "Suivant →": "Next →", "Série :": "Series:", "Séries": "Series", "Tags": "Tags", "Tous les articles par date.": "All articles by date.",
  "Tous les tags.": "All tags.", "Toutes les archives →": "All archives →", "Un clic suffit, c'est anonyme.": "One click is enough, it's anonymous.",
  "Un commentaire ? (facultatif, anonyme)": "A comment? (optional, anonymous)", "Un e-mail à chaque nouvel article, sans publicité. Désinscription en un clic.": "An email for each new article, no ads. Unsubscribe in one click.",
  "Une remarque pour l'auteur ?": "A note for the author?", "Une sélection d'articles pour découvrir le blog.": "A selection of articles to discover the blog.",
  "Version Markdown": "Markdown version", "Votre avis sur l'article": "Your feedback on the article", "Votre nom": "Your name", "Votre réponse": "Your reply",
  "Vous êtes hors ligne": "You are offline", "Vous êtes hors ligne.": "You are offline.", "À lire aussi": "Also read", "À lire ensuite": "Read next", "Épinglé": "Pinned",
  "← Précédent": "← Previous", "vous@exemple.fr": "you@example.com", "Traduction automatique — lire l'original": "Machine translation — read the original", "Langues": "Languages", "👍 Oui": "👍 Yes", "👎 Non": "👎 No", "Message": "Message", "Mentions": "Notices",
};
// Parties variables : préfixe français -> préfixe traduit (texte courant d'un nœud uniquement)
export const UI_EN_PREFIX = { "Mis à jour le ": "Updated on ", "Série : ": "Series: ", "Publié le ": "Published on " };   // uniquement en début de nœud court

export function uiDict(code) {
  if (code === "fr") return {};
  const own = (() => { try { return JSON.parse(readFileSync(join(uiDir(), `${code}.json`), "utf8")); } catch { return {}; } })();
  return code === "en" ? { ...UI_EN, ...own } : own;
}
export const saveUiDict = (code, dict) => { mkdirSync(uiDir(), { recursive: true }); writeFileSync(join(uiDir(), `${code}.json`), JSON.stringify(dict, null, 2)); };
export const uiCoverage = (code) => { const d = uiDict(code); return { done: Object.keys(UI_EN).filter((k) => d[k]).length, total: Object.keys(UI_EN).length }; };

const dec = (s) => s.replace(/&#39;|&apos;/g, "'").replace(/&amp;/g, "&").replace(/&quot;/g, '"');
const encAttr = (s) => s.replace(/&/g, "&amp;").replace(/"/g, "&quot;");
// Traduit le texte d'interface d'une page HTML : nœuds de texte entiers égaux à une phrase connue, et attributs placeholder / aria-label / title.
// Jamais dans <pre>, <code>, <script>, <style>, <textarea>. Un paragraphe d'article ne correspond (presque) jamais à une phrase entière de l'interface.
export function localize(html, code) {
  const dict = uiDict(code); if (!Object.keys(dict).length) return html;
  const prefixes = code === "en" ? UI_EN_PREFIX : {};
  const tr = (t) => { const k = dec(t); return dict[k] ?? null; };
  let skip = 0; const out = [];
  for (const tok of html.split(/(<[^>]*>)/)) {
    if (tok.startsWith("<")) {
      const m = tok.match(/^<(\/?)(pre|code|script|style|textarea)\b/i);
      if (m) skip += m[1] ? -1 : 1;
      if (skip <= 0 && !/^<\//.test(tok)) out.push(tok.replace(/\b(placeholder|aria-label|title|alt)="([^"]*)"/g, (all, a, v) => { const r = v && tr(v); return r ? `${a}="${encAttr(r)}"` : all; }));
      else out.push(tok);
      continue;
    }
    if (skip > 0 || !tok.trim()) { out.push(tok); continue; }
    const lead = tok.match(/^\s*/)[0], trail = tok.match(/\s*$/)[0], core = tok.trim(), r = tr(core);
    if (r) { out.push(lead + r.replace(/&/g, "&amp;").replace(/</g, "&lt;") + trail); continue; }
    let t = tok; if (core.length < 80) for (const [fr, to] of Object.entries(prefixes)) if (core.startsWith(fr)) { t = lead + to + core.slice(fr.length) + trail; break; }
    if (code === "en" && /^\d+ min de lecture$/.test(core)) t = lead + core.replace(" min de lecture", " min read") + trail;
    out.push(t);
  }
  return out.join("");
}
export const hasUiDict = (code) => code === "fr" || Object.keys(uiDict(code)).length > 0;
