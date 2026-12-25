// Générateur du site statique : posts/ + pages/ + media/ + config/ + commentaires approuvés (SQLite)
// -> releases/<horodatage>/ puis bascule atomique du lien symbolique dist.
import {
  writeFileSync, mkdirSync, rmSync, cpSync, existsSync, renameSync, copyFileSync, readFileSync, readdirSync,
  symlinkSync, lstatSync, unlinkSync, rmdirSync, chmodSync, realpathSync,
} from "node:fs";
import { join } from "node:path";
import { createHash } from "node:crypto";
import { gzipSync } from "node:zlib";
import { openDb, dbConfig } from "./server/db.mjs";
import { ROOT, DATA, getSite, getMenu, getMediaMeta, getAlbums, getPreviews, getWidgets } from "./lib/config.mjs";
import { esc, slugify, safeUrl, markdown } from "./lib/markdown.mjs";
import { listItems, readTranslation, scanTranslations, todayParis, RESERVED } from "./lib/content.mjs";
import { getLangConfig, langInfo, intlLocale, localize, allLanguages } from "./lib/i18n.mjs";
import { affiliatePlan, placeInBody } from "./affiliate/render.mjs";
import { collectSite, saveReport } from "./lib/extplugins.mjs";
import { getWaf } from "./waf/config.mjs";
import { robotsBlocked } from "./waf/bots.mjs";
import { htaccess, hostingOf, edgeConfig } from "./edge/htaccess.mjs";
import { loadActiveTheme, loadTheme, DEFAULT_THEME, copyThemeAssets } from "./lib/themes.mjs";
import { isActive as pluginOn } from "./lib/plugins.mjs";
import { getSeo, resolveMeta, faqOf, stripFences, allRules, renderNginx, renderApache, renderUnderscore, AI_BOTS } from "./lib/seo.mjs";

process.chdir(ROOT);
const SITE = getSite();
// Langues : langue par défaut (celle des articles écrits), langues de traduction activées. Le gabarit du site est rédigé en français : localize() le traduit par page.
const LC = getLangConfig(); SITE.lang = LC.default;
const DEF = LC.default, DEF_LOCALE = langInfo(DEF, LC)?.locale || "fr_FR", dirAttr = (l) => (langInfo(l, LC)?.dir === "rtl" ? ' dir="rtl"' : "");
let LOCALE = intlLocale(DEF, LC);
const RELEASES = join(ROOT, "releases");
// Aperçu d'un thème (demandé par l'administration) : même génération, dans un dossier à part ; le site publié n'est pas touché (pas de bascule, pas de médias ni de cartes de partage recopiés)
const PREVIEW = process.env.PREVIEW_OUT && process.env.PREVIEW_THEME ? { out: process.env.PREVIEW_OUT, theme: process.env.PREVIEW_THEME } : null;
const REL = PREVIEW ? PREVIEW.out : join(RELEASES, String(Date.now()));
const OUT = REL;
const DIST = join(ROOT, "dist");
// Couleur d'accentuation (réglages) : fichier généré, aucun style inline
const ACCENT = {
  bleu: ["#4cc2ff", "#7dd3ff", "#0b64a8", "#0a4f86"], cyan: ["#34d6d6", "#6ae6e6", "#0a7f86", "#07666b"], violet: ["#c58aff", "#d5a8ff", "#7b3fc2", "#5e2ea0"],
  orange: ["#ffb454", "#ffc978", "#b25e00", "#8a4a00"], rouge: ["#ff5c6c", "#ff8a96", "#c8283a", "#a01f2e"],
}[SITE.accent];
const themeCss = ACCENT ? (() => {
  const css = ":root { --accent: " + ACCENT[0] + "; --accent2: " + ACCENT[1] + "; }\n@media (prefers-color-scheme: light) { :root:not([data-theme=\"dark\"]) { --accent: " + ACCENT[2] + "; --accent2: " + ACCENT[3] + "; } }\n:root[data-theme=\"light\"] { --accent: " + ACCENT[2] + "; --accent2: " + ACCENT[3] + "; }\n";
  return { css, v: createHash("md5").update(css).digest("hex").slice(0, 8) };
})() : null;
// Thème actif (Apparence → Thèmes) : gabarit de page et feuille de style. Un thème absent ou invalide n'empêche jamais de publier : repli sur Classic.
const THEME = PREVIEW ? (() => { const t = loadTheme(PREVIEW.theme); return { ...t, layout: t.layout || loadTheme(DEFAULT_THEME).layout }; })() : loadActiveTheme((m) => console.warn(m));
const THEME_URL = `/themes/${THEME.manifest.id}/`;
const PER_PAGE = Math.min(50, Math.max(1, Number(SITE.perPage) || 6));
// Fonctionnalités optionnelles (Réglages) : toutes désactivées par défaut
const FEAT = { start: SITE.features?.start?.enabled === true, suggest: SITE.features?.suggest === true, helpful: SITE.features?.helpful === true };

const posts = listItems("post");
const pages = listItems("page");
// Plugins tiers avec une permission « site-* » : contributions déclaratives (balises d'en-tête, blocs de texte, pages, feuille de style), déjà validées par lib/extplugins.mjs.
// Un plugin en échec n'empêche jamais de publier (son erreur est signalée dans l'administration).
const PLG = await collectSite({ site: { title: SITE.title, url: SITE.url, lang: SITE.lang, description: SITE.description }, posts: posts.map((p) => ({ slug: p.slug, title: p.title, url: `${SITE.url}/${p.slug}/`, date: p.date, tags: p.tags, description: p.description })) });
const PLG_CSS = PLG.css.map((c) => ({ ...c, v: createHash("md5").update(c.css).digest("hex").slice(0, 8) }));
const PLUGIN_HEAD = [...PLG.head.map((h) => h.html), ...PLG_CSS.map((c) => `<link rel="stylesheet" href="/plugins/${c.id}.css?v=${c.v}">`)].map((x) => `${x}\n`).join("");
// Blocs de texte d'un emplacement : chacun dans un conteneur qui nomme le plugin (transparence), le HTML ayant déjà été rendu et assaini
const plugBlocks = (place, wrap = (id, title, html) => `<aside class="plugin-block" data-plugin="${id}">${title ? `<h2>${esc(title)}</h2>` : ""}${html}</aside>`) => PLG.blocks.filter((b) => b.place === place).map((b) => wrap(b.id, b.title, b.html)).join("\n");
// Plugin « SEO & GEO » (actif par défaut) : titres et méta descriptions personnalisés, robots, canonique, données structurées, redirections, llms.txt, politique des robots d'IA.
// Désactivé, le site garde l'essentiel (titre, description, canonical, Open Graph) mais sans balisage structuré ni fichiers pour les IA.
const SEOON = pluginOn("seo"), SX = getSeo();
const GEO = { markdown: SEOON && SX.geo.markdown, llms: SEOON && SX.geo.llmsTxt, full: SEOON && SX.geo.llmsFull };
const listed = (x) => !(SEOON && x.seo?.noindex);                       // exclu du plan du site, de llms.txt et des versions Markdown si « noindex »
const canonicalOf = (M) => (M?.canonical ? (M.canonical.startsWith("/") ? SITE.url + M.canonical : M.canonical) : undefined);
const listRobots = (k) => (SEOON && SX.noindex[k] ? '<meta name="robots" content="noindex,follow">\n' : "");
// Monétisation (AurelSon Affiliate Engine) : analyse des articles + encarts ; inactif tant que non activé dans l'administration
const AFF = affiliatePlan(posts, { off: !pluginOn("monetisation") });   // plugin Monétisation désactivé : aucun encart, aucune page d'affiliation
const affBody = (p, html, lang = SITE.lang) => { if (lang !== SITE.lang && !AFF.cfg.placements.english) return html;
  const b = AFF.forPost(p, lang === "fr" ? "fr" : "en"); return b.html ? placeInBody(html, b.html, AFF.cfg) + (AFF.cfg.placements.end ? b.html : "") : html; };

// ---------- Images : dimensions, srcset, albums ----------
const MEDIA = getMediaMeta();
const variant = (name, w) => name.replace(/\.webp$/, `-${w}.webp`);
const imgTag = (name, m, alt, thumb, sizes) => {
  const useThumb = thumb && (m.v || []).includes(thumb);
  const src = useThumb ? variant(name, thumb) : name;
  const [w, h] = useThumb ? [thumb, Math.round((thumb * m.h) / m.w)] : [m.w, m.h];
  const set = (m.v || []).length ? ` srcset="${[...m.v.map((x) => `/media/${variant(name, x)} ${x}w`), `/media/${name} ${m.w}w`].join(", ")}" sizes="${sizes}"` : "";
  const img = `<img src="/media/${src}"${set}${w && h ? ` width="${w}" height="${h}"` : ""} alt="${alt}" loading="lazy" decoding="async">`;
  if (!m.avif) return img;
  const av = (n) => n.replace(/\.webp$/, ".avif");
  const aset = [...(m.v || []).map((x) => `/media/${av(variant(name, x))} ${x}w`), `/media/${av(name)} ${m.w}w`].join(", ");
  return `<picture><source type="image/avif" srcset="${aset}" sizes="${sizes}">${img}</picture>`;
};
function enhance(html) {
  return html
    .replace(/<a class="gal" href="(\/media\/([a-z0-9._-]+))"><img src="[^"]*" alt="([^"]*)" loading="lazy"><\/a>/g, (all, href, name, alt) => {
      const m = MEDIA[name];
      return m ? `<a class="gal" href="${href}">${imgTag(name, m, alt || esc(m.alt || ""), 480, "(max-width: 600px) 50vw, 260px")}</a>` : all;
    })
    .replace(/<img src="\/media\/([a-z0-9._-]+)" alt="([^"]*)" loading="lazy">/g, (all, name, alt) => {
      const m = MEDIA[name];
      return m ? imgTag(name, m, alt || esc(m.alt || ""), null, "(max-width: 1100px) 100vw, 800px") : all;
    });
}
// Glossaire (Réglages) : première occurrence de chaque terme dans le texte de l'article -> <abbr title="définition">. Jamais dans le code, les liens, les titres ni les légendes.
const GLOSS = SITE.glossary?.enabled ? (SITE.glossary.items || []).filter((g) => g?.t && g?.d).sort((a, b) => b.t.length - a.t.length) : [];
const reEsc = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
const GLOSS_RE = GLOSS.map((g) => ({ g, re: new RegExp(`(^|[^\\p{L}\\p{N}_-])(${reEsc(esc(g.t))})(?![\\p{L}\\p{N}_-])`, "iu") }));
function glossarize(html) {
  if (!GLOSS_RE.length) return html;
  const used = new Set(); let skip = 0;
  return html.split(/(<[^>]+>)/).map((chunk) => {
    if (chunk.startsWith("<")) {
      const m = chunk.match(/^<(\/?)([a-z0-9]+)/i);
      if (m && /^(pre|code|a|h[1-6]|abbr|script|style|button|textarea|figcaption|kbd)$/i.test(m[2]) && !chunk.endsWith("/>")) skip += m[1] ? -1 : 1;
      return chunk;
    }
    if (skip > 0 || !chunk.trim()) return chunk;
    let segs = [chunk];
    for (const { g, re } of GLOSS_RE) {
      if (used.has(g.t)) continue;
      for (let i = 0; i < segs.length; i++) {
        if (typeof segs[i] !== "string") continue;
        const m = re.exec(segs[i]);
        if (!m) continue;
        const at = m.index + m[1].length;
        segs.splice(i, 1, segs[i].slice(0, at), { t: m[2], d: g.d }, segs[i].slice(at + m[2].length));
        used.add(g.t);
        break;
      }
    }
    return segs.map((x) => (typeof x === "string" ? x : `<abbr class="gl" title="${esc(x.d)}">${x.t}</abbr>`)).join("");
  }).join("");
}
for (const p of [...posts, ...pages]) { p.html = glossarize(enhance(p.html)); p.teaserHtml = enhance(p.teaserHtml); }
// Traductions publiées (posts/<slug>.<langue>.md, draft: false) pour les langues activées -> /<langue>/<slug>/
const TR = new Map();
{ const on = new Set(LC.enabled); for (const { slug, lang } of scanTranslations()) { if (!on.has(lang) || !posts.some((x) => x.slug === slug)) continue; const t = readTranslation(slug, lang); if (t && !t.draft) { t.html = enhance(t.html); if (!TR.has(lang)) TR.set(lang, new Map()); TR.get(lang).set(slug, t); } } }
const trLangs = (slug) => [...TR.keys()].filter((l) => TR.get(l).has(slug));
const urlOf = (l, slug) => (l === DEF ? `/${slug}/` : `/${l}/${slug}/`);
// Versions réciproques : chaque page déclare toutes ses sœurs (hreflang) et son propre canonical ; x-default = langue par défaut
const alternates = (slug) => { const ls = trLangs(slug); return ls.length ? [DEF, ...ls].map((l) => ({ lang: l, path: urlOf(l, slug) })) : []; };
const hreflang = (slug) => { const a = alternates(slug); return a.length ? a.map((x) => `<link rel="alternate" hreflang="${x.lang}" href="${SITE.url}${x.path}">`).join("\n") + `\n<link rel="alternate" hreflang="x-default" href="${SITE.url}/${slug}/">\n` : ""; };
const langName = (l) => langInfo(l, LC)?.native || l;
const langSwitch = (slug, current) => { const others = [DEF, ...trLangs(slug)].filter((l) => l !== current); return others.length && trLangs(slug).length ? `<p class="langswitch">${others.map((l) => `<a href="${urlOf(l, slug)}" hreflang="${l}" lang="${l}">${esc(langName(l))}</a>`).join(" · ")}</p>` : ""; };
const LANG_NAV = TR.size ? `<nav class="langs" aria-label="Langues"><a href="/" hreflang="${DEF}" lang="${DEF}">${esc(langName(DEF))}</a>${[...TR.keys()].map((l) => ` · <a href="/${l}/" hreflang="${l}" lang="${l}">${esc(langName(l))}</a>`).join("")}</nav>` : "";

