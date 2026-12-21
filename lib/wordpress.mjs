// Migration WordPress → MD-CMS : lecture de l'export WXR (XML) et conversion HTML → Markdown du dialecte de MD-CMS.
// Fonctions pures : aucune entrée/sortie, aucun réseau, aucune dépendance. L'import lui-même (images, enregistrement) est dans server/wpimport.mjs.
//
// Le Markdown produit respecte les limites du dialecte (lib/markdown.mjs) : pas d'échappement par « \ », pas de saut de ligne forcé
// (un <br> devient un nouveau paragraphe), éléments de liste en texte seul, tableaux et citations à une ligne par rangée.
import { slugify } from "./markdown.mjs";

export const MORE = "<!--more-->";
const MAX_HTML = 2_000_000;

// ---------- Entités et texte ----------
const ENT = {
  amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: "\u00a0", hellip: "…", mdash: "—", ndash: "–", laquo: "«", raquo: "»", lsquo: "‘", rsquo: "’", sbquo: "‚",
  ldquo: "“", rdquo: "”", bdquo: "„", eacute: "é", egrave: "è", ecirc: "ê", euml: "ë", agrave: "à", acirc: "â", auml: "ä", ccedil: "ç", icirc: "î", iuml: "ï",
  ocirc: "ô", ouml: "ö", ugrave: "ù", ucirc: "û", uuml: "ü", oelig: "œ", Eacute: "É", Egrave: "È", Ecirc: "Ê", Agrave: "À", Ccedil: "Ç", Ocirc: "Ô", Icirc: "Î",
  euro: "€", copy: "©", reg: "®", trade: "™", deg: "°", middot: "·", bull: "•", times: "×", divide: "÷", frac12: "½", frac14: "¼", sect: "§", para: "¶", pound: "£",
  yen: "¥", cent: "¢", plusmn: "±", micro: "µ", szlig: "ß", ntilde: "ñ", aacute: "á", iacute: "í", oacute: "ó", uacute: "ú", larr: "←", rarr: "→", uarr: "↑", darr: "↓",
  check: "✓", infin: "∞", ne: "≠", le: "≤", ge: "≥", thinsp: "\u2009", ensp: "\u2002", emsp: "\u2003", zwj: "", zwnj: "", shy: "",
};
export const decodeEntities = (s) => String(s).replace(/&(#x[0-9a-f]+|#\d+|[a-z][a-z0-9]*);/gi, (all, e) => {
  if (e[0] === "#") {
    const n = e[1] === "x" || e[1] === "X" ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10);
    if (!Number.isFinite(n) || n > 0x10ffff || (n < 32 && ![9, 10, 13].includes(n)) || (n >= 0xd800 && n <= 0xdfff)) return "";
    return String.fromCodePoint(n);
  }
  return ENT[e] ?? ENT[e.toLowerCase()] ?? all;
});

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
const DEFAULT_CATS = new Set(["uncategorized", "non-classe", "sin-categoria", "unkategorisiert", "senza-categoria"]);
const wpDate = (s) => { const m = /^(\d{4})-(\d{2})-(\d{2})[ T](\d{2}):(\d{2})/.exec(s || ""); return m && m[1] !== "0000" ? { date: `${m[1]}-${m[2]}-${m[3]}`, time: `${m[4]}:${m[5]}` } : null; };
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
  const posts = [], pages = [], attachments = new Map(), other = {}, skipped = { trash: 0, private: 0 };
  for (const it of kids(ch, "item")) {
    const type = txt(it, "wp:post_type"), id = Number(txt(it, "wp:post_id")) || 0, status = txt(it, "wp:status");
    if (type === "attachment") {
      const url = txt(it, "wp:attachment_url");
      if (url) attachments.set(id, { id, url, title: htmlText(txt(it, "title")), parent: Number(txt(it, "wp:post_parent")) || 0, alt: meta(it, "_wp_attachment_image_alt") });
      continue;
    }
    if (type !== "post" && type !== "page") { other[type || "?"] = (other[type || "?"] || 0) + 1; continue; }
    if (status === "trash" || status === "auto-draft" || status === "inherit") { skipped.trash++; continue; }
    const title = htmlText(txt(it, "title")), d = wpDate(txt(it, "wp:post_date")) || wpDate(txt(it, "wp:post_date_gmt"));
    const tags = [], cats = [];
    for (const c of kids(it, "category")) {
      const name = htmlText(c.t).slice(0, 40); if (!name) continue;
      if (c.a.domain === "post_tag") tags.push(name); else if (c.a.domain === "category" && !DEFAULT_CATS.has(String(c.a.nicename || "").toLowerCase())) cats.push(name);
    }
    const comments = [];
    for (const c of kids(it, "wp:comment")) {
      const kind = txt(c, "wp:comment_type");
      if (kind && kind !== "comment") continue;                                    // pings et rétroliens ignorés
      const when = wpDate(txt(c, "wp:comment_date_gmt")) || wpDate(txt(c, "wp:comment_date")), t = txt(c, "wp:comment_date_gmt") || txt(c, "wp:comment_date");
      comments.push({ id: Number(txt(c, "wp:comment_id")) || 0, parent: Number(txt(c, "wp:comment_parent")) || 0, author: htmlText(txt(c, "wp:comment_author")).slice(0, 60) || "Anonyme",
        approved: txt(c, "wp:comment_approved") === "1", ts: when ? Math.floor(Date.parse(t.replace(" ", "T") + "Z") / 1000) || 0 : 0, body: htmlText(txt(c, "wp:comment_content")).slice(0, 2000) });
    }
    const item = {
      id, type, title, slug: wpSlug(txt(it, "wp:post_name"), title, id), status, date: d?.date || "", time: d?.time || "", html: kid(it, "content:encoded")?.t ?? "",
      excerpt: htmlText(kid(it, "excerpt:encoded")?.t ?? ""), author: htmlText(txt(it, "dc:creator")), tags: [...new Set(tags)], categories: [...new Set(cats)],
      thumb: Number(meta(it, "_thumbnail_id")) || 0, link: txt(it, "link"), parent: Number(txt(it, "wp:post_parent")) || 0, order: Number(txt(it, "wp:menu_order")) || 0,
      commentsOpen: txt(it, "wp:comment_status") !== "closed", comments,
    };
    if (status === "private") skipped.private++;
    (type === "page" ? pages : posts).push(item);
  }
  return { site, posts, pages, attachments, other, skipped };
}

