// Migration WordPress → MD-CMS : lecture de l'export WXR (XML) et conversion HTML → Markdown du dialecte de MD-CMS.
// Fonctions pures : aucune entrée/sortie, aucun réseau, aucune dépendance. L'import lui-même (images, enregistrement) est dans server/wpimport.mjs.
//
// Le Markdown produit respecte les limites du dialecte (lib/markdown.mjs) : pas d'échappement par « \ », pas de saut de ligne forcé
// (un <br> devient un nouveau paragraphe), éléments de liste en texte seul, tableaux et citations à une ligne par rangée.
import { slugify } from "./markdown.mjs";
import { decodeEntities, parseHtml, BLOCK, MAX_HTML } from "./html.mjs";
export { decodeEntities, parseHtml };

export const MORE = "<!--more-->";

// Texte brut d'un fragment HTML (titres, extraits, commentaires). Les fins de paragraphe et les <br> deviennent des retours à la ligne.
export function htmlText(html) {
  return decodeEntities(String(html || "").slice(0, MAX_HTML)
    .replace(/<(script|style)\b[\s\S]*?<\/\1\s*>/gi, "").replace(/<!--[\s\S]*?-->/g, "")
    .replace(/<br\s*\/?>|<\/(p|div|li|h[1-6]|blockquote|tr)\s*>/gi, "\n").replace(/<[^>]*>/g, ""))
    .replace(/\u00a0/g, " ").replace(/[ \t]+/g, " ").replace(/ ?\n ?/g, "\n").replace(/\n{3,}/g, "\n\n").trim();
}