const ALBUMS = getAlbums()
  .filter((a) => a && /^[a-z0-9]+(-[a-z0-9]+)*$/.test(a.slug) && Array.isArray(a.images))
  .map((a) => ({ ...a, images: a.images.filter((n) => /^[a-z0-9][a-z0-9._-]*\.(png|jpg|webp|gif)$/.test(n) && existsSync(join(ROOT, "media", n))) }))
  .filter((a) => a.images.length);
const albumCover = (a) => (a.images.includes(a.cover) ? a.cover : a.images[0]);
const figure = (name, caption) => {
  const m = MEDIA[name] || { w: 0, h: 0, v: [] };
  const alt = esc(caption || m.alt || "");
  return `<figure><a class="gal" href="/media/${name}">${m.w ? imgTag(name, m, alt, 480, "(max-width: 600px) 50vw, 260px") : `<img src="/media/${name}" alt="${alt}" loading="lazy">`}</a>${alt ? `<figcaption>${alt}</figcaption>` : ""}</figure>`;
};

// ---------- Base : commentaires approuvés, auteur, avatar ----------
const comments = new Map();
const views30 = new Map(); // lectures des 30 derniers jours par article (compteur sans cookie)
let avatar = null;
let author = SITE.author || SITE.title;
{
  let db = null;
  try { db = await openDb({ readOnly: true }); }
  catch (e) {
    // Base distante (PostgreSQL / MySQL) injoignable : on ARRÊTE la génération. Publier quand même effacerait tous les commentaires du site en ligne ;
    // l'échec laisse la version précédente en place (le serveur le signale dans l'administration).
    if (dbConfig().dialect !== "sqlite") { console.error(`[build] ${e.message}\n[build] génération annulée : le site en ligne n'est pas modifié.`); process.exit(1); }
    console.warn(`[build] base de données illisible (${e.message}) : le site est généré sans commentaires ni compteurs.`);
  }
  if (db) {
    try {
      let rows;
      try { rows = await db.all("SELECT id, slug, name, body, created_at, parent_id, is_author FROM comments WHERE status = 'approved' ORDER BY created_at"); }
      catch { rows = await db.all("SELECT id, slug, name, body, created_at, NULL AS parent_id, 0 AS is_author FROM comments WHERE status = 'approved' ORDER BY created_at"); }
      for (const c of rows) {
        if (!comments.has(c.slug)) comments.set(c.slug, []);
        comments.get(c.slug).push(c);
      }
      try { for (const r of await db.all("SELECT slug, SUM(n) n FROM page_views WHERE day >= ? GROUP BY slug", new Date(Date.now() - 30 * 86400_000).toISOString().slice(0, 10))) views30.set(r.slug, r.n); } catch { /* compteur pas encore créé */ }
      let au; try { au = await db.get("SELECT name FROM users WHERE role = 'admin' ORDER BY id LIMIT 1"); } catch { au = await db.get("SELECT name FROM users ORDER BY id LIMIT 1"); }
      if (au?.name && !SITE.author) author = au.name;
      let u; try { u = await db.get("SELECT avatar FROM users WHERE avatar IS NOT NULL AND role = 'admin' ORDER BY id LIMIT 1"); } catch { u = await db.get("SELECT avatar FROM users WHERE avatar IS NOT NULL ORDER BY id LIMIT 1"); }
      if (u && existsSync(join(DATA, "avatars", u.avatar))) avatar = u.avatar;
    } catch { /* base pas encore initialisée */ } finally { await db.close(); }
  }
}
let avatarBuf = null;
if (avatar) {
  try { const sharp = (await import("sharp")).default; avatarBuf = await sharp(join(DATA, "avatars", avatar)).rotate().resize(128, 128, { fit: "cover" }).webp({ quality: 82 }).toBuffer(); } catch { /* sharp absent ou image illisible : on garde l'original */ }
}
const avatarUrl = avatar ? (avatarBuf ? `/assets/avatar.webp?v=${createHash("md5").update(avatarBuf).digest("hex").slice(0, 8)}` : `/assets/avatar${avatar.slice(avatar.lastIndexOf("."))}`) : null;
// Logo du site (réglages) : copié dans /assets/
const logoName = SITE.logo && /^[\w.-]+$/.test(SITE.logo) && existsSync(join(DATA, "logo", SITE.logo)) ? SITE.logo : null;
const logoUrl = logoName ? "/assets/" + logoName : null;
const RC = SITE.recaptcha?.enabled && SITE.recaptcha.siteKey ? SITE.recaptcha : null;
const ADS = SITE.adsense?.enabled && SITE.adsense.client ? SITE.adsense : null;
const commentCount = (slug) => (comments.get(slug) || []).length;

// ---------- Données dérivées ----------
const fmt = (d) => new Date(d).toLocaleDateString(LOCALE, { day: "numeric", month: "long", year: "numeric" });
const monthName = (ym) => new Date(`${ym}-01`).toLocaleDateString(LOCALE, { month: "long", year: "numeric" });

const tagMap = new Map();
for (const p of posts) for (const t of p.tags) {
  const k = slugify(t);
  if (!k) continue;
  if (!tagMap.has(k)) tagMap.set(k, { name: t, slug: k, posts: [] });
  tagMap.get(k).posts.push(p);
}
const tags = [...tagMap.values()].sort((a, b) => b.posts.length - a.posts.length || a.name.localeCompare(b.name));
const byMonth = new Map();
for (const p of posts) {
  const ym = p.date.slice(0, 7);
  if (!byMonth.has(ym)) byMonth.set(ym, []);
  byMonth.get(ym).push(p);
}
const tagLinks = (p) => p.tags.filter((t) => slugify(t)).map((t) => `<a class="tag" href="/tags/${slugify(t)}/">${esc(t)}</a>`).join("");
// Les scripts sont versionnés par leur contenu (?v=) : nginx peut les garder un an, une mise à jour change l'adresse
const hashOf = (f) => { try { return createHash("md5").update(readFileSync(join(ROOT, "static", f))).digest("hex").slice(0, 8); } catch { return "0"; } };
const jsUrl = (u) => `${u}?v=${hashOf(u.slice(1))}`;
const cssVersion = existsSync(join(ROOT, "static", "style.css")) ? createHash("md5").update(readFileSync(join(ROOT, "static", "style.css"))).digest("hex").slice(0, 8) : "0";

// ---------- Menu ----------
const DEFAULT_MENU = [
  { label: "Accueil", url: "/" },
  { label: "Archives", url: "/archives/", auto: "archives" },
  { label: "Tags", url: "/tags/", auto: "tags" },
  ...(ALBUMS.length ? [{ label: "Albums", url: "/albums/" }] : []),
  ...pages.map((p) => ({ label: p.title, url: `/${p.slug}/` })),
  { label: "RSS", url: "/feed.xml" },
];
const MENU = getMenu() || DEFAULT_MENU;
const autoChildren = (it) =>
  it.auto === "archives" ? [...byMonth.keys()].map((ym) => ({ label: monthName(ym), url: `/archives/#${ym}` }))
  : it.auto === "tags" ? tags.map((t) => ({ label: t.name, url: `/tags/${t.slug}/` }))
  : it.children || [];
const menuHtml = (path) => `<ul class="menu">${MENU.map((it, mi) => {
  const kids = autoChildren(it);
  const cur = path === it.url || (it.url !== "/" && it.url.endsWith("/") && path.startsWith(it.url) && it.auto) ? ' aria-current="page"' : "";
  return `<li${kids.length ? ' class="has-sub"' : ""}><a href="${esc(safeUrl(it.url))}"${cur}>${esc(it.label)}</a>${kids.length ? `<input type="checkbox" id="sm${mi}" class="subchk" aria-label="Afficher le sous-menu ${esc(it.label)}"><label for="sm${mi}" class="subtgl" aria-hidden="true"></label><ul class="sub">${kids.map((k) => `<li><a href="${esc(safeUrl(k.url))}">${esc(k.label)}</a></li>`).join("")}</ul>` : ""}</li>`;
}).join("")}</ul>`;

// ---------- Fragments ----------
// Guides techniques : « Vérifié le … » et avertissement quand la dernière vérification (ou la date) a plus de 12 mois
const STALE_MONTHS = Math.min(60, Math.max(3, Number(SITE.staleMonths) || 12));
const monthsOld =(d) => (Date.now() - new Date(d).getTime()) / (30.44 * 86400_000);
const staleNote = (p) => { const ref = p.checked || p.date; return ref && monthsOld(ref) >= STALE_MONTHS ? `<p class="stale" role="note"><strong>Article ancien.</strong> ${p.checked ? "Dernière vérification" : "Publié"} le ${ref} : les commandes, versions et captures ont peut-être changé depuis.</p>` : ""; };
const meta = (p) => `<div class="meta"><time datetime="${p.date}">${p.date}</time>${p.checked ? `<span title="Contenu relu et vérifié à cette date">Vérifié le ${p.checked}</span>` : ""}<span>${p.minutes} min</span>${p.comments ? `<span>${commentCount(p.slug)} commentaire${commentCount(p.slug) > 1 ? "s" : ""}</span>` : ""}</div>`;
const summary = (p) => (p.description ? `<p>${esc(p.description)}</p>` : p.teaserHtml || (p.excerpt ? `<p>${esc(p.excerpt)}</p>` : ""));
// Image à la une / d'en-tête : existe dans la médiathèque ?
const hasMedia = (n) => Boolean(n && MEDIA[n] && existsSync(join(ROOT, "media", n)));
// Point de cadrage de l'image à la une, arrondi au quart (classes .fp-X-Y du CSS)
const fpClass = (p) => { const m = String(p.focus || "").match(/^(\d+),(\d+)$/); return m ? ` fp-${Math.round(+m[1] / 25) * 25}-${Math.round(+m[2] / 25) * 25}` : ""; };
const coverHtml = (name, thumb, sizes, alt = "") => (hasMedia(name) ? imgTag(name, MEDIA[name], esc(alt), thumb, sizes) : "");
const HEADER_IMG = hasMedia(SITE.headerImage) ? SITE.headerImage : null;
const OG = new Set(); // cartes de partage générées (/og/<slug>.png)
const ogUrl = (name) => (hasMedia(name) ? `/media/${name}` : OG.has(name) ? `/og/${name}.png` : HEADER_IMG ? `/media/${HEADER_IMG}` : logoUrl || avatarUrl);
const postCard = (p) => `<article class="card">
${hasMedia(p.image) ? `<a class="cover${fpClass(p)}" href="/${p.slug}/" tabindex="-1" aria-hidden="true">${coverHtml(p.image, 480, "(max-width: 1100px) 100vw, 960px")}</a>` : ""}
${p.pinned ? '<span class="pin">Épinglé</span>' : ""}<h2><a href="/${p.slug}/">${esc(p.title)}</a></h2>
${meta(p)}
<div class="summary">${summary(p)}</div>
<a class="more" href="/${p.slug}/">Lire la suite →</a>
<div class="tags">${tagLinks(p)}</div>
</article>`;

const breadcrumb = (items) => `<nav class="breadcrumb" aria-label="Fil d'Ariane"><ol>${items.map(([label, url], i) => `<li>${i < items.length - 1 ? `<a href="${url}">${esc(label)}</a>` : `<span aria-current="page">${esc(label)}</span>`}</li>`).join("")}</ol></nav>`;
const crumbLd = (items) => ({ "@type": "BreadcrumbList", itemListElement: items.map(([name, url], i) => ({ "@type": "ListItem", position: i + 1, name, item: `${SITE.url}${url}` })) });

const pageUrl = (base, n) => (n === 1 ? base : `${base}page/${n}/`);
const pagination = (base, n, total) => total <= 1 ? "" : `<nav class="pagination" aria-label="Pagination">${n > 1 ? `<a rel="prev" href="${pageUrl(base, n - 1)}">← Précédent</a>` : "<span></span>"}<span class="pages">${Array.from({ length: total }, (_, i) => i + 1).map((k) => k === n ? `<b aria-current="page">${k}</b>` : `<a href="${pageUrl(base, k)}">${k}</a>`).join("")}</span>${n < total ? `<a rel="next" href="${pageUrl(base, n + 1)}">Suivant →</a>` : "<span></span>"}</nav>`;

const widget = (title, inner) => `<section class="widget"><h2>${title}</h2>${inner}</section>`;
const hasAbout = pages.some((p) => p.slug === "a-propos");