// ---------- HTML : analyse tolérante ----------
const VOID = new Set(["br", "hr", "img", "input", "meta", "link", "source", "track", "wbr", "area", "base", "col", "embed", "param"]);
const RAW = new Set(["script", "style", "noscript", "template", "textarea", "svg", "canvas", "select", "button", "form", "head", "object"]);
const BLOCK = new Set(["address", "article", "aside", "blockquote", "dd", "details", "div", "dl", "dt", "fieldset", "figure", "footer", "h1", "h2", "h3", "h4", "h5", "h6", "header", "hr", "main",
  "nav", "ol", "p", "pre", "section", "table", "ul", "center", "figcaption", "summary", "li", "tr", "td", "th", "thead", "tbody", "tfoot", "iframe", "video", "audio", "embed"]);
const attrRe = /([a-zA-Z_:][-\w:.]*)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'>]+)))?/g;

export function parseHtml(src) {
  const s = String(src).slice(0, MAX_HTML), root = { n: "#root", a: {}, c: [] }, stack = [root];
  const top = () => stack[stack.length - 1];
  const popTo = (name) => { for (let k = stack.length - 1; k > 0; k--) { if (stack[k].n === name) { stack.length = k; return true; } } return false; };
  let i = 0;
  const text = (t) => { if (t) top().c.push({ x: decodeEntities(t) }); };
  while (i < s.length) {
    const lt = s.indexOf("<", i);
    if (lt < 0) { text(s.slice(i)); break; }
    if (lt > i) text(s.slice(i, lt));
    if (s.startsWith("<!--", lt)) {
      const e = s.indexOf("-->", lt + 4), end = e < 0 ? s.length : e + 3;
      if (/^<!--\s*more\b[^>]*-->/i.test(s.slice(lt, end))) top().c.push({ n: "#more", a: {}, c: [] });   // marqueur « Lire la suite » de WordPress
      i = end; continue;                                                                                   // commentaires Gutenberg (<!-- wp:… -->) ignorés
    }
    const close = /^<\/([a-zA-Z][\w:-]*)\s*>/.exec(s.slice(lt, lt + 80));
    if (close) { popTo(close[1].toLowerCase()); i = lt + close[0].length; continue; }
    const open = /^<([a-zA-Z][\w:-]*)/.exec(s.slice(lt, lt + 80));
    if (!open) { text("<"); i = lt + 1; continue; }
    let j = lt + open[0].length, q = "";
    for (; j < s.length; j++) { const ch = s[j]; if (q) { if (ch === q) q = ""; } else if (ch === '"' || ch === "'") q = ch; else if (ch === ">") break; }
    const name = open[1].toLowerCase(), rawAttrs = s.slice(lt + open[0].length, j).replace(/\/\s*$/, ""), a = {};
    for (const m of rawAttrs.matchAll(attrRe)) a[m[1].toLowerCase()] = decodeEntities(m[2] ?? m[3] ?? m[4] ?? "");
    i = j + 1;
    if (RAW.has(name)) { const e = s.toLowerCase().indexOf(`</${name}`, i); i = e < 0 ? s.length : (s.indexOf(">", e) + 1 || s.length); continue; }
    // Fermetures implicites usuelles
    if (BLOCK.has(name) && name !== "li" && name !== "td" && name !== "th" && name !== "tr") { while (top().n === "p") stack.pop(); }
    if (name === "li") { for (let k = stack.length - 1; k > 0; k--) { if (stack[k].n === "ul" || stack[k].n === "ol") break; if (stack[k].n === "li") { stack.length = k; break; } } }
    if (name === "td" || name === "th") { for (let k = stack.length - 1; k > 0; k--) { if (stack[k].n === "tr" || stack[k].n === "table") break; if (stack[k].n === "td" || stack[k].n === "th") { stack.length = k; break; } } }
    if (name === "tr") { for (let k = stack.length - 1; k > 0; k--) { if (stack[k].n === "table") break; if (stack[k].n === "tr") { stack.length = k; break; } } }
    const node = { n: name, a, c: [] }; top().c.push(node);
    if (!VOID.has(name) && !/\/\s*>$/.test(s.slice(lt, j + 1)) && stack.length < 120) stack.push(node);
  }
  return root;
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
const srcOf = (n, cx) => { const a = n.a; return resolveUrl(a.src || a["data-src"] || a["data-lazy-src"] || a["data-orig-file"] || "", cx.base); };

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
  return s.split(BR).map((p) => p.replace(/ {2,}/g, " ").trim()).filter(Boolean).map((p) => (/^https?:\/\/\S+$/.test(p) ? p : guard(p)));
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
  const warnings = new Set(), src = expandShortcodes(autop(html), { attachments, postId, warnings });   // paragraphes d'abord : les shortcodes produisent eux-mêmes des <p>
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
  const t = item.excerpt ? item.excerpt.replace(/\s+/g, " ") : first;
  return t.length > 160 ? `${t.slice(0, 160).replace(/\s+\S*$/, "")}…` : t;
}
