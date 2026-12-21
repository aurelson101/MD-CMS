// Markdown minimal et sûr : tout le HTML saisi est échappé.
import { highlight } from "./highlight.mjs";
import { renderMermaid } from "./mermaid.mjs";
export const MORE_MARKER = "<!--more-->";

export const esc = (s) =>
  String(s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

export const slugify = (s) =>
  s.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");

export const safeUrl = (u) =>
  /^(https?:\/\/|mailto:|\/|#|\.{1,2}\/)/i.test(u) || /^[\w-]+(\/|\.[\w-]+(\/|$)|$)/.test(u) ? u : "#";

// Texte brut pour extraits et recherche
export const plainText = (md) =>
  md.replace(/<!--more-->/g, " ").replace(/^:::.*$/gm, " ").replace(/```[\s\S]*?```/g, " ").replace(/!\[[^\]]*\]\([^)]*\)/g, " ")
    .replace(/\[([^\]]+)\]\([^)]*\)/g, "$1").replace(/^[#>\-*\d.\s|:]+/gm, " ").replace(/[*_`|]/g, "").replace(/\s+/g, " ").trim();

const CALLOUT_ICON = { note: "📝", info: "ℹ️", tip: "💡", success: "✅", warning: "⚠️", danger: "🚨" };
const CALLOUT_NAME = { note: "Note", info: "Information", tip: "Astuce", success: "Réussi", warning: "Attention", danger: "Danger" };
// Raccourcis :nom: (le sélecteur d'emojis de l'éditeur insère directement le caractère)
const EMOJI = {
  warning: "⚠️", check: "✅", x: "❌", lock: "🔒", key: "🔑", shield: "🛡️", bug: "🐛", bulb: "💡", pin: "📌", fire: "🔥", rocket: "🚀", gear: "⚙️",
  computer: "🖥️", package: "📦", test: "🧪", chart: "📊", search: "🔍", tools: "🧰", memo: "📝", point_right: "👉", star: "⭐", target: "🎯", globe: "🌐",
  floppy: "💾", siren: "🚨", info: "ℹ️", eyes: "👀", thumbsup: "👍", tada: "🎉", skull: "💀", mag: "🔎", zap: "⚡", cloud: "☁️", smile: "🙂",
};

// URL : accepte une paire de parenthèses (ex. Wikipédia) et un titre facultatif ignoré
const URL_PART = String.raw`((?:[^()\s]|\([^()\s]*\))+)(?:\s+&quot;[^&]*&quot;)?`;
const BARE = /(^|[\s(])(https?:\/\/[^\s<>"]*[^\s<>".,;:!?)'\]])/g;
// Lie les adresses nues, hors balises et hors liens existants
const autolink = (html) => {
  let inA = 0;
  return html.split(/(<[^>]*>)/).map((part, i) => {
    if (i % 2) { if (/^<a[\s>]/i.test(part)) inA++; else if (/^<\/a>/i.test(part)) inA = Math.max(0, inA - 1); return part; }
    return inA ? part : part.replace(BARE, (_, pre, u) => `${pre}<a href="${safeUrl(u)}" rel="noopener">${u}</a>`);
  }).join("");
};
export function inline(text) {
  const codes = [];
  let s = esc(text).replace(/`([^`]+)`/g, (_, c) => `\u0000${codes.push(c) - 1}\u0000`);
  s = s
    .replace(/&lt;((?:https?:\/\/|mailto:)[^\s<>]+?)&gt;/g, (_, u) => `<a href="${safeUrl(u)}"${u.startsWith("http") ? ' rel="noopener"' : ""}>${u.replace(/^mailto:/, "")}</a>`)
    .replace(new RegExp(String.raw`!\[([^\]]*)\]\(` + URL_PART + String.raw`\)`, "g"), (_, a, u) => `<img src="${safeUrl(u)}" alt="${a}" loading="lazy">`)
    .replace(new RegExp(String.raw`\[([^\]]+)\]\(` + URL_PART + String.raw`\)`, "g"), (_, t, u) => `<a href="${safeUrl(u)}"${/^https?:/i.test(u) ? ' rel="noopener"' : ""}>${t}</a>`)
    .replace(/\*\*([^*]+)\*\*/g, "<strong>$1</strong>")
    .replace(/(^|[^*])\*([^*\s][^*]*)\*/g, "$1<em>$2</em>")
    .replace(/~~([^~]+)~~/g, "<del>$1</del>")
    .replace(/==([^=]+)==/g, "<mark>$1</mark>")
    .replace(/\{(rouge|vert|bleu|orange|violet|cyan|gris):([^{}]+)\}/g, (_, c, t) => `<span class="c-${c}">${t}</span>`)
    .replace(/:([a-z0-9_+]+):/g, (all, k) => EMOJI[k] || all);
  s = autolink(s);
  return s.replace(/\u0000(\d+)\u0000/g, (_, i) => `<code>${codes[i]}</code>`);
}

const cells = (l) => l.trim().replace(/^\||\|$/g, "").split("|").map((c) => c.trim());
const TABLE_SEP = /^\s*\|?\s*:?-{2,}:?\s*(\|\s*:?-{2,}:?\s*)*\|?\s*$/;
const LIST = /^\s*([-*]|\d+\.)\s+/;

// Liste (éventuellement imbriquée par indentation) ; « [ ] » / « [x] » en début d'élément = case à cocher
const indentOf = (l) => l.match(/^\s*/)[0].replace(/\t/g, "  ").length;
function renderList(lines, i) {
  const base = indentOf(lines[i]), tag = /^\s*\d+\./.test(lines[i]) ? "ol" : "ul", items = [];
  let tasks = false;
  while (i < lines.length && LIST.test(lines[i]) && indentOf(lines[i]) >= base) {
    if (indentOf(lines[i]) > base && items.length) { const sub = renderList(lines, i); items[items.length - 1] += sub.html; i = sub.i; continue; }
    let t = lines[i].replace(LIST, ""), box = "";
    const c = t.match(/^\[( |x|X)\]\s+/);
    if (c) { tasks = true; t = t.slice(c[0].length); box = `<input type="checkbox" disabled${c[1] === " " ? "" : " checked"} aria-label="${c[1] === " " ? "À faire" : "Fait"}"> `; }
    items.push(`<li${c ? ' class="task"' : ""}>${box}${inline(t)}`);
    i++;
  }
  return { html: `<${tag}${tasks ? ' class="tasks"' : ""}>${items.map((x) => x + "</li>").join("")}</${tag}>`, i };
}

// Notes de bas de page : « texte[^1] » + « [^1]: explication » ; traitées une seule fois, sur le document entier
function footnotes(src) {
  const defs = new Map();
  const body = src.replace(/^\[\^([\w-]+)\]:[ \t]+(.+)$/gm, (_, k, t) => { defs.set(k, t); return ""; });
  return { body, defs };
}
function applyFootnotes(html, defs) {
  const order = [], seen = new Set();
  const out = html.split(/(<pre[\s\S]*?<\/pre>|<code>[\s\S]*?<\/code>)/).map((part, n) => n % 2 ? part : part.replace(/\[\^([\w-]+)\]/g, (all, k) => {
    if (!defs.has(k)) return all;
    if (!order.includes(k)) order.push(k);
    const num = order.indexOf(k) + 1, first = !seen.has(k); seen.add(k);
    return `<sup class="fnref"><a href="#fn-${k}" ${first ? `id="fnref-${k}" ` : ""}aria-label="Note ${num}">${num}</a></sup>`;
  })).join("");
  if (!order.length) return out;
  return out + `\n<section class="footnotes" aria-label="Notes"><ol>${order.map((k) => `<li id="fn-${k}">${inline(defs.get(k))} <a href="#fnref-${k}" aria-label="Retour au texte">↩</a></li>`).join("")}</ol></section>`;
}

// Profondeur d'imbrication (citations, encarts) plafonnée : sans cela, 5 000 « > » à la suite épuisaient la pile d'appels et faisaient échouer toute la génération.
const MAX_DEPTH = 24; let depth = 0;
export function markdown(src, nested = false) {
  if (depth >= MAX_DEPTH) return `<p>${esc(src)}</p>`;
  depth++;
  try { return render(src, nested); } finally { depth--; }
}
function render(src, nested) {
  if (!nested && src.includes("[^")) { const f = footnotes(src); if (f.defs.size) return applyFootnotes(markdown(f.body, true), f.defs); }
  const lines =src.replace(/\r\n/g, "\n").split("\n");
  const out = [], ids = new Map();
  let i = 0;
  while (i < lines.length) {
    const line = lines[i];
    let m;
    if (!line.trim() || line.trim() === MORE_MARKER) { i++; continue; }
    if ((m = line.match(/^```([\w+#.-]*)[ \t]*(lines)?/))) {
      const buf = [];
      for (i++; i < lines.length && !lines[i].startsWith("```"); i++) buf.push(lines[i]);
      i++;
      const svg = m[1].toLowerCase() === "mermaid" ? renderMermaid(buf.join("\n")) : null;
      if (svg) {
        out.push(`<figure class="diagram">${svg}<details class="dg-src"><summary>Code source du diagramme</summary><pre tabindex="0"><code>${esc(buf.join("\n"))}</code></pre></details></figure>`);
        continue;
      }
      const h = highlight(buf.join("\n"), m[1]);
      out.push(`<div class="code${m[2] ? " ln" : ""}" data-lang="${esc(h.lang)}"><div class="codehead"><span class="lang">${esc(h.label)}</span></div><pre tabindex="0">${m[2] ? `<span class="gutter" aria-hidden="true">${buf.map((_, k) => k + 1).join("\n")}</span>` : ""}<code class="language-${esc(h.lang)}">${h.html}</code></pre></div>`);
    } else if ((m = line.match(/^:::(note|info|tip|success|warning|danger)\b[ \t]*(.*)$/))) {
      const type = m[1], title = m[2].trim().slice(0, 100), buf = [];
      for (i++; i < lines.length && lines[i].trim() !== ":::"; i++) buf.push(lines[i]);
      i++;
      out.push(`<aside class="callout ${type}"><p class="callout-title"><span aria-hidden="true">${CALLOUT_ICON[type]}</span> ${title ? inline(title) : CALLOUT_NAME[type]}</p>${markdown(buf.join("\n"))}</aside>`);
    } else if (line.trim() === ":::gallery") {
      const imgs = [];
      for (i++; i < lines.length && lines[i].trim() !== ":::"; i++) {
        const g = lines[i].match(/^\s*!\[([^\]]*)\]\(([^)\s]+)\)\s*$/);
        if (g) imgs.push([g[1], g[2]]);
      }
      i++;
      out.push(`<div class="gallery">${imgs.map(([a, u]) => `<figure><a class="gal" href="${safeUrl(u)}"><img src="${safeUrl(u)}" alt="${esc(a)}" loading="lazy"></a>${a ? `<figcaption>${esc(a)}</figcaption>` : ""}</figure>`).join("")}</div>`);
    } else if ((m = line.match(/^(#{1,6})\s+(.*)/))) {
      const base = slugify(m[2]) || "section", n = ids.get(base) || 0;
      ids.set(base, n + 1); // ancres uniques pour le sommaire
      out.push(`<h${m[1].length} id="${n ? `${base}-${n}` : base}">${inline(m[2])}</h${m[1].length}>`);
      i++;
    } else if (/^(-{3,}|\*{3,})\s*$/.test(line)) {
      out.push("<hr>");
      i++;
    } else if (line.startsWith(">")) {
      const buf = [];
      for (; i < lines.length && lines[i].startsWith(">"); i++) buf.push(lines[i].replace(/^>\s?/, ""));
      out.push(`<blockquote>${markdown(buf.join("\n"), true)}</blockquote>`);
    } else if (line.includes("|") && i + 1 < lines.length && TABLE_SEP.test(lines[i + 1])) {
      const head = cells(line), rows = [];
      for (i += 2; i < lines.length && lines[i].trim() && lines[i].includes("|"); i++) rows.push(cells(lines[i]));
      out.push(`<div class="table-wrap" tabindex="0" role="region" aria-label="Tableau"><table><thead><tr>${head.map((c) => `<th>${inline(c)}</th>`).join("")}</tr></thead><tbody>${rows.map((r) => `<tr>${r.map((c) => `<td>${inline(c)}</td>`).join("")}</tr>`).join("")}</tbody></table></div>`);
    } else if (LIST.test(line)) {
      const l = renderList(lines, i);
      out.push(l.html); i = l.i;
    } else {
      const buf = [];
      for (; i < lines.length && lines[i].trim() && lines[i].trim() !== MORE_MARKER && !/^(```|#{1,6}\s|>|:::)/.test(lines[i]) && !LIST.test(lines[i]); i++) buf.push(lines[i]);
      const one = buf.join(" ").trim();
      // Une adresse d'image seule sur sa ligne s'affiche comme une image
      if (/^https?:\/\/\S+\.(?:png|jpe?g|webp|gif)(?:\?\S*)?$/i.test(one)) out.push(`<p><img src="${safeUrl(esc(one))}" alt="" loading="lazy"></p>`);
      else out.push(`<p>${inline(buf.join(" "))}</p>`);
    }
  }
  return out.join("\n");
}