const topicBoxes = () => (tags.length >= 2 ? `<details class="topics"><summary>Choisir mes sujets (facultatif)</summary><p><small>Sans choix, vous recevez tous les articles.</small></p><div class="topic-list">${tags.slice(0, 12).map((t) => `<label class="chk"><input type="checkbox" name="t_${t.slug}" value="1"> ${esc(t.name)}</label>`).join("")}</div></details>` : "");
const newsletterForm = () => `<form method="post" action="/api/subscribe" class="nl"${RC ? ` data-rc="${esc(RC.siteKey)}" data-action="subscribe"` : ""}>
<label>Recevoir les nouveaux articles<input type="email" name="email" required maxlength="120" placeholder="vous@exemple.fr" autocomplete="email"></label>
${topicBoxes()}<div class="hp" aria-hidden="true"><label>Site<input name="website" tabindex="-1" autocomplete="off"></label></div>
${RC ? '<input type="hidden" name="g-recaptcha-response" value="">' : ""}<button type="submit">S'abonner</button><small>Désinscription en un clic.</small></form>`;

// ---------- Widgets (configurables dans l'admin : côté, ordre, titre, options) ----------
const WCFG = getWidgets();
const clampN = (v, lo, hi, d) => { const n = parseInt(v, 10); return Number.isFinite(n) ? Math.min(hi, Math.max(lo, n)) : d; };
const byYear = new Map();
for (const [ym, ps] of byMonth) { const y = ym.slice(0, 4); byYear.set(y, [...(byYear.get(y) || []), ...ps]); }
const renderWidget = (w) => {
  const title = esc(String(w.title || "").slice(0, 40));
  switch (w.type) {
    case "recent": return widget(title || "Récents", `<ul class="bullets">${posts.slice(0, clampN(w.count, 1, 30, Number(SITE.recent) || 5)).map((p) => `<li><a href="/${p.slug}/">${esc(p.title)}</a></li>`).join("")}</ul>`);
    case "archives": {
      const lim = clampN(w.limit, 0, 200, 0);
      const rows = w.mode === "year" ? [...byYear].map(([y, ps]) => `<li><a href="/archives/#${y}">${y}</a> <small>(${ps.length})</small></li>`) : [...byMonth].map(([ym, ps]) => `<li><a href="/archives/#${ym}">${monthName(ym)}</a> <small>(${ps.length})</small></li>`);
      return widget(title || "Archives", `<ul class="bullets">${(lim ? rows.slice(0, lim) : rows).join("")}</ul>${lim && rows.length > lim ? '<p><a class="more" href="/archives/">Toutes les archives →</a></p>' : ""}`);
    }
    case "albums": return ALBUMS.length ? widget(title || "Albums", `<ul class="bullets">${ALBUMS.slice(0, clampN(w.limit, 1, 30, 8)).map((a) => `<li><a href="/albums/${a.slug}/">${esc(a.title)}</a> <small>(${a.images.length})</small></li>`).join("")}</ul>`) : "";
    case "links": return (SITE.links || []).length ? widget(title || "Liens", `<ul class="bullets">${SITE.links.map((l) => `<li><a rel="noopener" href="${esc(safeUrl(l.url))}">${esc(l.name)}</a></li>`).join("")}</ul>`) : "";
    case "author": return widget(title || "Auteur", `<div class="about">${avatarUrl ? `<img class="avatar" src="${avatarUrl}" alt="" width="64" height="64" loading="lazy" decoding="async">` : ""}<p>${esc(SITE.description)}${hasAbout ? ' <a href="/a-propos/">Profil</a>' : ""}</p></div>`);
    case "newsletter": return SITE.newsletter ? widget(title || "Newsletter", newsletterForm()) : "";
    case "tags": {
      const list = (w.sort === "count" ? tags : [...tags].sort((a, b) => a.name.localeCompare(b.name))).slice(0, clampN(w.limit, 0, 200, 0) || undefined);
      return widget(title || "Tags", `<div class="tags">${list.map((t) => `<a class="tag" href="/tags/${t.slug}/">${esc(t.name)} <small>${t.posts.length}</small></a>`).join("") || "<small>Aucun tag</small>"}</div>`);
    }
    case "follow": return widget(title || "Suivre", `<ul class="bullets"><li><a href="/feed.xml">Flux RSS</a></li>${(SITE.social || []).map((s) => `<li><a rel="me noopener" href="${esc(safeUrl(s.url))}">${esc(s.name)}</a></li>`).join("")}</ul>`);
    case "text": return String(w.body || "").trim() ? widget(title, `<div class="wtext">${enhance(markdown(String(w.body).slice(0, 3000)))}</div>`) : "";
    default: return "";
  }
};
const sideHtml = (side) => WCFG.widgets.filter((w) => w.side === side).map(renderWidget).filter(Boolean).join("\n");
const SIDE = { left: sideHtml("left"), right: sideHtml("right") + AFF.sidebar() + plugBlocks("sidebar", (id, title, html) => `<section class="widget plugin-block" data-plugin="${id}">${title ? `<h2>${esc(title)}</h2>` : ""}${html}</section>`) };
const sidebarLeft = () => (SIDE.left ? `<aside class="side-left">\n${SIDE.left}\n</aside>` : "");
const sidebarRight = () => (SIDE.right ? `<aside class="side-right">\n${SIDE.right}\n</aside>` : "");


const ldJson = (o) => `<script type="application/ld+json">${JSON.stringify(o).replace(/</g, "\\u003c")}</script>`;
// Balises de vérification de propriété (Search Console, Bing Webmaster, Yandex, Pinterest) : le code seul est enregistré, la balise est reconstruite ici
const VERIFY = { google: "google-site-verification", bing: "msvalidate.01", yandex: "yandex-verification", pinterest: "p:domain_verify" };
const verifyMeta = () => (SEOON ? Object.entries(VERIFY).filter(([k]) => SX.verify[k]).map(([k, n]) => `<meta name="${n}" content="${esc(SX.verify[k])}">\n`).join("") : "");
const seo = ({ title, description, path, type = "website", ld, published, modified, tags = [], md, noindex = false, nofollow = false, robots = "", image, locale = DEF_LOCALE, ogTitle = "", ogDescription = "" }) => `<meta name="author" content="${esc(author)}">
${verifyMeta()}
<meta name="robots" content="${robots || (noindex ? "noindex,nofollow,noarchive" : nofollow ? "index,nofollow,max-snippet:-1,max-image-preview:large" : "index,follow,max-snippet:-1,max-image-preview:large")}">
<meta property="og:site_name" content="${esc(SITE.title)}">
<meta property="og:type" content="${type}">
<meta property="og:title" content="${esc(ogTitle || title)}">
<meta property="og:description" content="${esc(ogDescription || description)}">
<meta property="og:url" content="${SITE.url}${path}">
<meta property="og:locale" content="${locale}">
${ogUrl(image) ? `<meta property="og:image" content="${SITE.url}${ogUrl(image)}">\n` : ""}${published ? `<meta property="article:published_time" content="${published}">
<meta property="article:author" content="${esc(author)}">
${modified ? `<meta property="article:modified_time" content="${modified}">\n` : ""}${tags.slice(0, 6).map((t) => `<meta property="article:tag" content="${esc(t)}">\n`).join("")}` : ""}${ogUrl(image) ? `<meta property="og:image:alt" content="${esc(title)}">\n${OG.has(image) ? '<meta property="og:image:width" content="1200">\n<meta property="og:image:height" content="630">\n' : ""}` : ""}<meta name="twitter:card" content="${hasMedia(image) || OG.has(image) || HEADER_IMG ? "summary_large_image" : "summary"}">
${SEOON && SX.social.twitter ? `<meta name="twitter:site" content="${esc(SX.social.twitter)}">\n` : ""}${md && GEO.markdown ? `<link rel="alternate" type="text/markdown" href="${md}" title="Version Markdown">\n` : ""}${GEO.llms ? '<link rel="alternate" type="text/markdown" href="/llms.txt" title="llms.txt">\n' : ""}${ld && SEOON ? ldJson(ld) : ""}`;

// Bandeau d'annonce (réglages) : visible entre les dates « du » et « au » incluses (jour de Paris)
const announceBar = () => {
  const a = SITE.announce, day = todayParis();
  if (!a?.enabled || !a.text || (a.from && day < a.from) || (a.to && day > a.to)) return "";
  const text = esc(a.text), url = a.url && /^(https?:\/\/[^\s"'<>]+|\/[^\s"'<>]*)$/.test(a.url) ? esc(a.url) : "";
  return `<div class="announce" role="note"><div class="wrap">${url ? `<a href="${url}">${text}</a>` : text}</div></div>\n`;
};
const footerHtml = () => `<span>© ${new Date().getFullYear()} ${esc(SITE.title)}${pages.some((x) => x.slug === "confidentialite") ? ' · <a href="/confidentialite/">Confidentialité</a>' : ""}${pages.some((x) => x.slug === "mentions-legales") ? ' · <a href="/mentions-legales/">Mentions légales</a>' : ""}${AFF.on && AFF.cfg.shop.enabled ? ' · <a href="/boutique/">Boutique</a>' : ""}${AFF.on && AFF.cfg.placements.hardwarePage ? ' · <a href="/materiel-recommande/">Matériel recommandé</a>' : ""}${AFF.on && AFF.cfg.legal.enabled && AFF.cfg.legal.footerLink ? ' · <a href="/programme-affiliation-amazon/">Programme Amazon</a>' : ""}</span><span><a href="/feed.xml">RSS</a> · <a href="/sitemap.xml">Plan du site</a> · <a href="/.well-known/security.txt">security.txt</a></span>${LANG_NAV}${plugBlocks("footer")}`;
// Corps de la page (entre <body> et les scripts) : le gabarit du thème, rempli avec des emplacements produits ici, jamais par le thème
const shell = (body, path, title) => {
  const left = sidebarLeft(), right = sidebarRight();
  return THEME.layout.render({
    vars: { "site.title": SITE.title, "site.description": SITE.description, "site.url": SITE.url, "site.lang": SITE.lang, year: String(new Date().getFullYear()), path, "page.title": title, theme: "", "theme.url": THEME_URL,
      layout_class: `layout${left ? "" : " no-left"}${right ? "" : " no-right"}` },
    slots: { announce: announceBar(), logo: logoUrl ? `<img class="logo" src="${logoUrl}" alt="" height="36">` : '<span class="prompt">&gt;_</span>', banner: HEADER_IMG ? coverHtml(HEADER_IMG, null, "100vw", "") : "",
      nav: menuHtml(path), sidebar_left: left, sidebar_right: right, content: body, footer: footerHtml() },
  });
};
const pageRaw = ({ title, description, body, path, head = "", lang = SITE.lang, canonical }) => `<!doctype html>
<html lang="${lang}"${dirAttr(lang)}>
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${esc(title)}</title>
<meta name="description" content="${esc(description)}">
<meta name="color-scheme" content="dark light">
<link rel="canonical" href="${esc(canonical || SITE.url + path)}">
${head}
<link rel="icon" href="/favicon.svg" type="image/svg+xml">
<link rel="icon" href="/favicon.ico" sizes="48x48">
<link rel="alternate" type="application/rss+xml" title="${esc(SITE.title)}" href="/feed.xml">
<link rel="alternate" type="application/feed+json" title="${esc(SITE.title)} (JSON Feed)" href="/feed.json">
<link rel="alternate" type="application/rss+xml" title="${esc(SITE.title)} — commentaires" href="/comments.xml">
<script src="${jsUrl("/themetoggle.js")}"></script>
<link rel="stylesheet" href="/style.css?v=${cssVersion}">
${(body + SIDE.left + SIDE.right).includes('class="aff') ? `<link rel="stylesheet" href="/aff.css?v=${hashOf("aff.css")}">\n` : ""}
${themeCss ? `<link rel="stylesheet" href="/theme.css?v=${themeCss.v}">\n` : ""}${THEME.css ? `<link rel="stylesheet" href="${THEME_URL}style.css?v=${THEME.cssHash}">\n` : ""}${ADS ? `<meta name="adsense-client" content="${esc(ADS.client)}"><meta name="google-adsense-account" content="${esc(ADS.client)}">\n` : ""}
${PLUGIN_HEAD}</head>
<body>
${shell(body, path, title)}
${["/top.js", FEAT.suggest && "/suggest.js", FEAT.helpful && body.includes('class="helpful"') && "/helpful.js", body.includes('class="code"') && "/code.js", body.includes('<article class="post"') && "/reader.js", body.includes('class="cform') && "/cpreview.js", body.includes('class="gallery"') && "/lightbox.js", RC && (body.includes('class="cform') || body.includes('data-rc=') || sidebarLeft().includes('data-rc=') || sidebarRight().includes('data-rc=')) && "/captcha.js", ADS && "/ads.js", (body + SIDE.left + SIDE.right).includes('data-aff="') && "/aff.js"].filter(Boolean).map((u) => `<script src="${jsUrl(u)}" defer></script>\n`).join("")}</body>
</html>
`;

const page = (o) => localize(pageRaw(o), o.lang ?? SITE.lang);   // « fr » : gabarit tel quel ; autre langue : phrases de l'interface traduites

const write =(path, html) => {
  const dir = join(OUT, path.replace(/^\/+|\/+$/g, ""));
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, "index.html"), html);
};

