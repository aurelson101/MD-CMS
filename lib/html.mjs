// Analyse HTML tolérante, sans dépendance ni exécution : arbre d'éléments { n, a, c } et de textes { x }.
// Partagée par la conversion WordPress (lib/wordpress.mjs) et la validation des gabarits de thèmes (lib/theme.mjs).
export const MAX_HTML = 2_000_000;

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


export const VOID = new Set(["br", "hr", "img", "input", "meta", "link", "source", "track", "wbr", "area", "base", "col", "embed", "param"]);
export const RAW = new Set(["script", "style", "noscript", "template", "textarea", "svg", "canvas", "select", "button", "form", "head", "object"]);
export const BLOCK = new Set(["address", "article", "aside", "blockquote", "dd", "details", "div", "dl", "dt", "fieldset", "figure", "footer", "h1", "h2", "h3", "h4", "h5", "h6", "header", "hr", "main",
  "nav", "ol", "p", "pre", "section", "table", "ul", "center", "figcaption", "summary", "li", "tr", "td", "th", "thead", "tbody", "tfoot", "iframe", "video", "audio", "embed"]);
const attrRe = /([a-zA-Z_:][-\w:.]*)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'>]+)))?/g;

// raw : éléments dont le contenu est ignoré (scripts, styles, formulaires…) ; la validation des thèmes passe un ensemble vide pour ne rien perdre en silence.
export function parseHtml(src, { raw = RAW } = {}) {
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
    if (raw.has(name)) { const e = s.toLowerCase().indexOf(`</${name}`, i); i = e < 0 ? s.length : (s.indexOf(">", e) + 1 || s.length); continue; }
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

