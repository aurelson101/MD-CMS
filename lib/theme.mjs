// Thèmes : moteur de gabarits et validation d'un thème importé. Fonctions pures (aucune entrée/sortie, aucun code exécuté).
//
// Un thème est de la DONNÉE : un manifeste, une feuille de style, un gabarit de page (layout.html) et des images/polices.
// Le gabarit n'est pas du code : variables, blocs « si » et emplacements remplis par le générateur, rien d'autre. Pour qu'un thème
// importé ne puisse ni exécuter de script chez les lecteurs ni les pister, tout est vérifié à l'import ET le gabarit est réécrit
// en HTML canonique à partir de l'arbre validé (c'est cette version qui est servie) : une différence d'interprétation entre
// notre analyseur et le navigateur ne peut donc pas laisser passer de balise ou d'attribut dangereux.
import { parseHtml, VOID, MAX_HTML } from "./html.mjs";
import { esc } from "./markdown.mjs";

export const THEME_ID = /^[a-z][a-z0-9-]{2,30}$/;
// Variables (échappées) et emplacements (HTML produit par le générateur, jamais par le thème) autorisés
export const VARS = new Set(["site.title", "site.description", "site.url", "site.lang", "year", "path", "page.title", "layout_class", "theme.url"]);
export const SLOTS = new Set(["announce", "logo", "banner", "nav", "sidebar_left", "sidebar_right", "content", "footer"]);
const CONDS = new Set([...SLOTS, "site.description"]);
export const REQUIRED_SLOTS = ["content"];

const TAGS = new Set(["a", "article", "aside", "b", "br", "div", "em", "figure", "figcaption", "footer", "form", "h1", "h2", "h3", "h4", "h5", "h6", "header", "hr", "i", "img", "input", "label",
  "li", "main", "nav", "ol", "p", "picture", "section", "small", "source", "span", "strong", "time", "ul"]);
const ATTRS = new Set(["class", "id", "lang", "dir", "role", "title", "href", "src", "alt", "width", "height", "loading", "for", "name", "type", "placeholder", "maxlength", "action", "method", "rel",
  "srcset", "sizes", "media", "datetime"]);
const URL_ATTRS = new Set(["href", "src", "action", "srcset"]);
const INPUT_TYPES = new Set(["checkbox", "search", "text"]);
const BANNED = /<\s*\/?\s*(script|style|iframe|frame|frameset|object|embed|applet|template|textarea|select|button|svg|math|link|meta|base|title|noscript|audio|video|canvas|dialog|portal|head|body|html)\b/i;

const M0 = "\uE000", M1 = "\uE001", MARK = new RegExp(`${M0}(\\d+)${M1}`, "g");