// ---------- Commentaires (un niveau de réponses) ----------
const replyForm = (slug, parent) => `<form method="post" action="/api/comments" class="cform${parent ? " small" : ""}"${parent ? "" : ' id="cform"'}${RC ? ` data-rc="${esc(RC.siteKey)}"` : ""}>
<input type="hidden" name="slug" value="${esc(slug)}">${parent ? `<input type="hidden" name="parent" value="${parent}">` : ""}
<label>Nom<input name="name" required maxlength="60" autocomplete="name"></label>
<label>E-mail (jamais publié)<input type="email" name="email" maxlength="120" autocomplete="email"></label>
<label class="chk"><input type="checkbox" name="notify" value="1"> Me prévenir par e-mail des réponses (nécessite l'e-mail)</label>
<label>${parent ? "Votre réponse" : "Message"}<textarea name="body" required minlength="3" maxlength="2000" rows="${parent ? 3 : 5}"></textarea></label>
<div class="hp" aria-hidden="true"><label>Site<input name="website" tabindex="-1" autocomplete="off"></label></div>
${RC ? '<input type="hidden" name="g-recaptcha-response" value="">' : ""}<button type="submit">${parent ? "Répondre" : "Envoyer"}</button> <small>Publié après modération.</small>${RC ? '<small class="rc-note">Protégé par reCAPTCHA : <a href="https://policies.google.com/privacy" rel="noopener">confidentialité</a> et <a href="https://policies.google.com/terms" rel="noopener">conditions</a> de Google.</small>' : ""}
</form>`;
// Corps d'un commentaire : texte échappé, `code`, liens http(s) cliquables (nofollow ugc), retours à la ligne
const fmtComment = (t) => esc(t)
  .replace(/`([^`\n]{1,200})`/g, "<code>$1</code>")
  .replace(/(https?:\/\/[^\s<]+[^\s<.,;:!?)\]'"])/g, (u) => `<a href="${u}" rel="nofollow ugc noopener" target="_blank">${u.length > 60 ? u.slice(0, 57) + "…" : u}</a>`)
  .replace(/\n/g, "<br>");
const avatarOf = (name) => { let h = 0; for (const ch of name) h = (h * 31 + ch.codePointAt(0)) % 8; return `<span class="cav cav-${h}" aria-hidden="true">${esc([...name.trim()][0]?.toUpperCase() || "?")}</span>`; };
// Arbre de discussion (jusqu'à 4 niveaux). Un commentaire dont le parent n'est pas publié remonte au premier niveau.
const commentTree = (list) => {
  const ids = new Set(list.map((c) => c.id)), byParent = new Map(), top = [];
  for (const c of list) {
    if (c.parent_id && ids.has(c.parent_id)) { if (!byParent.has(c.parent_id)) byParent.set(c.parent_id, []); byParent.get(c.parent_id).push(c); }
    else top.push(c);
  }
  return { top, byParent };
};
const commentLi = (slug, c, byParent, depth = 0, canReply = true) => {
  const kids = byParent.get(c.id) || [];
  return `<li id="c${c.id}"${c.is_author ? ' class="by-author"' : ""}><div class="meta">${avatarOf(c.name)}<strong>${esc(c.name)}</strong>${c.is_author ? '<span class="badge-author">Auteur</span>' : ""}<a href="#c${c.id}"><time datetime="${new Date(c.created_at * 1000).toISOString()}">${new Date(c.created_at * 1000).toISOString().slice(0, 10)}</time></a></div>
<p>${fmtComment(c.body)}</p>
${canReply ? `<details class="reply"><summary>Répondre</summary>${replyForm(slug, c.id)}</details>` : ""}
${kids.length ? `<ol class="clist replies d${Math.min(depth + 1, 3)}">${kids.map((k) => commentLi(slug, k, byParent, depth + 1, canReply)).join("")}</ol>` : ""}</li>`;
};
const commentsHtml = (p) => {
  const closeDays = Number(SITE.comments?.closeAfterDays || 0);
  const old = closeDays > 0 && (Date.parse(todayParis()) - Date.parse(p.date)) / 864e5 > closeDays;
  const list = comments.get(p.slug) || [], { top, byParent } = commentTree(list);
  const closed = !p.comments || old;
  const listHtml = top.length ? `<ol class="clist">${top.map((c) => commentLi(p.slug, c, byParent, 0, !closed)).join("")}</ol>` : "";
  if (closed) return `<section class="comments" id="comments">${list.length ? `<h2>Commentaires (${list.length})</h2>${listHtml}` : ""}<p class="muted">Les commentaires sont fermés pour cet article.</p></section>`;
  return `<section class="comments" id="comments"><h2>Commentaires (${list.length})</h2>
${listHtml || '<p class="muted">Aucun commentaire pour le moment.</p>'}
<h3>Laisser un commentaire</h3>
${replyForm(p.slug, null)}</section>`;
};

// ---------- Cartes de partage (Open Graph) : 1200x630 générées pour les articles sans image à la une ----------
if (!PREVIEW) {
  let sharp = null;
  try { sharp = (await import("sharp")).default; } catch { /* sharp absent : image de repli */ }
  if (sharp) {
    const cache = join(DATA, "og-cache"), [c1, c2] = ACCENT ? [ACCENT[0], ACCENT[1]] : ["#3ddc84", "#4cc2ff"];
    mkdirSync(cache, { recursive: true });
    rmSync(join(ROOT, ".og-tmp"), { recursive: true, force: true });
    mkdirSync(join(ROOT, ".og-tmp"), { recursive: true });
    const wrap = (t) => { const lines = []; let cur = ""; for (const w of t.split(new RegExp(String.fromCharCode(92)+"s+"))) { if ((cur + " " + w).trim().length > 26 && cur) { lines.push(cur); cur = w; } else cur = (cur + " " + w).trim(); } if (cur) lines.push(cur); return lines.slice(0, 4).map((l, i, a) => (i === 3 && lines.length > 4 ? l.slice(0, 23) + "…" : l)); };
    for (const p of posts) {
      if (hasMedia(p.image)) continue;
      const key = createHash("sha256").update([p.title, p.date, SITE.title, c1, c2].join("|")).digest("hex").slice(0, 24), file = join(cache, key + ".png");
      try {
        if (!existsSync(file)) {
          const ls = wrap(p.title);
          const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="1200" height="630"><rect width="1200" height="630" fill="#0b0f14"/><rect x="0" y="0" width="16" height="630" fill="${c1}"/><text x="80" y="110" font-family="DejaVu Sans Mono, monospace" font-size="34" fill="${c1}">&gt;_ ${esc(SITE.title)}</text>${ls.map((l, i) => `<text x="80" y="${230 + i * 84}" font-family="DejaVu Sans, sans-serif" font-weight="700" font-size="68" fill="#e6edf3">${esc(l)}</text>`).join("")}<text x="80" y="560" font-family="DejaVu Sans Mono, monospace" font-size="30" fill="${c2}">${esc(p.date)} · ${p.minutes} min</text></svg>`;
          await sharp(Buffer.from(svg)).png({ compressionLevel: 9 }).toFile(file);
        }
        mkdirSync(join(ROOT, ".og-tmp", "og"), { recursive: true });
        copyFileSync(file, join(ROOT, ".og-tmp", "og", p.slug + ".png"));
        OG.add(p.slug);
      } catch { /* carte facultative */ }
    }
  }
}

// ---------- Génération ----------
mkdirSync(OUT, { recursive: true });
if (!PREVIEW) {
  if (existsSync(join(ROOT, ".og-tmp", "og"))) { cpSync(join(ROOT, ".og-tmp", "og"), join(OUT, "og"), { recursive: true }); }
  rmSync(join(ROOT, ".og-tmp"), { recursive: true, force: true });
}
if (existsSync(join(ROOT, "static"))) cpSync(join(ROOT, "static"), OUT, { recursive: true });
if (PLG_CSS.length) { mkdirSync(join(OUT, "plugins"), { recursive: true }); for (const c of PLG_CSS) writeFileSync(join(OUT, "plugins", `${c.id}.css`), c.css); }   // feuilles de style des plugins tiers (permission site-style), liées avec ?v=
if (!PREVIEW && existsSync(join(ROOT, "media"))) cpSync(join(ROOT, "media"), join(OUT, "media"), { recursive: true });
if (themeCss) writeFileSync(join(OUT, "theme.css"), themeCss.css);
copyThemeAssets(THEME, OUT);
if (logoName) {
  mkdirSync(join(OUT, "assets"), { recursive: true });
  copyFileSync(join(DATA, "logo", logoName), join(OUT, "assets", logoName));
}
if (avatar) {
  mkdirSync(join(OUT, "assets"), { recursive: true });
  if (avatarBuf) writeFileSync(join(OUT, "assets", "avatar.webp"), avatarBuf);
  else copyFileSync(join(DATA, "avatars", avatar), join(OUT, "assets", `avatar${avatar.slice(avatar.lastIndexOf("."))}`));
}

const todayIso = new Date().toISOString().slice(0, 10);
// Date de dernière modification réelle (fichier source), sans dépasser aujourd'hui ; la date de publication sert de plancher
const modOf = (dir, p) => { try { const d = lstatSync(join(ROOT, dir, `${p.slug}.md`)).mtime.toISOString().slice(0, 10); return d > todayIso ? todayIso : d > (p.date || "") ? d : p.date || d; } catch { return p.date || todayIso; } };
const postMod = new Map(posts.map((p) => [p.slug, modOf("posts", p)]));
const person = { "@type": "Person", name: author, url: `${SITE.url}/`, ...(SEOON && SX.social.profiles.length ? { sameAs: SX.social.profiles } : {}), ...(logoUrl || avatarUrl ? { image: SITE.url + (logoUrl || avatarUrl) } : {}) };

// Listes paginées (accueil, tags)
// « Les plus lus » : affiché seulement quand il y a assez de lectures (au moins 2 articles à 5 lectures ou plus sur 30 jours)
const popularBox = () => {
  const top = posts.filter((p) => (views30.get(p.slug) || 0) >= 5).sort((a, b) => views30.get(b.slug) - views30.get(a.slug)).slice(0, 3);
  return top.length >= 2 ? `<aside class="popular" aria-labelledby="pop-h"><h2 id="pop-h">Les plus lus</h2><ol>${top.map((p) => `<li><a href="/${p.slug}/">${esc(p.title)}</a><small>${p.date} · ${p.minutes} min</small></li>`).join("")}</ol></aside>` : "";
};
function paginated({ base, items, title, description, heading, crumbs, ld, feed, extra = "", noindex = false }) {
  const total = Math.max(1, Math.ceil(items.length / PER_PAGE));
  for (let n = 1; n <= total; n++) {
    const chunk = items.slice((n - 1) * PER_PAGE, n * PER_PAGE);
    const path = pageUrl(base, n);
    write(path, page({
      title: n === 1 ? title : `${title} — page ${n}`, description, path,
      head: seo({ title, description, path, ld, robots: noindex ? "noindex,follow" : "" }) + (feed ? `
<link rel="alternate" type="application/rss+xml" title="${esc(title)}" href="${feed}">` : ""),
      body: `${crumbs ? breadcrumb(crumbs) : ""}${heading ? `<h1>${heading}</h1>` : base === "/" ? `<h1 class="sr">${esc(SITE.title)}</h1>` : ""}${base === "/" && n === 1 ? popularBox() + AFF.home() : ""}${chunk.map(postCard).join("\n") || "<p>Aucun article.</p>"}${n === 1 ? extra : ""}${pagination(base, n, total)}`,
    }));
  }
}

paginated({
  base: "/", items: [...posts.filter((p) => p.pinned), ...posts.filter((p) => !p.pinned)], title: (SEOON && SX.homeTitle) || SITE.title, description: (SEOON && SX.homeDescription) || SITE.description,
  ld: { "@context": "https://schema.org", "@graph": [
    { "@type": "WebSite", "@id": `${SITE.url}/#website`, name: SITE.title, description: SITE.description, url: `${SITE.url}/`, inLanguage: SITE.lang, publisher: person, potentialAction: { "@type": "SearchAction", target: { "@type": "EntryPoint", urlTemplate: `${SITE.url}/recherche/?q={search_term_string}` }, "query-input": "required name=search_term_string" } },
    { "@type": "Blog", name: SITE.title, description: SITE.description, url: `${SITE.url}/`, inLanguage: SITE.lang, publisher: person, isPartOf: { "@id": `${SITE.url}/#website` } },
  ] },
});