// ---------- XML (sans dépendance, sans entités personnalisées : pas d'expansion exponentielle) ----------
export function parseXml(src, { maxDepth = 40, maxNodes = 3_000_000 } = {}) {
  let s = String(src).replace(/^\uFEFF/, "");
  if (/<!ENTITY/i.test(s.slice(0, 200_000))) throw new Error("Document refusé : déclaration d'entités (DTD) non acceptée.");
  s = s.replace(/<!DOCTYPE[^>[]*(\[[\s\S]*?\])?\s*>/i, "");
  const root = { n: "#root", a: {}, c: [], t: "" }, stack = [root], L = s.length;
  let i = 0, nodes = 0;
  const find = (needle, from, what) => { const e = s.indexOf(needle, from); if (e < 0) throw new Error(`XML tronqué (${what}).`); return e; };
  while (i < L) {
    const top = stack[stack.length - 1], lt = s.indexOf("<", i);
    if (lt < 0) { top.t += decodeEntities(s.slice(i)); break; }
    if (lt > i) top.t += decodeEntities(s.slice(i, lt));
    if (s.startsWith("<![CDATA[", lt)) { const e = find("]]>", lt + 9, "CDATA"); top.t += s.slice(lt + 9, e); i = e + 3; continue; }
    if (s.startsWith("<!--", lt)) { i = find("-->", lt + 4, "commentaire") + 3; continue; }
    if (s.startsWith("<?", lt)) { i = find("?>", lt + 2, "instruction") + 2; continue; }
    if (s.startsWith("<!", lt)) { i = find(">", lt + 2, "déclaration") + 1; continue; }
    if (s[lt + 1] === "/") {
      const e = find(">", lt + 2, "balise"), name = s.slice(lt + 2, e).trim();
      let k = stack.length - 1; while (k > 0 && stack[k].n !== name) k--;
      if (k > 0) stack.length = k;            // fermeture tolérante : on remonte jusqu'à la balise ouverte de même nom
      i = e + 1; continue;
    }
    let j = lt + 1, q = "";
    for (; j < L; j++) { const ch = s[j]; if (q) { if (ch === q) q = ""; } else if (ch === '"' || ch === "'") q = ch; else if (ch === ">") break; }
    if (j >= L) throw new Error("XML tronqué (balise ouvrante).");
    let raw = s.slice(lt + 1, j); const self = raw.endsWith("/"); if (self) raw = raw.slice(0, -1);
    const m = /^([^\s/>]+)([\s\S]*)$/.exec(raw);
    if (m) {
      const a = {}; for (const at of m[2].matchAll(/([^\s=]+)\s*=\s*(?:"([^"]*)"|'([^']*)')/g)) a[at[1]] = decodeEntities(at[2] ?? at[3] ?? "");
      if (++nodes > maxNodes) throw new Error("XML trop volumineux (trop de balises).");
      const node = { n: m[1], a, c: [], t: "" }; top.c.push(node);
      if (!self) { if (stack.length > maxDepth) throw new Error("XML trop profond."); stack.push(node); }
    }
    i = j + 1;
  }
  if (stack.length > 1) throw new Error("XML tronqué (balises non fermées).");
  return root;
}
const kids = (n, name) => n.c.filter((x) => x.n === name);
const kid = (n, name) => n.c.find((x) => x.n === name);
const txt = (n, name) => (kid(n, name)?.t ?? "").trim();
const meta = (it, key) => { for (const m of kids(it, "wp:postmeta")) if (txt(m, "wp:meta_key") === key) return txt(m, "wp:meta_value"); return ""; };

// ---------- Export WXR ----------
// Description saisie à la main dans une extension de référencement : meilleure que l'extrait automatique. Les variables « %%title%% » (Yoast) ou « %title% » sont retirées ;
// ce qui reste doit encore être une vraie phrase.
const SEO_KEYS = ["_yoast_wpseo_metadesc", "rank_math_description", "_aioseo_description", "_seopress_titles_desc", "_genesis_description"];
export function seoDescription(get) {
  for (const k of SEO_KEYS) {
    const t = htmlText(get(k) || "").replace(/%%?[a-z_]+(?:\([^)]*\))?%%?/gi, " ").replace(/\s+/g, " ").replace(/^[\s:–—|·,-]+/, "").trim();
    if (t.length >= 20) return t.length > 300 ? `${t.slice(0, 300).replace(/\s+\S*$/, "")}…` : t;
  }
  return "";
}
// Taxonomies d'extensions (séries, sujets…) reprises comme étiquettes ; les internes de WordPress, des traducteurs et des boutiques ne le sont pas
const INTERNAL_TAXONOMY = /^(nav_menu|post_format|link_category|language|post_translations|term_language|term_translations|translation_priority|wp_[a-z_]+|product_type|product_visibility|product_shipping_class|pa_[a-z0-9_-]+)$/i;
const DEFAULT_CATS = new Set(["uncategorized", "non-classe", "sin-categoria", "unkategorisiert", "senza-categoria"]);
const wpDate = (s) => { const m = /^(\d{4})-(\d{2})-(\d{2})[ T](\d{2}):(\d{2})/.exec(s || ""); return m && m[1] !== "0000" ? { date: `${m[1]}-${m[2]}-${m[3]}`, time: `${m[4]}:${m[5]}` } : null; };
// Commentaire : texte brut, mais l'adresse d'un lien n'est pas perdue (« texte (adresse) »)
export const commentText = (html) => htmlText(String(html || "").replace(/<a\b[^>]*\bhref=["']([^"']+)["'][^>]*>([\s\S]*?)<\/a>/gi, (all, href, label) => { const l = htmlText(label); return /^https?:/i.test(href) && l && l !== href ? `${l} (${href})` : l || href; })).slice(0, 2000);
export const wpSlug = (name, title, id) => {
  let n = String(name || ""); try { n = decodeURIComponent(n); } catch { /* % invalide : tel quel */ }
  return (slugify(n) || slugify(htmlText(title)) || `article-${id}`).slice(0, 80).replace(/-+$/, "");
};

export function parseWxr(xml) {
  const doc = parseXml(xml), ch = kid(kid(doc, "rss") || { c: [] }, "channel");
  if (!ch) throw new Error("Ce fichier n'est pas un export WordPress (balise <channel> introuvable).");
  const version = txt(ch, "wp:wxr_version");
  if (!version) throw new Error("Ce fichier n'est pas un export WordPress (version WXR absente). Utilisez Outils → Exporter → Tout le contenu.");
  const site = { title: htmlText(txt(ch, "title")), link: txt(ch, "link").replace(/\/+$/, ""), language: txt(ch, "language"), version };
  const posts = [], pages = [], attachments = new Map(), other = {}, skipped = { trash: 0, private: 0 }, menus = new Map(), terms = new Map();
  for (const [tag, idKey, nameKey] of [["wp:category", "wp:term_id", "wp:cat_name"], ["wp:tag", "wp:term_id", "wp:tag_name"], ["wp:term", "wp:term_id", "wp:term_name"]])
    for (const t of kids(ch, tag)) { const id = Number(txt(t, idKey)) || 0, name = htmlText(txt(t, nameKey)).slice(0, 40); if (id && name && terms.size < 20000) terms.set(id, name); }
  for (const it of kids(ch, "item")) {
    const type = txt(it, "wp:post_type"), id = Number(txt(it, "wp:post_id")) || 0, status = txt(it, "wp:status");
    if (type === "attachment") {
      const url = txt(it, "wp:attachment_url");
      if (url) attachments.set(id, { id, url, title: htmlText(txt(it, "title")), parent: Number(txt(it, "wp:post_parent")) || 0, alt: meta(it, "_wp_attachment_image_alt") });
      continue;
    }
    if (type === "nav_menu_item") {                                                // entrées de menu : reprises à part (buildMenu)
      if (status === "trash" || status === "draft") continue;
      const name = htmlText(kids(it, "category").find((c) => c.a.domain === "nav_menu")?.t ?? "").slice(0, 60) || "Menu";
      if (!menus.has(name)) menus.set(name, []);
      if (menus.get(name).length < 500) menus.get(name).push({ id, parent: Number(meta(it, "_menu_item_menu_item_parent")) || 0, order: Number(txt(it, "wp:menu_order")) || 0, title: htmlText(txt(it, "title")).slice(0, 60),
        type: meta(it, "_menu_item_type"), objectId: Number(meta(it, "_menu_item_object_id")) || 0, url: meta(it, "_menu_item_url") });
      continue;
    }
    if (type !== "post" && type !== "page") { other[type || "?"] = (other[type || "?"] || 0) + 1; continue; }
    if (status === "trash" || status === "auto-draft" || status === "inherit") { skipped.trash++; continue; }
    const title = htmlText(txt(it, "title")), d = wpDate(txt(it, "wp:post_date")) || wpDate(txt(it, "wp:post_date_gmt"));
    const tags = [], cats = [];
    for (const c of kids(it, "category")) {
      const name = htmlText(c.t).slice(0, 40); if (!name) continue;
      if (c.a.domain === "post_tag") tags.push(name);
      else if (c.a.domain === "category") { if (!DEFAULT_CATS.has(String(c.a.nicename || "").toLowerCase())) cats.push(name); }
      else if (c.a.domain && !INTERNAL_TAXONOMY.test(c.a.domain)) tags.push(name);
    }
    const comments = [];
    for (const c of kids(it, "wp:comment")) {
      const kind = txt(c, "wp:comment_type");
      if (kind && kind !== "comment") continue;                                    // pings et rétroliens ignorés
      const g = txt(c, "wp:comment_date_gmt"), l = txt(c, "wp:comment_date"), stamp = wpDate(g) ? g : wpDate(l) ? l : "";   // date GMT absente (0000-00-00) : date locale
      comments.push({ id: Number(txt(c, "wp:comment_id")) || 0, parent: Number(txt(c, "wp:comment_parent")) || 0, author: htmlText(txt(c, "wp:comment_author")).slice(0, 60) || "Anonyme",
        approved: txt(c, "wp:comment_approved") === "1", ts: stamp ? Math.floor(Date.parse(stamp.replace(" ", "T") + "Z") / 1000) || 0 : 0, body: commentText(txt(c, "wp:comment_content")) });
    }
    const item = {
      id, type, title, slug: wpSlug(txt(it, "wp:post_name"), title, id), status, date: d?.date || "", time: d?.time || "", html: kid(it, "content:encoded")?.t ?? "",
      excerpt: htmlText(kid(it, "excerpt:encoded")?.t ?? ""), seo: seoDescription((k) => meta(it, k)), password: txt(it, "wp:post_password") !== "", sticky: txt(it, "wp:is_sticky") === "1", author: htmlText(txt(it, "dc:creator")), tags: [...new Set(tags)], categories: [...new Set(cats)],
      thumb: Number(meta(it, "_thumbnail_id")) || 0, link: txt(it, "link"), parent: Number(txt(it, "wp:post_parent")) || 0, order: Number(txt(it, "wp:menu_order")) || 0,
      commentsOpen: txt(it, "wp:comment_status") !== "closed", comments,
    };
    if (status === "private") skipped.private++;
    (type === "page" ? pages : posts).push(item);
  }
  return { site, posts, pages, attachments, other, skipped, menus, terms };
}

// ---------- Shortcodes WordPress ----------
const KNOWN_SC = /^(contact-form-7|wpforms|toc|nextpage|rev_slider|revslider|layerslider|vc_[\w-]+|et_pb_[\w-]+|fusion_[\w-]+|elementor-template|ninja_form|gravityform|mc4wp_form|jetpack-[\w-]+|tablepress|wpdiscuz[\w-]*)$/i;
const attrOf = (s, k) => { const m = new RegExp(`\\b${k}\\s*=\\s*(?:"([^"]*)"|'([^']*)'|([^\\s\\]]+))`, "i").exec(s); return m ? (m[1] ?? m[2] ?? m[3] ?? "") : ""; };
export function expandShortcodes(html, { attachments = new Map(), postId = 0, warnings = new Set() } = {}) {
  const imgs = (list) => `<div class="gallery">${list.map((a) => `<figure><img src="${a.url}" alt="${String(a.alt || a.title || "").replace(/"/g, "&quot;")}"></figure>`).join("")}</div>`;
  return String(html).slice(0, MAX_HTML).split(/(<pre[\s\S]*?<\/pre>|<code[\s\S]*?<\/code>)/i).map((part, n) => {
    if (n % 2) return part;
    let p = part;
    p = p.replace(/\[caption\b[^\]]*\]([\s\S]*?)\[\/caption\]/gi, (all, inner) => {
      const m = /^\s*((?:<a\b[^>]*>\s*)?<img\b[^>]*>(?:\s*<\/a>)?)\s*([\s\S]*?)\s*$/i.exec(inner);
      return m ? `<figure>${m[1]}${m[2] ? `<figcaption>${m[2]}</figcaption>` : ""}</figure>` : inner;
    });
    p = p.replace(/\[gallery\b([^\]]*)\]/gi, (all, a) => {
      const ids = attrOf(a, "ids").split(",").map((x) => Number(x.trim())).filter(Boolean);
      const list = ids.length ? ids.map((id) => attachments.get(id)).filter(Boolean) : [...attachments.values()].filter((x) => x.parent === postId);
      return list.length ? imgs(list) : "";
    });
    p = p.replace(/\[embed\b[^\]]*\]\s*(https?:\/\/[^\s[]+)\s*\[\/embed\]/gi, "<p>$1</p>")
      .replace(/\[(?:youtube|vimeo)\b[^\]]*\]\s*(https?:\/\/[^\s[]+)\s*\[\/(?:youtube|vimeo)\]/gi, "<p>$1</p>")
      .replace(/\[(?:youtube|vimeo)\s+(https?:\/\/[^\s\]]+)[^\]]*\]/gi, "<p>$1</p>")
      .replace(/\[(?:video|audio)\b([^\]]*)\](?:\s*\[\/(?:video|audio)\])?/gi, (all, a) => { const u = attrOf(a, "src") || attrOf(a, "mp4") || attrOf(a, "mp3"); return u ? `<p><a href="${u}">${u}</a></p>` : ""; });
    return p.replace(/\[(\/?)([a-z][\w-]*)((?:\s+[^\]]*)?)\]/gi, (all, closing, name, attrs) => {
      if (closing || /=/.test(attrs) || KNOWN_SC.test(name)) { warnings.add(`[${name}]`); return ""; }
      return all;                                                                  // « [sic] », « [1] »… : texte conservé
    });
  }).join("");
}