// ---------- Étape 1 : balises de gabarit → repères, après quoi le reste est du HTML ordinaire ----------
function lift(src) {
  const tags = [];
  const out = String(src).replace(/\{\{\{\s*([^{}]*?)\s*\}\}\}|\{\{\s*([^{}]*?)\s*\}\}/g, (all, raw, any) => {
    const body = (raw ?? any).trim(); let t;
    if (raw !== undefined) { if (!SLOTS.has(body)) throw new Error(`Emplacement inconnu : {{{${body}}}} (autorisés : ${[...SLOTS].join(", ")}).`); t = { k: "raw", name: body }; }
    else if (body.startsWith("!")) t = { k: "comment" };
    else if (body === "else") t = { k: "else" };
    else if (body === "/if" || body === "/unless") t = { k: "end", of: body.slice(1) };
    else if (/^#(if|unless)\s+/.test(body)) { const [, kind, name] = /^#(if|unless)\s+(\S+)$/.exec(body) || []; if (!CONDS.has(name)) throw new Error(`Condition inconnue : « ${body} ».`); t = { k: kind, name }; }
    else { if (!VARS.has(body)) throw new Error(`Variable inconnue : {{${body}}} (autorisées : ${[...VARS].join(", ")}).`); t = { k: "var", name: body }; }
    tags.push(t); return `${M0}${tags.length - 1}${M1}`;
  });
  if (/\{\{|\}\}/.test(out)) throw new Error("Balise de gabarit mal formée (« {{ » ou « }} » isolé).");
  return { html: out, tags };
}

// ---------- Étape 2 : validation de l'arbre HTML ----------
const hasMark = (s) => s.includes(M0);
const URL_PREFIX_VARS = new Set(["site.url", "theme.url", "path"]);   // seules variables dont la valeur est une adresse produite par le générateur
function urlOk(v, tag, tags) {
  const s = v.replace(MARK, "").trim().toLowerCase();
  if (/[\u0000-\u0020\u007f-\u009f]/.test(s)) return false;               // espace ou caractère de contrôle dans l'adresse : le navigateur les retire (« java\tscript: »)
  if (v.trim().startsWith(M0)) { const t = tags[Number(new RegExp(`^${M0}(\\d+)${M1}`).exec(v.trim())[1])]; return t.k === "var" && URL_PREFIX_VARS.has(t.name); }
  if (hasMark(v)) return false;                                                // variable au milieu d'une adresse : refusé
  if (/^(\/(?!\/)|#|https:\/\/|mailto:|tel:)/.test(s) || (!/^[a-z][a-z0-9+.-]*:/.test(s) && !s.startsWith("//") && s.length)) return true;   // relative, ancre, https, mailto, tel
  return tag === "img" && /^data:image\/(png|jpeg|webp|gif);base64,[a-z0-9+/=]+$/.test(s);
}
function check(nodes, tags, depth = 0) {
  if (depth > 40) throw new Error("Gabarit trop profondément imbriqué.");
  const stack = [];                                                             // blocs si/sinon ouverts dans cette liste d'enfants
  for (const n of nodes) {
    if (n.x !== undefined) {
      for (const m of n.x.matchAll(MARK)) {
        const t = tags[Number(m[1])];
        if (t.k === "if" || t.k === "unless") stack.push(t);
        else if (t.k === "else") { if (!stack.length || stack.at(-1).else) throw new Error("« {{else}} » sans « {{#if}} »."); stack.at(-1).else = true; }
        else if (t.k === "end") { const o = stack.pop(); if (!o || o.k !== t.of) throw new Error("Bloc « {{/" + t.of + "}} » sans ouverture correspondante."); }
      }
      continue;
    }
    if (!TAGS.has(n.n)) throw new Error(`Balise <${n.n}> non autorisée dans un gabarit.`);
    for (const [k, v] of Object.entries(n.a)) {
      if (hasMark(k)) throw new Error("Une balise de gabarit ne peut pas servir de nom d'attribut.");
      const low = k.toLowerCase();
      if (low.startsWith("on") || low === "style" || low === "srcdoc" || low === "formaction") throw new Error(`Attribut « ${k} » interdit.`);
      if (!(ATTRS.has(low) || low.startsWith("aria-") || low.startsWith("data-"))) throw new Error(`Attribut « ${k} » non autorisé sur <${n.n}>.`);
      for (const m of v.matchAll(MARK)) { const t = tags[Number(m[1])]; if (t.k !== "var") throw new Error("Seules des variables {{…}} sont permises dans la valeur d'un attribut."); }
      if (URL_ATTRS.has(low)) for (const part of (low === "srcset" ? v.split(",").map((x) => x.trim().split(/\s+/)[0]) : [v])) if (!urlOk(part, n.n, tags)) throw new Error(`Adresse refusée dans ${k}="${v.slice(0, 60)}" (relative, https, mailto ou tel seulement).`);
    }
    if (n.n === "form" && (n.a.action !== "/recherche/" || String(n.a.method || "get").toLowerCase() !== "get")) throw new Error("Un <form> n'est autorisé que pour la recherche : action=\"/recherche/\" method=\"get\".");
    if (n.n === "input" && !INPUT_TYPES.has(String(n.a.type || "text").toLowerCase())) throw new Error("Type de champ <input> non autorisé (checkbox, search ou text).");
    if (n.n === "a" && n.a.rel === undefined && /^https?:/i.test(n.a.href || "")) n.a.rel = "noopener";
    check(n.c || [], tags, depth + 1);
  }
  if (stack.length) throw new Error("Bloc « {{#" + stack.at(-1).k + "}} » jamais refermé dans son élément.");
}

// ---------- Étape 3 : sérialisation canonique ----------
const attr = (v) => String(v).replace(/&/g, "&amp;").replace(/"/g, "&quot;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
const text = (v) => String(v).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
function ser(nodes) {
  return nodes.map((n) => {
    if (n.x !== undefined) return text(n.x);
    if (n.n === "#more") return "";
    const a = Object.entries(n.a).map(([k, v]) => ` ${k.toLowerCase()}="${attr(v)}"`).join("");
    return VOID.has(n.n) ? `<${n.n}${a}>` : `<${n.n}${a}>${ser(n.c)}</${n.n}>`;
  }).join("");
}

// ---------- Étape 4 : programme de rendu ----------
function program(canon, tags) {
  const root = { c: [] }, stack = [{ node: root, branch: root.c }];
  let i = 0;
  const push = (x) => stack.at(-1).branch.push(x);
  for (const m of canon.matchAll(MARK)) {
    if (m.index > i) push({ s: canon.slice(i, m.index) });
    i = m.index + m[0].length;
    const t = tags[Number(m[1])];
    if (t.k === "var") push({ v: t.name }); else if (t.k === "raw") push({ r: t.name });
    else if (t.k === "if" || t.k === "unless") { const node = { not: t.k === "unless", name: t.name, yes: [], no: [] }; push(node); stack.push({ node, branch: node.yes }); }
    else if (t.k === "else") stack.at(-1).branch = stack.at(-1).node.no;
    else if (t.k === "end") stack.pop();
  }
  if (i < canon.length) push({ s: canon.slice(i) });
  return root.c;
}
const run = (nodes, ctx) => nodes.map((n) => {
  if (n.s !== undefined) return n.s;
  if (n.v) return esc(String(ctx.vars[n.v] ?? ""));
  if (n.r) return String(ctx.slots[n.r] ?? "");
  const val = SLOTS.has(n.name) ? ctx.slots[n.name] : ctx.vars[n.name];
  return run(Boolean(val && String(val).trim()) !== n.not ? n.yes : n.no, ctx);
}).join("");

// Compile et valide un gabarit : lève une erreur lisible, sinon renvoie { render(ctx), html } où html est la forme canonique.
export function compileLayout(src) {
  const raw = String(src).replace(/\s+$/, "");     // le saut de ligne final du fichier n'appartient pas au gabarit
  if (raw.length > 100_000) throw new Error("Gabarit trop volumineux (100 Ko maximum).");
  if (BANNED.test(raw.replace(/\{\{[\s\S]*?\}\}/g, ""))) throw new Error(`Balise interdite dans le gabarit : ${BANNED.exec(raw.replace(/\{\{[\s\S]*?\}\}/g, ""))[1]} (pas de script, style, cadre, objet, bouton ni formulaire hors recherche).`);
  const { html, tags } = lift(raw);
  const tree = parseHtml(html.slice(0, MAX_HTML), { raw: new Set() });   // les balises à risque sont déjà refusées plus haut : l'analyseur ne doit rien ignorer
  check(tree.c, tags);
  for (const need of REQUIRED_SLOTS) if (!tags.some((t) => t.k === "raw" && t.name === need)) throw new Error(`Le gabarit doit contenir l'emplacement {{{${need}}}}.`);
  const canon = ser(tree.c);
  if ((canon.match(MARK) || []).length !== tags.length) throw new Error("Une partie du gabarit n'a pas pu être analysée (balise mal fermée ou mal placée).");
  const prog = program(canon, tags);
  const source = canon.replace(MARK, (_, i) => { const x = tags[Number(i)]; return x.k === "raw" ? `{{{${x.name}}}}` : x.k === "var" ? `{{${x.name}}}` : x.k === "if" || x.k === "unless" ? `{{#${x.k} ${x.name}}}` : x.k === "else" ? "{{else}}" : x.k === "end" ? `{{/${x.of}}}` : ""; });
  return { render: (ctx) => run(prog, ctx), html: source };   // html : gabarit canonique (balises de gabarit reconstituées), relisible par compileLayout
}

// ---------- Feuille de style ----------
const unescapeCss = (s) => s.replace(/\\([0-9a-f]{1,6})\s?/gi, (_, h) => { const n = parseInt(h, 16); return n && n <= 0x10ffff ? String.fromCodePoint(n) : ""; }).replace(/\\(.)/gs, "$1");
export function validateCss(css) {
  const raw = String(css);
  if (raw.length > 300_000) throw new Error("Feuille de style trop volumineuse (300 Ko maximum).");
  const norm = unescapeCss(raw.replace(/\/\*[\s\S]*?\*\//g, "")).replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, "");
  if (/@import\b/i.test(norm)) throw new Error("@import est interdit : placez tout le style dans un seul fichier.");
  if (/["']\s*(?:[a-z][a-z0-9+.-]*:|\/\/)|\b(?:image-set|src|cross-fade|element|paint)\s*\(/i.test(norm)) throw new Error("Ressource externe ou fonction d'image non permise (image-set, src(), chaîne « https://… ») : utilisez url() vers un fichier du thème.");
  if (/expression\s*\(|behavior\s*:|-moz-binding|javascript\s*:|vbscript\s*:|<\s*\/?\s*(script|style)/i.test(norm)) throw new Error("Construction CSS interdite (expression, behavior, javascript:, balise).");
  for (const m of norm.matchAll(/url\(\s*(['"]?)(.*?)\1\s*\)/gis)) {
    const u = m[2].trim();
    if (!(/^(?!\/\/)(?![a-z][a-z0-9+.-]*:)[^\s]+$/i.test(u) || /^data:(image\/(png|jpeg|webp|gif)|font\/woff2?);base64,[a-z0-9+/=]+$/i.test(u) || u.startsWith("#"))) throw new Error(`url(${u.slice(0, 50)}) refusé : seules les images et polices du thème (adresses relatives) sont permises, pas de ressource externe.`);
  }
  if (/\burl\s*\(/i.test(norm.replace(/url\(\s*(['"]?)(.*?)\1\s*\)/gis, ""))) throw new Error("url() mal formé.");
  return true;
}

// ---------- Manifeste et fichiers ----------
const FILE = /^(theme\.json|layout\.html|style\.css|screenshot\.(png|jpe?g|webp)|README(\.md|\.txt)?|LICENSE(\.txt|\.md)?|assets\/[a-z0-9][a-z0-9._-]{0,60}\.(png|jpe?g|webp|gif|avif|woff2?|ico))$/i;
const MAGIC = { png: (b) => b.subarray(0, 4).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47])), jpg: (b) => b[0] === 0xff && b[1] === 0xd8, jpeg: (b) => b[0] === 0xff && b[1] === 0xd8,
  webp: (b) => b.subarray(0, 4).toString() === "RIFF" && b.subarray(8, 12).toString() === "WEBP", gif: (b) => b.subarray(0, 4).toString() === "GIF8", avif: (b) => b.subarray(4, 12).toString().startsWith("ftyp"),
  woff2: (b) => b.subarray(0, 4).toString() === "wOF2", woff: (b) => b.subarray(0, 4).toString() === "wOFF", ico: (b) => b.length > 4 && b[2] === 1 && b[3] === 0 };
export const themeFileOk = (name) => FILE.test(name) && !name.includes("..");
export function validateManifest(m) {
  if (!m || typeof m !== "object") throw new Error("theme.json illisible.");
  const s = (v, max) => String(v ?? "").replace(/[\u0000-\u001f<>]/g, "").trim().slice(0, max);
  const id = String(m.id || ""); if (!THEME_ID.test(id)) throw new Error("theme.json : « id » invalide (a-z, 0-9, tirets ; 3 à 31 caractères, commence par une lettre).");
  const name = s(m.name, 40), version = s(m.version, 20);
  if (!name) throw new Error("theme.json : « name » requis."); if (!/^\d+\.\d+\.\d+([-+][\w.]+)?$/.test(version)) throw new Error("theme.json : « version » doit être de la forme 1.2.3.");
  return { id, name, version, author: s(m.author, 60), description: s(m.description, 200), license: s(m.license, 30) };
}
// entries : [{ name, size, read() }] d'une archive ; renvoie { manifest, files: Map(nom → Buffer), layout: compilé|null, css: texte|null }
export function validatePackage(entries) {
  const files = new Map(); let total = 0;
  for (const e of entries) {
    const name = e.name.replace(/^\.\//, "");
    if (/(^|\/)__MACOSX\//.test(name) || /(^|\/)\.DS_Store$/.test(name)) continue;
    if (!themeFileOk(name)) throw new Error(`Fichier non autorisé dans un thème : « ${name.slice(0, 60)} » (autorisés : theme.json, layout.html, style.css, assets/ avec images et polices, screenshot, README, LICENSE).`);
    const max = name === "layout.html" ? 100_000 : name === "style.css" ? 300_000 : /^assets\//.test(name) ? 2_000_000 : name.startsWith("screenshot") ? 1_000_000 : 60_000;
    if (e.size > max) throw new Error(`« ${name} » est trop volumineux (${Math.round(max / 1000)} Ko maximum).`);
    total += e.size; if (total > 10_000_000) throw new Error("Thème trop volumineux (10 Mo maximum).");
    if (files.has(name)) throw new Error(`« ${name} » est présent deux fois.`);
    const data = e.read(), ext = name.split(".").pop().toLowerCase();
    if (MAGIC[ext] && !MAGIC[ext](data)) throw new Error(`« ${name} » n'est pas un fichier ${ext.toUpperCase()} valide.`);
    files.set(name, data);
  }
  if (files.size > 200) throw new Error("Trop de fichiers (200 maximum).");
  if (!files.has("theme.json")) throw new Error("theme.json manquant à la racine de l'archive.");
  let manifest; try { manifest = validateManifest(JSON.parse(files.get("theme.json").toString("utf8"))); } catch (e) { throw new Error(e instanceof SyntaxError ? "theme.json n'est pas du JSON valide." : e.message); }
  let layout = null, css = null;
  if (files.has("layout.html")) { try { layout = compileLayout(files.get("layout.html").toString("utf8")); } catch (e) { throw new Error(`layout.html : ${e.message}`); } }
  if (files.has("style.css")) { css = files.get("style.css").toString("utf8"); try { validateCss(css); } catch (e) { throw new Error(`style.css : ${e.message}`); } }
  if (!layout && !css) throw new Error("Un thème doit fournir au moins layout.html ou style.css.");
  // Les images référencées par la feuille de style doivent exister dans le thème
  if (css) for (const m of css.matchAll(/url\(\s*(['"]?)(?!data:|#)(.*?)\1\s*\)/gi)) { const p = m[2].replace(/^\.\//, "").replace(/[?#].*$/, ""); if (p && !files.has(p)) throw new Error(`style.css : « ${p} » n'existe pas dans le thème.`); }
  return { manifest, files, layout, css };
}