// Sommaire automatique (3 titres ou plus) et boîte « série d'articles »
// Partage sans traceur : simples liens + copie du lien (reader.js)
const shareBar = (p) => {
  const u = `${SITE.url}/${p.slug}/`, e = encodeURIComponent(u), t = encodeURIComponent(p.title);
  return `<div class="share" role="group" aria-label="Partager l'article"><span>Partager</span><button type="button" data-copy-link="${esc(u)}">Copier le lien</button>${[["LinkedIn", `https://www.linkedin.com/sharing/share-offsite/?url=${e}`], ["X", `https://x.com/intent/post?url=${e}&amp;text=${t}`], ["Facebook", `https://www.facebook.com/sharer/sharer.php?u=${e}`], ["Bluesky", `https://bsky.app/intent/compose?text=${t}%20${e}`], ["Mastodon", `https://toot.kytta.dev/?text=${t}%20${e}`], ["WhatsApp", `https://wa.me/?text=${t}%20${e}`], ["Telegram", `https://t.me/share/url?url=${e}&amp;text=${t}`], ["Reddit", `https://www.reddit.com/submit?url=${e}&amp;title=${t}`]].map(([n, h]) => `<a href="${h}" target="_blank" rel="noopener noreferrer" aria-label="Partager sur ${n}">${n}</a>`).join("")}<a href="mailto:?subject=${t}&amp;body=${e}">E-mail</a><button type="button" data-native-share="${esc(u)}" hidden>Partager…</button></div>
`;
};
const REACTIONS = [["👍", "J'aime"], ["❤️", "Coup de cœur"], ["🔥", "Top"], ["💡", "Instructif"]];
const reactionsBox = (p) => `<section class="reactions" data-slug="${esc(p.slug)}" aria-labelledby="rx-t"><div class="rx-head"><strong id="rx-t">Cet article vous a plu ?</strong><span>Un clic suffit, c'est anonyme.</span></div><div class="rx-row" role="group" aria-label="Réagir à l'article">${REACTIONS.map(([e, l]) => `<button type="button" data-e="${e}" aria-pressed="false"><span class="rx-e" aria-hidden="true">${e}</span><span class="rx-l">${l}</span><span class="n"></span></button>`).join("")}</div><span class="rmsg" role="status"></span></section>`;
// Relecture : remarques adressées à l'auteur depuis le lien secret
const reviewForm = (path) => {
  const token = path.split("/").filter(Boolean).pop();
  return `<form class="rvform" method="post" action="/api/review"><h2>Une remarque pour l'auteur ?</h2><input type="hidden" name="t" value="${esc(token)}"><label>Votre nom<input name="name" maxlength="60" autocomplete="name"></label><label>Passage concerné (facultatif)<input name="quote" maxlength="300"></label><label>Remarque<textarea name="body" rows="4" required minlength="3" maxlength="2000"></textarea></label><div class="hp" aria-hidden="true"><label>Site<input name="website" tabindex="-1" autocomplete="off"></label></div><button type="submit">Envoyer la remarque</button></form>`;
};
const toc = (html) => {
  const hs = [...html.matchAll(/<h([23]) id="([^"]+)">(.*?)<\/h\1>/g)];
  return hs.length < 3 ? "" : `<nav class="toc" aria-label="Sommaire"><strong>Sommaire</strong><ol>${hs.map(([, lvl, id, inner]) => `<li class="l${lvl}"><a href="#${id}">${inner.replace(/<[^>]+>/g, "")}</a></li>`).join("")}</ol></nav>`;
};
const seriesMap = new Map();
for (const p of [...posts].reverse()) if (p.series) seriesMap.set(p.series, [...(seriesMap.get(p.series) || []), p]);
const seriesBox = (p) => {
  const list = p.series ? seriesMap.get(p.series) || [] : [];
  return list.length < 2 ? "" : `<aside class="series"><strong>Série : <a href="/series/${slugify(p.series)}/">${esc(p.series)}</a> — article ${list.findIndex((x) => x.slug === p.slug) + 1}/${list.length}</strong><ol>${list.map((x) => x.slug === p.slug ? `<li aria-current="true"><b>${esc(x.title)}</b></li>` : `<li><a href="/${x.slug}/">${esc(x.title)}</a></li>`).join("")}</ol></aside>`;
};

// « À lire aussi » : articles partageant le plus de tags (ou la même série), jamais l'article lui-même
const related = (p) => {
  const mine = new Set(p.tags.map((t) => slugify(t)).filter(Boolean));
  return posts.filter((o) => o.slug !== p.slug)
    .map((o) => ({ o, n: o.tags.filter((t) => mine.has(slugify(t))).length + (p.series && o.series === p.series ? 2 : 0) }))
    .filter((x) => x.n > 0).sort((a, b) => b.n - a.n || b.o.date.localeCompare(a.o.date)).slice(0, 3).map((x) => x.o);
};
// « À lire ensuite » : suite de la série si elle existe, sinon l'article le plus proche
const nextUp = (p) => {
  const list = p.series ? seriesMap.get(p.series) || [] : [], i = list.findIndex((x) => x.slug === p.slug);
  if (i >= 0 && list[i + 1]) return { o: list[i + 1], label: "Suite de la série « " + p.series + " »" };
  const r = related(p)[0];
  return r ? { o: r, label: "À lire ensuite" } : null;
};
const nextUpBox = (p) => {
  const n = nextUp(p);
  return n ? `<aside class="nextup" aria-label="À lire ensuite"><span class="nu-l">${esc(n.label)}</span><a class="nu-t" href="/${n.o.slug}/">${esc(n.o.title)}</a><p>${esc((n.o.description || n.o.excerpt || "").slice(0, 160))}</p><a class="nu-b" href="/${n.o.slug}/">Lire l'article →</a></aside>` : "";
};
// Ancre « # » à droite des titres h2/h3 : lien direct vers la section (copié par reader.js)
const anchored = (html) => html.replace(/<h([23]) id="([^"]+)">([\s\S]*?)<\/h\1>/g, (all, l, id, inner) => `<h${l} id="${id}">${inner}<a class="hanchor" href="#${id}" aria-label="Lien vers cette section">#</a></h${l}>`);
// Inscription à la newsletter en fin d'article (si la newsletter est activée dans Réglages) : le moment où le lecteur a fini de lire
const newsletterEnd = () => (SITE.newsletter ? `<section class="nl-end" aria-labelledby="nl-end-h"><h2 id="nl-end-h">Recevoir les prochains articles</h2><p>Un e-mail à chaque nouvel article, sans publicité. Désinscription en un clic.</p>${newsletterForm()}</section>` : "");
const relatedBox = (p) => { const r = related(p).filter((o) => o.slug !== nextUp(p)?.o.slug); return r.length ? `<aside class="related" aria-labelledby="rel-h"><h2 id="rel-h">À lire aussi</h2><ul>${r.map((o) => `<li><a href="/${o.slug}/">${esc(o.title)}</a><small>${o.date} · ${o.minutes} min</small></li>`).join("")}</ul></aside>` : ""; };

// Journal des mises à jour visibles (éditeur : « Note de mise à jour »)
const updatesBox = (p) => {
  const last = (p.changes || []).at(-1);
  return last ? `<details class="changes"><summary>Mis à jour le <time datetime="${last[0]}">${last[0]}</time> : ${esc(last[1])}</summary><ul>${[...p.changes].reverse().map((c) => `<li><time datetime="${c[0]}">${c[0]}</time> — ${esc(c[1])}</li>`).join("")}</ul></details>` : "";
};
// « Cet article vous a aidé ? » (Réglages) : géré par /helpful.js, avis anonyme avec commentaire facultatif
const helpfulBox = (p) => `<aside class="helpful" data-slug="${esc(p.slug)}" aria-label="Votre avis sur l'article"><strong>Cet article vous a aidé ?</strong><div class="hp-row"><button type="button" data-v="1">👍 Oui</button><button type="button" data-v="0">👎 Non</button></div><form class="hp-form" hidden><label>Un commentaire ? (facultatif, anonyme)<textarea maxlength="300" rows="3"></textarea></label><button type="submit">Envoyer</button></form><span class="hp-msg" role="status"></span></aside>`;
function postPage(p, { path, preview = false, prev, next }) {
  const t0 = p.tags.find((t) => slugify(t));
  const crumbs = [["Accueil", "/"], ...(t0 ? [[t0, `/tags/${slugify(t0)}/`]] : []), [p.title, path]];
  const M = SEOON ? resolveMeta(p, SX, SITE) : null, desc = M ? M.description : p.description || p.excerpt || SITE.description;
  return page({
    title: M ? M.title : `${p.title} — ${SITE.title}`, description: desc, path, canonical: canonicalOf(M),
    head: (preview ? "" : hreflang(p.slug)) + seo({ title: M ? M.shortTitle : p.title, description: desc, path, type: "article", published: p.date, modified: postMod.get(p.slug), tags: p.tags, md: preview ? undefined : `/${p.slug}/index.md`, image: M?.image && hasMedia(M.image) ? M.image : hasMedia(p.image) ? p.image : p.slug, noindex: preview || Boolean(M?.noindex), nofollow: Boolean(M?.nofollow), ogTitle: M?.ogTitle, ogDescription: M?.ogDescription, ld: preview ? undefined : { "@context": "https://schema.org", "@graph": [
      { "@type": M?.type || "BlogPosting", headline: p.title, description: desc, datePublished: p.date, dateModified: postMod.get(p.slug) || p.date, inLanguage: SITE.lang, articleSection: p.tags[0] || undefined, timeRequired: `PT${Math.max(1, p.minutes || 1)}M`, isPartOf: { "@type": "Blog", name: SITE.title, url: `${SITE.url}/` }, keywords: p.tags.join(", ") || undefined, wordCount: p.text.split(" ").filter(Boolean).length, ...(ogUrl(p.image) ? { image: [`${SITE.url}${ogUrl(p.image)}`] } : {}), author: person, publisher: person, mainEntityOfPage: `${SITE.url}${path}`, url: `${SITE.url}${path}`, commentCount: commentCount(p.slug) },
      crumbLd(crumbs),
      ...(SX.schema.faq && (p.faq ??= faqOf(p.body)).length >= 2 ? [{ "@type": "FAQPage", mainEntity: p.faq.map((q) => ({ "@type": "Question", name: q.q, acceptedAnswer: { "@type": "Answer", text: q.a } })) }] : []),
    ] } }),
    body: `${preview ? `<p class="preview-banner" role="note">Version de relecture — ${p.draft ? "brouillon non publié" : p.scheduled ? `publication programmée le ${p.date}` : "article publié"}. Ne pas diffuser ce lien.</p>` : breadcrumb(crumbs)}${preview ? "" : langSwitch(p.slug, DEF)}<article class="post"><h1>${esc(p.title)}</h1>
${meta(p)}${updatesBox(p)}${staleNote(p)}
${preview ? "" : shareBar(p)}${hasMedia(p.image) ? `<figure class="hero${fpClass(p)}">${coverHtml(p.image, null, "(max-width: 1100px) 100vw, 800px", p.title).replace('loading="lazy"', 'loading="eager" fetchpriority="high"')}</figure>` : ""}
${seriesBox(p)}${toc(p.html)}${preview ? anchored(p.html) : affBody(p, anchored(p.html))}
<div class="tags">${tagLinks(p)}</div>${preview ? "" : reactionsBox(p)}${preview || !FEAT.helpful ? "" : helpfulBox(p)}${preview ? "" : plugBlocks("post-end")}</article>${preview ? reviewForm(path) : ""}
${preview ? "" : `${nextUpBox(p)}${relatedBox(p)}${newsletterEnd()}<nav class="pager" aria-label="Articles">${prev ? `<a href="/${prev.slug}/">← ${esc(prev.title)}</a>` : "<span></span>"}${next ? `<a href="/${next.slug}/">${esc(next.title)} →</a>` : ""}</nav>
${ADS?.slot ? `<aside class="adslot" aria-label="Publicité"><ins class="adsbygoogle" data-ad-client="${esc(ADS.client)}" data-ad-slot="${esc(ADS.slot)}" data-ad-format="auto" data-full-width-responsive="true"></ins></aside>` : ""}
${commentsHtml(p)}`}`,
  });
}
posts.forEach((p, i) => write(p.slug, postPage(p, { path: `/${p.slug}/`, prev: posts[i + 1], next: posts[i - 1] })));

// Versions traduites : même habillage, contenu traduit, canonical propre à chaque langue, liens hreflang réciproques
for (const [l, map] of TR) {
  const info = langInfo(l, LC); LOCALE = intlLocale(l, LC);
  for (const [slug, t] of map) {
    const path = `/${l}/${slug}/`, orig = posts.find((x) => x.slug === slug), desc = t.description || t.excerpt || SITE.description, img = hasMedia(orig.image) ? orig.image : slug;
    write(`${l}/${slug}`, page({
      lang: l, title: `${t.title} — ${SITE.title}`, description: desc, path,
      head: hreflang(slug) + seo({ title: t.title, description: desc, path, type: "article", published: orig.date, modified: postMod.get(slug), tags: orig.tags, image: img, locale: info.locale, noindex: SEOON && Boolean(orig.seo?.noindex), ld: { "@context": "https://schema.org", "@type": "BlogPosting", headline: t.title, description: desc, datePublished: orig.date, dateModified: postMod.get(slug) || orig.date, inLanguage: l, isPartOf: { "@type": "Blog", name: SITE.title, url: `${SITE.url}/` }, keywords: orig.tags.join(", ") || undefined, author: person, publisher: person, mainEntityOfPage: `${SITE.url}${path}`, url: `${SITE.url}${path}`, translationOfWork: { "@type": "CreativeWork", url: `${SITE.url}/${slug}/`, inLanguage: DEF }, ...(ogUrl(img) ? { image: [`${SITE.url}${ogUrl(img)}`] } : {}) } }),
      body: `${langSwitch(slug, l)}<article class="post"><h1>${esc(t.title)}</h1>
<div class="meta"><time datetime="${orig.date}">${fmt(orig.date)}</time><span>${t.minutes} min de lecture</span></div>
${hasMedia(orig.image) ? `<figure class="hero${fpClass(orig)}">${coverHtml(orig.image, null, "(max-width: 1100px) 100vw, 800px", t.title).replace('loading="lazy"', 'loading="eager" fetchpriority="high"')}</figure>` : ""}
${toc(t.html)}${affBody(orig, anchored(t.html), l)}
<p class="muted"><em><a href="/${slug}/" hreflang="${DEF}" lang="${DEF}">Traduction automatique — lire l'original</a></em></p></article>`,
    }));
  }
  // Accueil de la langue : liste des articles traduits (point d'entrée pour les lecteurs et les moteurs)
  const list = [...map.entries()].map(([slug, t]) => ({ slug, t, orig: posts.find((x) => x.slug === slug) })).sort((x, y) => (y.orig.date > x.orig.date ? 1 : -1));
  write(l, page({
    lang: l, title: `${SITE.title} — ${info.native}`, description: SITE.description, path: `/${l}/`,
    head: seo({ title: SITE.title, description: SITE.description, path: `/${l}/`, locale: info.locale }),
    body: `<h1>${esc(SITE.title)} — ${esc(info.native)}</h1>\n<ul class="postlist">${list.map(({ slug, t, orig }) => `<li><a href="/${l}/${slug}/">${esc(t.title)}</a> <time datetime="${orig.date}">${fmt(orig.date)}</time>${t.description ? `<p class="muted">${esc(t.description)}</p>` : ""}</li>`).join("\n")}</ul>\n<p><a href="/" hreflang="${DEF}" lang="${DEF}">${esc(langName(DEF))}</a></p>`,
  }));
}
LOCALE = intlLocale(DEF, LC);