// Contenu classique de WordPress (sans <p>) : les lignes vides séparent les paragraphes (équivalent de wpautop)
export function autop(html) {
  const h = String(html);
  if (/<p[\s>]/i.test(h) || !/\n/.test(h)) return h;
  return h.split(/\n{2,}/).map((chunk) => {
    const c = chunk.trim(); if (!c) return "";
    return /^<(?:h[1-6]|ul|ol|li|table|pre|blockquote|figure|div|hr|iframe|section|article|!--)/i.test(c) ? c : `<p>${c.replace(/\n/g, "<br>")}</p>`;
  }).join("\n");
}

// ---------- HTML → Markdown ----------
const INLINE_SKIP_IMG = /\b(wp-smiley|emoji)\b/;
const IMG_FILE = /\.(?:png|jpe?g|gif|webp|avif|bmp)(?:[?#].*)?$/i;
const mdUrl = (u) => String(u).trim().replace(/\s/g, "%20").replace(/\(/g, "%28").replace(/\)/g, "%29").replace(/"/g, "%22").replace(/</g, "%3C").replace(/>/g, "%3E");
const safeHref = (u) => /^(https?:\/\/|mailto:|tel:|\/(?!\/))/i.test(u);
const resolveUrl = (u, base) => { u = String(u || "").trim(); if (!u) return ""; try { return new URL(u, base || undefined).href; } catch { return ""; } };
const BR = "\u0001";
const textOf = (n) => (n.x !== undefined ? n.x : n.n === "br" ? "\n" : (n.c || []).map(textOf).join(""));
const cls = (n) => ` ${n.a?.class || ""} `;
const has = (n, c) => cls(n).includes(` ${c} `);
// Adresse réelle d'une image : les extensions de chargement différé (« lazy load ») mettent un GIF transparent en data: dans src et la vraie adresse dans data-*.
const srcOf = (n, cx) => {
  const a = n.a, first = (s) => String(s || "").split(",")[0].trim().split(/\s+/)[0];
  for (const c of [a["data-orig-file"], a["data-src"], a["data-lazy-src"], a["data-original"], a.src, first(a.srcset), first(a["data-srcset"])]) if (c && !/^data:/i.test(c.trim())) return resolveUrl(c, cx.base);
  return "";
};

function wrap(mark, inner) {
  const m = /^(\s*)([\s\S]*?)(\s*)$/.exec(inner);
  return m[2] ? `${m[1]}${mark}${m[2]}${mark}${m[3]}` : inner;
}
function imgMd(n, cx) {
  if (INLINE_SKIP_IMG.test(n.a.class || "")) return n.a.alt || "";
  if ((n.a.width === "1" && n.a.height === "1") || /\b(pixel|tracking)\b/i.test(n.a.src || "")) return "";
  const abs = srcOf(n, cx); if (!abs || !/^https?:/.test(abs)) return "";
  const url = cx.mapImg ? cx.mapImg(abs) : abs;
  cx.images?.add(abs);
  return `![${String(n.a.alt || "").replace(/[[\]\n]/g, " ").replace(/\s+/g, " ").trim()}](${mdUrl(url || abs.replace(/^http:/, "https:"))})`;
}
function inlineMd(nodes, cx) {
  let out = "";
  for (const n of nodes) {
    if (n.x !== undefined) {
      out += n.x.replace(/[ \t\r\n\f\u00a0]+/g, " ").replace(/`/g, "'").replace(/\*/g, "∗");
      continue;
    }
    const kidsMd = () => inlineMd(n.c, cx);
    switch (n.n) {
      case "br": out += BR; break;
      case "strong": case "b": { const was = cx.strong; cx.strong = true; const inner = kidsMd(); cx.strong = was; out += was ? inner : wrap("**", inner.replace(/\*/g, "")); break; }
      case "em": case "i": case "cite": case "dfn": { const was = cx.em; cx.em = true; const inner = kidsMd(); cx.em = was; out += was ? inner : wrap("*", inner.replace(/\*/g, "")); break; }
      case "del": case "s": case "strike": out += wrap("~~", kidsMd().replace(/~/g, "")); break;
      case "mark": out += wrap("==", kidsMd().replace(/=/g, "")); break;
      case "code": case "kbd": case "samp": case "tt": { const t = textOf(n).replace(/`/g, "'").replace(/\s+/g, " ").trim(); out += t ? `\`${t}\`` : ""; break; }
      case "img": out += imgMd(n, cx); break;
      case "a": {
        if (/\bwp-block-file__button\b/.test(n.a.class || "")) break;                  // bouton « Télécharger » qui double le lien du fichier
        const href = resolveUrl(n.a.href, cx.base), inner = kidsMd().replace(/\u0001/g, " "), only = n.c.filter((x) => x.n || x.x?.trim());
        const mapped = href && cx.mapLink ? cx.mapLink(href) : null, target = mapped || href;
        if (!target || !safeHref(target)) { out += inner; break; }
        if (only.length === 1 && only[0].n === "img" && !mapped && (IMG_FILE.test(href) || href === srcOf(only[0], cx) || cx.attachmentUrls?.has(href))) { out += inner; break; }   // lien vers l'image elle-même
        const label = inner.replace(/[[\]]/g, "").trim();
        out += label ? `[${label}](${mdUrl(target)})` : "";
        break;
      }
      case "iframe": case "video": case "audio": case "embed": {
        const u = resolveUrl(n.a.src || n.c.find((x) => x.n === "source")?.a?.src, cx.base);
        if (/^https?:/.test(u)) out += `${BR}${embedUrl(u)}${BR}`;
        break;
      }
      case "#more": break;
      default: out += kidsMd();
    }
  }
  return out;
}

const NOSTART = /^(```|#{1,6}\s|>|:::|[-*+]\s|\d+[.)]\s|(-{3,}|\*{3,})\s*$|<!--)/;
const guard = (p) => (NOSTART.test(p) || /^\s*([-*]|\d+\.)\s/.test(p) ? `\u200b${p}` : p);
function paragraphs(run, cx) {
  const s = inlineMd(run, cx);
  return s.split(BR).map((p) => p.replace(/\]\(([^)\s]*)\)(?=\[)/g, "]($1) ").replace(/ {2,}/g, " ").trim()).filter(Boolean).map((p) => (/^https?:\/\/\S+$/.test(p) ? p : guard(p)));
}
const embedUrl = (u) => {
  const y = /^https?:\/\/(?:www\.)?(?:youtube(?:-nocookie)?\.com\/embed\/|youtu\.be\/)([\w-]{6,20})/.exec(u), v = /^https?:\/\/player\.vimeo\.com\/video\/(\d+)/.exec(u);
  return y ? `https://www.youtube.com/watch?v=${y[1]}` : v ? `https://vimeo.com/${v[1]}` : u;
};

function listMd(n, cx, depth) {
  const ordered = n.n === "ol", lines = [], pad = "  ".repeat(depth);
  let k = Number(n.a.start) || 1;
  for (const li of n.c.filter((x) => x.n === "li")) {
    const own = li.c.filter((x) => x.n !== "ul" && x.n !== "ol"), subs = li.c.filter((x) => x.n === "ul" || x.n === "ol");
    const text = inlineMd(own, cx).split(BR).join(" ").replace(/\s+/g, " ").trim();
    if (text || !subs.length) lines.push(`${pad}${ordered ? `${k}.` : "-"} ${text || "…"}`);
    for (const sub of subs) if (depth < 5) lines.push(listMd(sub, cx, depth + 1));
    k++;
  }
  return lines.join("\n");
}

function tableMd(t, cx) {
  const rows = [];
  const walk = (n) => { for (const x of n.c || []) { if (x.n === "tr") rows.push(x.c.filter((c) => c.n === "td" || c.n === "th")); else if (["thead", "tbody", "tfoot"].includes(x.n)) walk(x); } };
  walk(t);
  const cells = rows.map((r) => r.map((c) => inlineMd(c.c, cx).split(BR).join(" ").replace(/\|/g, "¦").replace(/\s+/g, " ").trim()));
  const cols = Math.max(0, ...cells.map((r) => r.length));
  if (!cols || !cells.length) return "";
  const pad = (r) => `| ${Array.from({ length: cols }, (_, i) => r[i] || " ").join(" | ")} |`;
  return [pad(cells[0]), `| ${Array(cols).fill("---").join(" | ")} |`, ...cells.slice(1).map(pad)].join("\n");
}

function langOf(n) {
  const code = n.c.find((x) => x.n === "code") || n, m = /(?:language|lang)-([\w+#.-]{1,20})/i.exec(`${n.a.class || ""} ${code.a?.class || ""}`) || /brush:\s*([\w+#.-]{1,20})/i.exec(n.a.class || "") || [];
  return (m[1] || n.a["data-lang"] || n.a["data-language"] || code.a?.["data-lang"] || "").toLowerCase().replace(/[^\w+#.-]/g, "").slice(0, 20);
}

function blocks(nodes, cx, depth = 0) {
  const out = []; let run = [];
  const flush = () => { if (run.length) { out.push(...paragraphs(run, cx)); run = []; } };
  if (depth > 60) return [inlineMd(nodes, cx).split(BR).join(" ").trim()].filter(Boolean);
  for (const n of nodes) {
    if (n.x !== undefined) { run.push(n); continue; }
    if (n.n === "#more") { flush(); out.push(MORE); continue; }
    if (!BLOCK.has(n.n) || n.n === "li" || n.n === "tr" || n.n === "td" || n.n === "th") { run.push(n); continue; }
    flush();
    switch (n.n) {
      case "h1": case "h2": case "h3": case "h4": case "h5": case "h6": {
        const t = inlineMd(n.c, cx).split(BR).join(" ").replace(/\s+/g, " ").trim();
        if (t) out.push(`${"#".repeat(Math.max(2, Number(n.n[1])))} ${t}`);
        break;
      }
      case "p": case "center": case "summary": case "dt": out.push(...paragraphs(n.c, cx)); break;
      case "ul": case "ol": { const l = listMd(n, cx, 0); if (l) out.push(l); break; }
      case "blockquote": {
        const inner = blocks(n.c, cx, depth + 1).join("\n\n");
        if (inner.trim()) out.push(inner.split("\n").map((l) => (l ? `> ${l}` : ">")).join("\n"));
        break;
      }
      case "pre": {
        const code = textOf(n).replace(/\r\n?/g, "\n").replace(/^\n+|\s+$/g, "").split("\n").map((l) => (l.startsWith("```") ? ` ${l}` : l)).join("\n");
        if (code) out.push(`\`\`\`${langOf(n)}\n${code}\n\`\`\``);
        break;
      }
      case "table": { const t = tableMd(n, cx); if (t) out.push(t); break; }
      case "hr": out.push("---"); break;
      case "iframe": case "video": case "audio": case "embed": out.push(...paragraphs([n], cx)); break;
      case "figure": case "div": case "section": case "article": case "aside": case "main": case "header": case "footer": case "nav": case "details": case "dl": case "dd": case "address": case "fieldset": case "figcaption": {
        const imgs = [];
        const find = (m) => { for (const x of m.c || []) { if (x.n === "img") imgs.push(x); else if (x.n) find(x); } };
        if (has(n, "gallery") || has(n, "wp-block-gallery") || has(n, "blocks-gallery-grid") || has(n, "tiled-gallery")) {
          find(n);
          const lines = imgs.map((i) => imgMd(i, cx)).filter(Boolean);
          if (lines.length > 1) { out.push(`:::gallery\n${lines.join("\n")}\n:::`); break; }
        }
        if (n.n === "figure") {
          find(n);
          if (imgs.length === 1) {
            const cap = n.c.find((x) => x.n === "figcaption"), im = imgMd(imgs[0], cx);
            if (im) { out.push(im); const t = cap ? inlineMd(cap.c, cx).split(BR).join(" ").replace(/\s+/g, " ").trim() : ""; if (t) out.push(guard(`*${t.replace(/\*/g, "")}*`)); }
            break;
          }
        }
        if (n.n === "figcaption") { out.push(...paragraphs(n.c, cx)); break; }
        out.push(...blocks(n.c, cx, depth + 1));
        break;
      }
      default: out.push(...blocks(n.c, cx, depth + 1));
    }
  }
  flush();
  return out;
}

// Prépare l'arbre : shortcodes puis paragraphes implicites puis analyse. Renvoie aussi les avertissements (shortcodes supprimés).
export function prepare(html, { attachments, postId } = {}) {
  const warnings = new Set(), src = expandShortcodes(autop(String(html).replace(/\r\n?/g, "\n")), { attachments, postId, warnings });   // paragraphes d'abord : les shortcodes produisent eux-mêmes des <p>
  return { tree: parseHtml(src), warnings: [...warnings] };
}
// Adresses (absolues) de toutes les images du contenu : sert à les télécharger avant la conversion.
export function imageUrls(tree, base) {
  const found = new Set(), cx = { base, images: found, mapImg: null };
  blocks(tree.c, cx);
  return [...found];
}
export function toMarkdown(tree, { base = "", mapImg = null, mapLink = null, attachmentUrls = null } = {}) {
  const md = blocks(tree.c, { base, mapImg, mapLink, attachmentUrls, images: new Set() }).join("\n\n");
  return md.replace(/\n{3,}/g, "\n\n").trim();
}
export const htmlToMarkdown = (html, opts = {}) => { const { tree, warnings } = prepare(html, opts); return { markdown: toMarkdown(tree, opts), warnings, images: imageUrls(tree, opts.base) }; };

// Description : résumé de l'extrait WordPress ou du premier paragraphe converti
export function describe(item, markdown) {
  const clean = (t) => t.replace(/!\[[^\]]*\]\([^)]*\)/g, "").replace(/\[([^\]]*)\]\([^)]*\)/g, "$1").replace(/[*`~=>#|]|:::\w*/g, "").replace(/\s+/g, " ").trim();
  const first = markdown.split(/\n\n/).map(clean).find((p) => p.length > 40 && !p.startsWith("<!--")) || "";
  const t = item.seo || (item.excerpt ? item.excerpt.replace(/\s+/g, " ") : first);
  return t.length > 160 ? `${t.slice(0, 160).replace(/\s+\S*$/, "")}…` : t;
}

// Menu WordPress → menu MD-CMS (deux niveaux au plus, 30 entrées au plus).
//  - resolve(id) donne { url, title } d'un contenu importé ou déjà présent, ou null ; term(id) donne le nom d'une catégorie ou étiquette ; hasTag(slug) dit si cette page de tag existera.
//  - Une rubrique sans adresse (« # », fréquente pour ouvrir un sous-menu) prend l'adresse de sa première entrée enfant ; sans enfant utilisable, elle est écartée.
//  - Écartées (et comptées) : contenu non importé, lien vide, adresse que MD-CMS refuserait. Les liens vers l'ancien site deviennent relatifs. Un orphelin remonte au premier niveau.
const MENU_URL = /^(\/[\w\-./#%]*|https?:\/\/[^\s"'<>]+)$/;
export function buildMenu(entries, { resolve = () => null, term = () => "", hasTag = () => true, base = "" } = {}) {
  const host = (u) => { try { return new URL(u).host.replace(/^www\./, ""); } catch { return ""; } }, own = host(base);
  const byId = new Map(entries.map((e) => [e.id, e])), out = [], seen = new Set(); let skipped = 0;
  const rootOf = (e) => { let n = 0; while (e.parent && byId.has(e.parent) && n++ < 20) e = byId.get(e.parent); return e; };
  const clean = (t) => String(t || "").replace(/\s+/g, " ").trim().slice(0, 60);
  const conv = (e) => {                                                           // { label, url } ; url === null pour une rubrique sans adresse
    let url = "", title = e.title;
    if (e.type === "post_type") { const r = resolve(e.objectId); if (r) { url = r.url; title = title || r.title; } }
    else if (e.type === "taxonomy") { const name = term(e.objectId); const slug = name ? slugify(name) : ""; if (slug && hasTag(slug)) { url = `/tags/${slug}/`; title = title || name; } }
    else { url = String(e.url || "").trim(); if (own && host(url) === own) { try { const u = new URL(url); url = (u.pathname || "/") + (u.hash || ""); } catch { url = ""; } } }
    title = clean(title); if (!title) return null;
    if (e.type === "custom" && (!url || url === "#")) return { label: title, url: null };
    if (!url || !MENU_URL.test(url) || url.length > 300) return null;
    return { label: title, url };
  };
  const isChild = (e) => e.parent && byId.has(e.parent), byOrder = (a, b) => a.order - b.order || a.id - b.id;
  for (const e of entries.filter((x) => !isChild(x)).sort(byOrder)) {            // premier niveau d'abord, quel que soit l'ordre dans le fichier
    const c = conv(e); if (!c || out.length >= 30) { skipped++; continue; }
    out.push({ ...c, _id: e.id });
  }
  for (const e of entries.filter(isChild).sort(byOrder)) {
    const c = conv(e), top = rootOf(e), parent = out.find((o) => o._id === top.id);
    if (!c || !c.url || !parent) { skipped++; continue; }                         // sous-rubrique sans adresse, ou parent écarté
    const key = `${top.id}|${c.url}|${c.label}`;
    if ((parent.children ??= []).length >= 15 || seen.has(key)) { skipped++; continue; }
    seen.add(key); parent.children.push(c);
  }
  const final = [];
  for (const o of out) { const { _id, ...m } = o; if (m.url === null) { if (!m.children?.length) { skipped++; continue; } m.url = m.children[0].url; } final.push(m); }
  return { items: final, skipped };
}