// Liens de relecture secrets : pages non indexées, y compris pour brouillons et articles programmés
const previews = getPreviews();
for (const p of listItems("post", { drafts: true })) {
  const token = previews[p.slug];
  if (!token || !/^[A-Za-z0-9_-]{20,64}$/.test(token)) continue;
  const q = { ...p }; q.html = glossarize(enhance(q.html));
  write(`relecture/${token}`, postPage(q, { path: `/relecture/${token}/`, preview: true }));
}

for (const p of pages) {
  const crumbs = [["Accueil", "/"], [p.title, `/${p.slug}/`]];
  const M = SEOON ? resolveMeta(p, SX, SITE) : null;
  write(p.slug, page({ title: M ? M.title : `${p.title} — ${SITE.title}`, description: M ? M.description : p.description || p.excerpt || SITE.description, path: `/${p.slug}/`, canonical: canonicalOf(M), head: seo({ title: M ? M.shortTitle : p.title, description: M ? M.description : p.description || SITE.description, path: `/${p.slug}/`, noindex: Boolean(M?.noindex), nofollow: Boolean(M?.nofollow), ogTitle: M?.ogTitle, ogDescription: M?.ogDescription, image: M?.image && hasMedia(M.image) ? M.image : undefined, ld: { "@context": "https://schema.org", ...crumbLd(crumbs) } }), body: `${breadcrumb(crumbs)}<article class="post"><h1>${esc(p.title)}</h1>${p.html}</article>` }));
}

// Pages optionnelles (Réglages) : « Par où commencer », glossaire
const EXTRA = []; // adresses ajoutées au sitemap
const simple = (slug, title, description, inner, noindex = false) => {
  const path = `/${slug}/`, crumbs = [["Accueil", "/"], [title, path]];
  write(slug, page({ title: `${title} — ${SITE.title}`, description, path, head: seo({ title, description, path, noindex, ld: noindex ? undefined : { "@context": "https://schema.org", ...crumbLd(crumbs) } }), body: `${breadcrumb(crumbs)}<h1>${esc(title)}</h1>${inner}` }));
  if (!noindex) EXTRA.push(path);
};
if (FEAT.start) {
  const list = posts.filter((p) => p.start > 0).sort((a, b) => a.start - b.start || b.date.localeCompare(a.date)), intro = SITE.features.start.intro || "";
  simple("commencer", "Par où commencer", intro || "Une sélection d'articles pour découvrir le blog.", `${intro ? `<p>${esc(intro)}</p>` : ""}${list.length ? `<ol class="seriespage">${list.map((x, i) => `<li><span class="sp-n">${i + 1}</span><div><a href="/${x.slug}/">${esc(x.title)}</a><small class="muted">${x.date} · ${x.minutes} min</small>${x.description || x.excerpt ? `<p>${esc((x.description || x.excerpt).slice(0, 180))}</p>` : ""}</div></li>`).join("")}</ol>` : "<p>Aucun article sélectionné pour le moment.</p>"}`);
}
if (GLOSS.length) simple("glossaire", "Glossaire", "Définitions des termes techniques utilisés sur le blog.", `<dl class="glossary">${[...GLOSS].sort((a, b) => a.t.localeCompare(b.t, "fr")).map((g) => `<dt${slugify(g.t) ? ` id="${slugify(g.t)}"` : ""}>${esc(g.t)}</dt><dd>${esc(g.d)}</dd>`).join("")}</dl>`);

// Séries : un index et une page par série (parcours dans l'ordre chronologique)
const SERIES = [...seriesMap].filter(([n, l]) => l.length >= 2 && slugify(n));
if (SERIES.length) {
  write("series", page({ title: `Séries — ${SITE.title}`, description: "Les séries d'articles du blog.", path: "/series/", head: listRobots("series"),
    body: `${breadcrumb([["Accueil", "/"], ["Séries", "/series/"]])}<h1>Séries</h1><ul class="plain">${SERIES.map(([n, l]) => `<li><a href="/series/${slugify(n)}/">${esc(n)}</a> <small class="muted">${l.length} articles</small></li>`).join("")}</ul>` }));
  for (const [n, l] of SERIES) {
    const crumbs = [["Accueil", "/"], ["Séries", "/series/"], [n, `/series/${slugify(n)}/`]];
    write(`series/${slugify(n)}`, page({ title: `Série : ${n} — ${SITE.title}`, description: `Série de ${l.length} articles : ${n}.`, path: `/series/${slugify(n)}/`, head: listRobots("series"),
      body: `${breadcrumb(crumbs)}<h1>Série : ${esc(n)}</h1><p class="muted">${l.length} articles, à lire dans l'ordre.</p><ol class="seriespage">${l.map((x, i) => `<li><span class="sp-n">${i + 1}/${l.length}</span><div><a href="/${x.slug}/">${esc(x.title)}</a><small class="muted">${x.date} · ${x.minutes} min</small>${x.description || x.excerpt ? `<p>${esc((x.description || x.excerpt).slice(0, 180))}</p>` : ""}</div></li>`).join("")}</ol>` }));
  }
}

write("archives", page({
  title: `Archives — ${SITE.title}`, description: "Tous les articles par date.", path: "/archives/", head: listRobots("archives"),
  body: `${breadcrumb([["Accueil", "/"], ["Archives", "/archives/"]])}<h1>Archives</h1>${WCFG.archivesPage === "year"
    ? [...byYear].map(([y, ps]) => `<h2 id="${y}">${y} <small class="muted">(${ps.length})</small></h2><ul class="plain">${ps.map((p, i) => `${i === 0 || p.date.slice(0, 7) !== ps[i - 1].date.slice(0, 7) ? `<li class="anchor" id="${p.date.slice(0, 7)}"></li>` : ""}<li><time datetime="${p.date}">${p.date.slice(5).split("-").reverse().join("/")}</time> <a href="/${p.slug}/">${esc(p.title)}</a></li>`).join("")}</ul>`).join("")
    : [...byMonth].map(([ym, ps]) => `${[...byMonth.keys()].find((k) => k.slice(0, 4) === ym.slice(0, 4)) === ym ? `<span class="anchor" id="${ym.slice(0, 4)}"></span>` : ""}<h2 id="${ym}">${monthName(ym)}</h2><ul class="plain">${ps.map((p) => `<li><time datetime="${p.date}">${p.date.slice(8)}</time> <a href="/${p.slug}/">${esc(p.title)}</a></li>`).join("")}</ul>`).join("")}`,
}));

write("tags", page({
  title: `Tags — ${SITE.title}`, description: "Tous les tags.", path: "/tags/", head: listRobots("tags"),
  body: `${breadcrumb([["Accueil", "/"], ["Tags", "/tags/"]])}<h1>Tags</h1><div class="tags big">${tags.map((t) => `<a class="tag" href="/tags/${t.slug}/">${esc(t.name)} <small>${t.posts.length}</small></a>`).join("")}</div>`,
}));
for (const t of tags)
  paginated({ base: `/tags/${t.slug}/`, items: t.posts, title: `${t.name} — ${SITE.title}`, description: `Articles taggés ${t.name}.`, heading: `Tag : ${esc(t.name)}`, crumbs: [["Accueil", "/"], ["Tags", "/tags/"], [t.name, `/tags/${t.slug}/`]], feed: `/tags/${t.slug}/feed.xml`, extra: AFF.forTag(t), noindex: SEOON && SX.noindex.tags });

// Page « Programme Partenaires Amazon » : créée automatiquement avec le moteur, listée au plan du site
if (AFF.on && AFF.cfg.legal.enabled) simple("programme-affiliation-amazon", AFF.cfg.legal.title || "Programme Partenaires Amazon", "Mention d'affiliation : liens Amazon Partenaires, rémunération, indépendance éditoriale et données.", AFF.legal(SITE.title));

// Boutique (facultative) : rayons d'affiliation générés automatiquement
{ const shop = AFF.shop(); if (shop) simple("boutique", AFF.cfg.shop.title || "Boutique", "Sélection de matériel et de livres pour l'administration système, le réseau et la sécurité.", `${AFF.cfg.shop.intro ? `<p>${esc(AFF.cfg.shop.intro)}</p>` : "<p>Une sélection de catégories de matériel et de livres en rapport avec les sujets du blog. Chaque lien ouvre une recherche sur Amazon.fr : vous comparez et choisissez vous-même.</p>"}${shop}`); }

// Page « Matériel recommandé » (emplacement facultatif)
{ const hw = AFF.hardware(); if (hw) simple("materiel-recommande", "Matériel recommandé", "Sélection de matériel liée aux sujets abordés sur le blog.", `<p>Recherches Amazon.fr associées aux sujets du blog. Liens d'affiliation.</p>${hw}`); }

// Albums photo
if (ALBUMS.length) {
  write("albums", page({
    title: `Albums — ${SITE.title}`, description: "Albums photo.", path: "/albums/",
    body: `${breadcrumb([["Accueil", "/"], ["Albums", "/albums/"]])}<h1>Albums</h1><div class="albums">${ALBUMS.map((a) => {
      const c = albumCover(a), m = MEDIA[c];
      return `<a class="album-card" href="/albums/${a.slug}/"><span class="cover">${m ? imgTag(c, m, "", 480, "(max-width: 600px) 100vw, 320px") : `<img src="/media/${c}" alt="" loading="lazy">`}</span><strong>${esc(a.title)}</strong><small>${a.images.length} photo${a.images.length > 1 ? "s" : ""}</small>${a.description ? `<span class="muted">${esc(a.description)}</span>` : ""}</a>`;
    }).join("")}</div>`,
  }));
  for (const a of ALBUMS) {
    const crumbs = [["Accueil", "/"], ["Albums", "/albums/"], [a.title, `/albums/${a.slug}/`]];
    write(`albums/${a.slug}`, page({
      title: `${a.title} — ${SITE.title}`, description: a.description || `Album photo : ${a.title}`, path: `/albums/${a.slug}/`,
      head: seo({ title: a.title, description: a.description || `Album photo : ${a.title}`, path: `/albums/${a.slug}/`, ld: { "@context": "https://schema.org", "@graph": [
        { "@type": "ImageGallery", name: a.title, description: a.description || undefined, url: `${SITE.url}/albums/${a.slug}/`, image: a.images.map((n) => ({ "@type": "ImageObject", contentUrl: `${SITE.url}/media/${n}`, caption: MEDIA[n]?.alt || undefined })) },
        crumbLd(crumbs),
      ] } }),
      body: `${breadcrumb(crumbs)}<h1>${esc(a.title)}</h1>${a.description ? `<p class="muted">${esc(a.description)}</p>` : ""}<div class="gallery${["mosaic", "large"].includes(a.layout) ? " " + a.layout : ""}">${a.images.map((n) => figure(n, a.captions?.[n])).join("")}</div>`,
    }));
  }
}

// Pages publiées par des plugins tiers (permission site-pages) : jamais à l'adresse d'un contenu, d'une page réservée ou d'un préfixe de langue ; la première arrivée garde l'adresse
{
  const taken = new Set([...posts, ...pages].map((x) => x.slug)), reserved = new Set(["admin", "api", "media", "assets", "themes", "plugins", "relecture", "og", "tags", "archives", "series", "recherche", "albums", "feed", "sitemap", "robots", "llms", "commencer", "glossaire", "boutique", "materiel-recommande", "programme-affiliation-amazon", "404", "static", ...allLanguages(LC).map((l) => l.code)]);   // adresses de langues : celles du catalogue et celles ajoutées à la main (pt-br, zh-tw…), activées ou non, traduites ou non
  // Anciennes adresses à rediriger (règles du plugin SEO & GEO, réglages, import WordPress) : choix de l'administrateur, elles passent avant la page d'un plugin
  const redirected = new Set();
  let wp = {}; try { wp = JSON.parse(readFileSync(join(ROOT, "config", "redirects.json"), "utf8")); } catch { /* aucune migration : les règles ci-dessous comptent quand même */ }
  for (const f of [...(SEOON ? allRules(SITE) : (SITE.redirects || [])).map((r) => r?.from), ...Object.keys(wp)]) if (typeof f === "string") redirected.add(f.replace(/^\/+|\/+$/g, ""));
  for (const g of PLG.pages) {
    const motif = redirected.has(g.slug) ? "adresse d'une redirection (ancienne adresse à rediriger)" : (taken.has(g.slug) || reserved.has(g.slug) || /^[a-z]{2,3}$/.test(g.slug) || existsSync(join(OUT, g.slug))) ? "adresse déjà utilisée ou réservée" : "";
    if (motif) {
      console.warn(`[plugin ${g.id}] page « ${g.slug} » ignorée : ${motif}.`);
      const r = PLG.report[g.id]; if (r) { r.pages = r.pages.filter((x) => x !== g.slug); (r.ignored ||= []).push(`page « ${g.slug} » : ${motif}`); }   // visible dans l'administration
      continue;
    }
    taken.add(g.slug);
    simple(g.slug, g.title, g.description || SITE.description, `<div class="plugin-block" data-plugin="${g.id}">${g.html}</div>`, g.noindex);
  }
}
saveReport(PLG.report);   // compte rendu final (pages réellement publiées, refus d'adresse) lu par l'administration
// Page 404 : recherche et articles à lire (servie par nginx via error_page)
writeFileSync(join(OUT, "404.html"), page({
  title: `Page introuvable — ${SITE.title}`, description: "Cette page n'existe pas.", path: "/404/", head: '<meta name="robots" content="noindex,nofollow">',
  body: `<h1>Page introuvable</h1><p>Cette adresse n'existe pas ou a été déplacée. Essayez la recherche, ou ouvrez l'un des articles ci-dessous.</p>
<form class="searchpage" role="search" aria-label="Rechercher dans le blog" action="/recherche/" method="get"><input type="search" name="q" placeholder="Mots-clés…" aria-label="Rechercher" maxlength="80"><button type="submit">Chercher</button></form>
${popularBox()}<aside class="related" aria-labelledby="nf-h"><h2 id="nf-h">Derniers articles</h2><ul>${posts.slice(0, 5).map((p) => `<li><a href="/${p.slug}/">${esc(p.title)}</a><small>${p.date} · ${p.minutes} min</small></li>`).join("")}</ul></aside>
<p><a href="/">Retour à l'accueil</a> · <a href="/archives/">Archives</a> · <a href="/tags/">Tags</a></p>`,
}));

write("offline", page({
  title: `Hors ligne — ${SITE.title}`, description: "Vous êtes hors ligne.", path: "/offline/", head: '<meta name="robots" content="noindex,nofollow">',
  body: `<h1>Vous êtes hors ligne</h1><p>Cette page n'a pas encore été lue sur cet appareil. Reconnectez-vous, ou ouvrez un article déjà consulté : il reste disponible sans connexion.</p><p><a href="/">Retour à l'accueil</a></p>`,
}));
// Recherche (côté client : /search.json + /search.js)
write("recherche", page({
  title: `Recherche — ${SITE.title}`, description: "Rechercher dans le blog.", path: "/recherche/",
  head: '<meta name="robots" content="noindex,follow">',
  body: `${breadcrumb([["Accueil", "/"], ["Recherche", "/recherche/"]])}<h1>Recherche</h1>
<form class="searchpage" role="search" aria-label="Rechercher dans le blog" action="/recherche/" method="get"><input id="q" type="search" name="q" placeholder="Mots-clés…" autofocus maxlength="80"><button type="submit">Chercher</button></form>
<p id="status" class="muted" role="status"></p><ul id="results" class="results"></ul>
<noscript><p>JavaScript est nécessaire pour la recherche. Consultez les <a href="/archives/">archives</a>.</p></noscript>
<script src="${jsUrl("/search.js")}" defer></script>`,
}));
writeFileSync(join(OUT, "search.json"), JSON.stringify([...posts, ...pages].map((p) => ({ t: p.title, u: `/${p.slug}/`, d: p.description || p.excerpt, g: p.tags, s: p.tags.map((t) => slugify(t)), x: p.text.slice(0, 4000) }))));

// Flux RSS (texte complet)
const cdata = (h) => `<![CDATA[${h.replace(/]]>/g, "]]]]><![CDATA[>")}]]>`;
writeFileSync(join(OUT, "feed.xml"), `<?xml version="1.0" encoding="utf-8"?>
<rss version="2.0" xmlns:content="http://purl.org/rss/1.0/modules/content/" xmlns:atom="http://www.w3.org/2005/Atom"><channel>
<title>${esc(SITE.title)}</title><link>${SITE.url}/</link><description>${esc(SITE.description)}</description><language>${SITE.lang}</language>
<atom:link href="${SITE.url}/feed.xml" rel="self" type="application/rss+xml"/>
${posts.slice(0, 30).map((p) => `<item><title>${esc(p.title)}</title><link>${SITE.url}/${p.slug}/</link><guid isPermaLink="true">${SITE.url}/${p.slug}/</guid><pubDate>${new Date(p.date).toUTCString()}</pubDate>${p.tags.map((t) => `<category>${esc(t)}</category>`).join("")}<description>${esc(p.description || p.excerpt)}</description><content:encoded>${cdata(p.html)}</content:encoded></item>`).join("\n")}
</channel></rss>
`);

writeFileSync(join(OUT, "feed.json"), JSON.stringify({
  version: "https://jsonfeed.org/version/1.1", title: SITE.title, home_page_url: `${SITE.url}/`, feed_url: `${SITE.url}/feed.json`, description: SITE.description, language: SITE.lang,
  authors: [{ name: author, url: `${SITE.url}/` }],
  items: posts.slice(0, 30).map((p) => ({ id: `${SITE.url}/${p.slug}/`, url: `${SITE.url}/${p.slug}/`, title: p.title, summary: p.description || p.excerpt, content_html: p.html, date_published: new Date(p.date).toISOString(), date_modified: new Date(postMod.get(p.slug) || p.date).toISOString(), tags: p.tags, ...(hasMedia(p.image) ? { image: `${SITE.url}/media/${p.image}` } : {}) })),
}, null, 1));
{
  const live = new Map(posts.map((p) => [p.slug, p]));
  const recent = [...comments.values()].flat().filter((c) => live.has(c.slug)).sort((a, b) => b.created_at - a.created_at).slice(0, 50);
  writeFileSync(join(OUT, "comments.xml"), `<?xml version="1.0" encoding="utf-8"?>
<rss version="2.0" xmlns:atom="http://www.w3.org/2005/Atom"><channel>
<title>${esc(SITE.title)} — commentaires</title><link>${SITE.url}/</link><description>Derniers commentaires publiés</description><language>${SITE.lang}</language>
<atom:link href="${SITE.url}/comments.xml" rel="self" type="application/rss+xml"/>
${recent.map((c) => `<item><title>${esc(c.name)} sur « ${esc(live.get(c.slug).title)} »</title><link>${SITE.url}/${c.slug}/#c${c.id}</link><guid isPermaLink="false">${SITE.url}/${c.slug}/#c${c.id}</guid><pubDate>${new Date(c.created_at * 1000).toUTCString()}</pubDate><description>${esc(c.body)}</description></item>`).join("\n")}
</channel></rss>
`);
}

// Flux RSS par tag
for (const t of tags) {
  mkdirSync(join(OUT, "tags", t.slug), { recursive: true });
  writeFileSync(join(OUT, "tags", t.slug, "feed.xml"), `<?xml version="1.0" encoding="utf-8"?>
<rss version="2.0" xmlns:atom="http://www.w3.org/2005/Atom"><channel>
<title>${esc(SITE.title)} — ${esc(t.name)}</title><link>${SITE.url}/tags/${t.slug}/</link><description>Articles taggés ${esc(t.name)}</description><language>${SITE.lang}</language>
<atom:link href="${SITE.url}/tags/${t.slug}/feed.xml" rel="self" type="application/rss+xml"/>
${t.posts.slice(0, 30).map((p) => `<item><title>${esc(p.title)}</title><link>${SITE.url}/${p.slug}/</link><guid isPermaLink="true">${SITE.url}/${p.slug}/</guid><pubDate>${new Date(p.date).toUTCString()}</pubDate><description>${esc(p.description || p.excerpt)}</description></item>`).join(String.fromCharCode(10))}
</channel></rss>
`);
}

// Redirections : pages meta-refresh + canonical (valables sur tout hébergement statique), écrites en dernier ; ignorées si l'adresse existe déjà
// Anciennes adresses d'une migration WordPress (config/redirects.json, écrit par l'import) : mêmes pages que ci-dessus, dans un fichier à part
// pour ne pas alourdir le formulaire des Réglages (des milliers de lignes). Une adresse dont le premier segment est réservé
// ou dont la cible n'existe pas (brouillon non publié) est ignorée.
let migrated = [];
try {
  migrated = Object.entries(JSON.parse(readFileSync(join(ROOT, "config", "redirects.json"), "utf8"))).slice(0, 5000)
    .map(([from, to]) => ({ from, to })).filter(({ from, to }) => typeof from === "string" && typeof to === "string" && /^\/[a-z0-9._~%-]+(\/[a-z0-9._~%-]+)*\/$/i.test(from) && from.length <= 200
      && !RESERVED.has(from.split("/")[1]) && /^\/[a-z0-9]+(-[a-z0-9]+)*\/$/.test(to) && existsSync(join(OUT, to.slice(1), "index.html")));
} catch { /* aucune migration */ }
// Plugin SEO & GEO actif : règles du plugin + anciennes sources (Réglages, import WordPress), avec leur code (301, 302, 307, 308, 410) ; sinon, comportement historique (301 par page de redirection).
// LIVE = règles réellement applicables : adresse libre (aucune page n'existe à cet endroit) et cible générée. Elles alimentent aussi les vrais 301 (nginx, .htaccess).
const RULES = SEOON ? allRules(SITE) : [...(SITE.redirects || []), ...migrated].map((r) => ({ from: r?.from, to: r?.to, code: 301, kind: "exact" }));
const LIVE = [];
const exists = (p) => existsSync(join(OUT, p.split(/[?#]/)[0].replace(/^\/+|\/+$/g, "")));
for (const r of RULES) {
  if (!r?.from || !/^\/[a-z0-9._~%\/-]+$/i.test(r.from) || r.from.includes("..")) continue;
  const gone = r.code === 410, prefix = r.kind === "prefix";
  if (!prefix && exists(r.from)) continue;                                              // une page existe déjà à cette adresse : on ne l'écrase jamais
  if (!gone && (!r.to || (r.to.startsWith("/") && !exists(r.to)))) continue;             // cible absente (brouillon non publié…)
  LIVE.push(r);
  if (prefix || !r.from.endsWith("/")) continue;                                          // préfixes et fichiers : uniquement via le serveur
  if (gone) { write(r.from, `<!doctype html><html lang="${SITE.lang}"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Contenu supprimé</title><meta name="robots" content="noindex"></head><body><p>Ce contenu a été supprimé définitivement.</p><p><a href="/">Retour à l'accueil</a></p></body></html>\n`); continue; }
  const to = esc(r.to), abs = esc(r.to.startsWith("/") ? SITE.url + r.to : r.to);
  write(r.from, `<!doctype html><html lang="${SITE.lang}"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Page déplacée</title><meta name="robots" content="noindex"><link rel="canonical" href="${abs}"><meta http-equiv="refresh" content="0; url=${to}"></head><body><p>Cette page a été déplacée : <a href="${to}">${to}</a></p></body></html>\n`);
}
// Netlify, Cloudflare Pages : jamais sur un serveur nginx piloté par le blog (le fichier y serait public et inutile)
if (SEOON && LIVE.length && hostingOf(edgeConfig(ROOT), ROOT) !== "server") writeFileSync(join(OUT, "_redirects"), renderUnderscore(LIVE));
// Vrais 301 sur un serveur dédié : fichier lu par l'assistant root (deploy/blog-redirects-apply.sh), qui le valide puis recharge nginx. Plugin désactivé : fichier vidé.
if (!PREVIEW) {
  try {
    const dir = join(DATA, "seo"), file = join(dir, "redirects-server.conf"), conf = SEOON ? renderNginx(LIVE) : "# Plugin SEO & GEO désactivé : aucune redirection\n";
    let cur = ""; try { cur = readFileSync(file, "utf8"); } catch { /* première génération */ }
    if (cur !== conf && (SEOON || cur)) { mkdirSync(dir, { recursive: true }); writeFileSync(`${file}.tmp`, conf); renameSync(`${file}.tmp`, file); }
  } catch { /* dossier de données en lecture seule : la configuration précédente reste en place */ }
}
const today = new Date().toISOString().slice(0, 10);
const latest = [...postMod.values()].sort().at(-1) || today;
const totalPages = Math.max(1, Math.ceil(posts.length / PER_PAGE));
const NOIDX = new Set(SEOON ? [
  ...(SX.noindex.archives ? ["/archives/"] : []), ...(SX.noindex.tags ? ["/tags/", ...tags.map((t) => `/tags/${t.slug}/`)] : []),
  ...(SX.noindex.series ? ["/series/", ...SERIES.map(([n]) => `/series/${slugify(n)}/`)] : []), ...[...posts, ...pages].filter((x) => x.seo?.noindex).flatMap((x) => [`/${x.slug}/`, ...[...TR].filter(([, m]) => m.has(x.slug)).map(([l]) => `/${l}/${x.slug}/`)])] : []);
const urls = [
  ...Array.from({ length: totalPages }, (_, i) => [pageUrl("/", i + 1), latest]),
  ["/archives/", latest], ["/tags/", latest],
  ...EXTRA.map((p) => [p, latest]),
  ...(SERIES.length ? [["/series/", latest], ...SERIES.map(([n]) => [`/series/${slugify(n)}/`, latest])] : []),
  ...tags.map((t) => [`/tags/${t.slug}/`, t.posts.map((p) => postMod.get(p.slug) || p.date).sort().at(-1)]),
  ...posts.map((p) => [`/${p.slug}/`, postMod.get(p.slug)]),
  ...[...TR].flatMap(([l, m]) => [[`/${l}/`, latest], ...[...m.keys()].map((slug) => [`/${l}/${slug}/`, postMod.get(slug)])]),
  ...pages.map((p) => [`/${p.slug}/`, modOf("pages", p)]),
  ...(ALBUMS.length ? [["/albums/", today], ...ALBUMS.map((a) => [`/albums/${a.slug}/`, today])] : []),
];
if (SEOON && SX.indexnow.enabled && process.env.INDEXNOW !== "0") try { const k = readFileSync(join(DATA, "indexnow-key"), "utf8").trim(); if (/^[a-f0-9]{32}$/.test(k)) writeFileSync(join(OUT, `${k}.txt`), k); } catch { /* IndexNow non configuré */ }   // plugin SEO & GEO : fichier clé publié seulement si IndexNow est actif
writeFileSync(join(OUT, "sitemap.xml"), `<?xml version="1.0" encoding="utf-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9" xmlns:image="http://www.google.com/schemas/sitemap-image/1.1" xmlns:xhtml="http://www.w3.org/1999/xhtml">
${urls.filter(([u]) => !NOIDX.has(u)).map(([u, d]) => { const p = posts.find((x) => `/${x.slug}/` === u), img = p && hasMedia(p.image) ? `<image:image><image:loc>${SITE.url}/media/${p.image}</image:loc></image:image>` : ""; const m = u.match(/^\/(?:([a-z]{2,3}(?:-[a-z]{2,4})?)\/)?([a-z0-9-]+)\/$/), all = m ? alternates(m[2]) : [], alt = all.some((y) => y.path === u) ? all : [], x = alt.length ? alt.map((a) => `<xhtml:link rel="alternate" hreflang="${a.lang}" href="${SITE.url}${a.path}"/>`).join("") + `<xhtml:link rel="alternate" hreflang="x-default" href="${SITE.url}/${m[2]}/"/>` : ""; return `<url><loc>${SITE.url}${u}</loc><lastmod>${d}</lastmod>${x}${img}</url>`; }).join("\n")}
</urlset>
`);

const DISALLOW = "Disallow: /admin/\nDisallow: /api/\nDisallow: /recherche/\nDisallow: /relecture/";
if (ADS) writeFileSync(join(OUT, "ads.txt"), `google.com, ${ADS.client.replace("ca-", "")}, DIRECT, f08c47fec0942fa0\n`);
// Cohérence avec le WAF : les robots que vous refusez dans l'administration sont aussi déclarés « Disallow: / » (jetons robots seuls inclus : Google-Extended, Applebot-Extended)
const WAF_BLOCKED = new Set(robotsBlocked(getWaf()).map((b) => b.toLowerCase()));
const botPolicy = (b) => (SEOON ? SX.geo.bots[b] : undefined);   // « allow » / « block » forcés dans Référencement ; sinon on suit le pare-feu
const botBlock = (b) => `User-agent: ${b}\n${botPolicy(b) === "block" || (botPolicy(b) !== "allow" && WAF_BLOCKED.has(b.toLowerCase())) ? "Disallow: /" : `Allow: /\n${DISALLOW}`}\n`;
const EXTRA_BLOCKED = [...WAF_BLOCKED].filter((b) => !AI_BOTS.some((x) => x.toLowerCase() === b));
writeFileSync(join(OUT, "robots.txt"), `User-agent: *\n${DISALLOW}${SEOON && SX.robotsExtra ? `\n${SX.robotsExtra}` : ""}\n\n${(SEOON ? AI_BOTS : AI_BOTS.filter((b) => WAF_BLOCKED.has(b.toLowerCase()))).map(botBlock).join("\n")}${EXTRA_BLOCKED.length ? `\n${EXTRA_BLOCKED.map(botBlock).join("\n")}` : ""}\nSitemap: ${SITE.url}/sitemap.xml\n`);

for (const it of GEO.markdown ? [...posts, ...pages].filter(listed) : []) {
  const head = [`# ${it.title}`, "", `URL: ${SITE.url}/${it.slug}/`, it.kind === "post" ? `Date: ${it.date}` : "", it.kind === "post" && postMod.get(it.slug) ? `Mis à jour: ${postMod.get(it.slug)}` : "", it.tags?.length ? `Tags: ${it.tags.join(", ")}` : "", `Auteur: ${author}`, ""].filter((x, i, a) => x || (i > 0 && a[i - 1] !== "")).join("\n");
  mkdirSync(join(OUT, it.slug), { recursive: true });
  writeFileSync(join(OUT, it.slug, "index.md"), `${head}\n${it.description ? `> ${it.description}\n\n` : ""}${it.body.replace(/<!--more-->/g, "")}\n`);
}
if (GEO.llms) writeFileSync(join(OUT, "llms.txt"), `# ${SITE.title}

> ${SITE.description}

Auteur : ${author}. Langue : ${SITE.lang}. Site : ${SITE.url}/
${SEOON && SX.geo.intro ? `\n${SX.geo.intro}\n` : ""}
## Articles
${posts.filter(listed).map((p) => `- [${p.title}](${SITE.url}/${p.slug}/${GEO.markdown ? "index.md" : ""}): ${(SEOON && p.seo?.description) || p.description || p.excerpt || p.tags.join(", ")}`).join("\n")}

## Pages
${pages.filter(listed).map((p) => `- [${p.title}](${SITE.url}/${p.slug}/${GEO.markdown ? "index.md" : ""})`).join("\n") || "- (aucune)"}
${ALBUMS.length ? `\n## Albums\n${ALBUMS.map((a) => `- [${a.title}](${SITE.url}/albums/${a.slug}/): ${a.images.length} photo(s)${a.description ? `, ${a.description}` : ""}`).join("\n")}\n` : ""}
## Optionnel
${GEO.full ? `- [Contenu complet](${SITE.url}/llms-full.txt)\n` : ""}- [Flux RSS](${SITE.url}/feed.xml)
- [Plan du site](${SITE.url}/sitemap.xml)
`);
if (GEO.full) writeFileSync(join(OUT, "llms-full.txt"), `# ${SITE.title}\n\n> ${SITE.description}\n\n` + [
  ...posts.filter(listed).map((p) => `---\n\n# ${p.title}\nURL: ${SITE.url}/${p.slug}/\nDate: ${p.date}\nTags: ${p.tags.join(", ")}\n\n${p.body}\n`),
  ...pages.filter(listed).map((p) => `---\n\n# ${p.title}\nURL: ${SITE.url}/${p.slug}/\n\n${p.body}\n`),
].join("\n"));

// ---------- Contrôle qualité : accessibilité, SEO, liens internes (rapport affiché dans l'admin) ----------
const validPaths = new Set(["/", "/archives/", "/tags/", "/recherche/", "/feed.xml", "/sitemap.xml", ...(ALBUMS.length ? ["/albums/"] : []),
  ...posts.map((p) => `/${p.slug}/`), ...pages.map((p) => `/${p.slug}/`), ...tags.map((t) => `/tags/${t.slug}/`), ...ALBUMS.map((a) => `/albums/${a.slug}/`), ...EXTRA]);
const issues = [];
for (const p of [...listItems("post", { drafts: true }), ...pages]) {
  const where = `${p.kind === "post" ? "Article" : "Page"} « ${p.title} »${p.draft ? " (brouillon)" : p.scheduled ? " (programmé)" : ""}`;
  const add = (level, msg) => issues.push({ level, where, msg, slug: p.slug, kind: p.kind });
  // Les blocs de code et le code en ligne ne sont pas du texte d'article : un « # commentaire » shell n'est pas un titre.
  const prose = stripFences(p.body).replace(/`[^`\n]*`/g, "");
  if (!p.description) add("info", "Pas de résumé : un extrait automatique est utilisé.");
  if (p.kind === "post" && !p.tags.length) add("info", "Aucun tag : l'article n'apparaît dans aucune page de tag.");
  if (p.kind === "post" && p.text.split(" ").length < 120) add("info", "Contenu court (moins de 120 mots) : faible valeur pour le référencement.");
  if (/^# /m.test(prose)) add("warn", "Titre de niveau 1 dans le contenu : réservé au titre de l'article (utilisez « ## »).");
  let last = 1;
  for (const m of prose.matchAll(/^(#{2,6}) /gm)) { if (m[1].length - last > 1) { add("warn", `Saut de niveau de titre (de h${last} à h${m[1].length}) : nuit à l'accessibilité.`); } last = m[1].length; }
  for (const m of prose.matchAll(/!\[([^\]]*)\]\(([^)\s]+)\)/g)) if (!m[1].trim() && !MEDIA[m[2].replace(/^\/media\//, "")]?.alt) add("warn", `Image sans description (texte alternatif) : ${m[2]}`);
  for (const m of prose.matchAll(/(?<!!)\[([^\]]*)\]\(([^)\s]+)\)/g)) {
    const [, label, href] = m;
    if (/^(ici|cliquez ici|lien|click here|en savoir plus|voir)$/i.test(label.trim())) add("warn", `Texte de lien peu explicite (« ${label} ») : décrivez la destination.`);
    if (/^\/(?!\/)/.test(href)) {
      const path = href.split(/[#?]/)[0];
      const ok = path.startsWith("/media/") ? existsSync(join(ROOT, "media", path.slice(7))) : validPaths.has(path) || validPaths.has(`${path}/`) || existsSync(join(ROOT, "static", path));
      if (!ok) add("error", `Lien interne cassé : ${href}`);
    }
  }
}
if (!PREVIEW) try { mkdirSync(DATA, { recursive: true }); writeFileSync(join(DATA, "lint.json"), JSON.stringify({ when: new Date().toISOString(), issues })); } catch { /* rapport facultatif */ }

// ---------- Hébergement mutualisé : en-têtes de cache via .htaccess (inutile et ignoré avec nginx : les fichiers cachés y sont refusés) ----------
{ const ec = edgeConfig(ROOT); if (hostingOf(ec, ROOT) === "shared") { const ht = (pluginOn("cache") ? htaccess(ec) : "") + (SEOON ? renderApache(LIVE) : ""); if (ht) writeFileSync(join(OUT, ".htaccess"), ht); } }   // plugin Cache et CDN désactivé : plus d'en-têtes de cache, les redirections restent

// ---------- Pré-compression gzip (servie par nginx gzip_static) ----------
const GZ_LEVEL = (() => { try { const l = JSON.parse(readFileSync(join(ROOT, "config", "edge.json"), "utf8")).nginx?.gzipLevel; return Number.isInteger(l) && l >= 4 && l <= 9 ? l : 9; } catch { return 9; } })();
(function precompress(dir) {
  for (const e of readdirSync(dir, { withFileTypes: true })) {
    const p = join(dir, e.name);
    if (e.isDirectory()) precompress(p);
    else if (/\.(html|css|js|xml|json|txt|svg)$/.test(e.name)) {
      const data = readFileSync(p);
      if (data.length > 256) writeFileSync(`${p}.gz`, gzipSync(data, { level: GZ_LEVEL }));
    }
  }
})(OUT);

// ---------- Droits (lisible par nginx quel que soit l'umask) ----------
(function fixPerms(dir) {
  chmodSync(dir, 0o755);
  for (const e of readdirSync(dir, { withFileTypes: true })) {
    const p = join(dir, e.name);
    if (e.isDirectory()) fixPerms(p); else chmodSync(p, 0o644);
  }
})(OUT);

if (!PREVIEW) {
// ---------- Bascule atomique : dist -> releases/<horodatage> ----------
const removeLink = (p) => { try { unlinkSync(p); } catch { rmdirSync(p); } };
mkdirSync(RELEASES, { recursive: true });
const NEXT = join(ROOT, "dist.next");
if (existsSync(NEXT) || (() => { try { lstatSync(NEXT); return true; } catch { return false; } })()) removeLink(NEXT);
symlinkSync(OUT, NEXT, "junction");
let legacy = false;
try { legacy = !lstatSync(DIST).isSymbolicLink(); } catch { /* dist absent */ }
if (legacy) renameSync(DIST, join(RELEASES, `legacy-${Date.now()}`)); // migration unique d'un ancien dossier dist
try { renameSync(NEXT, DIST); } catch { try { removeLink(DIST); } catch { /* absent */ } renameSync(NEXT, DIST); }

// On garde les 3 dernières versions (retour arrière possible)
const current = realpathSync(DIST);
const old = readdirSync(RELEASES).map((n) => join(RELEASES, n)).sort().slice(0, -3).filter((p) => realpathSync(p) !== current);
for (const p of old) rmSync(p, { recursive: true, force: true });
}

console.log(`${posts.length} article(s), ${tags.length} tag(s), ${pages.length} page(s) -> dist/`);
