// Rendu des diagrammes Mermaid en SVG au moment du build (aucun script côté visiteur, compatible CSP stricte).
// Pris en charge : flowchart / graph (LR, RL, TD, BT) et sequenceDiagram. Autres types : null (affichés comme du code).
const esc = (s) => String(s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
const CH = 7.4; // largeur moyenne d'un caractère (police 13 px à chasse fixe)
let counter = 0;

const cleanLabel = (t) => String(t || "").replace(/^["'`]|["'`]$/g, "").replace(/<br\s*\/?>|\\n/gi, "\n").replace(/<[^>]+>/g, "").replace(/&quot;/g, '"').trim();
const linesOf = (t) => t.split("\n");
const textW = (t) => Math.max(...linesOf(t).map((l) => [...l].length)) * CH;

// ---------- flowchart ----------
const OPEN = [["((", "))", "circle"], ["([", "])", "stadium"], ["[(", ")]", "cyl"], ["{{", "}}", "rect"], ["[[", "]]", "rect"], ["(", ")", "round"], ["[", "]", "rect"], ["{", "}", "diamond"], [">", "]", "rect"]];

function readNode(str, i) {
  while (str[i] === " ") i++;
  const m = str.slice(i).match(/^[\wÀ-ɏ.-]+/);
  if (!m) return null;
  let id = m[0], j = i + id.length, label = null, shape = "rect";
  // le « - » final appartient peut-être à une flèche (A-->B) : on le rend
  while (id.length > 1 && /[-.]$/.test(id)) { id = id.slice(0, -1); j--; }
  for (const [o, c, sh] of OPEN) {
    if (str.startsWith(o, j)) {
      let k = j + o.length, raw;
      if (str[k] === '"') { const q = str.indexOf('"', k + 1); const e = q < 0 ? -1 : str.indexOf(c, q); if (e < 0) return null; raw = str.slice(k, e); k = e + c.length; }
      else { const e = str.indexOf(c, k); if (e < 0) return null; raw = str.slice(k, e); k = e + c.length; }
      label = cleanLabel(raw); shape = sh; j = k; break;
    }
  }
  return { id, label, shape, end: j };
}

const ARROW_TEXT = /^(<)?(--|==)\s+(.+?)\s+(-{2,}>?|={2,}>?)/;
const ARROW = /^(<)?(?:(-{2,}|={2,})([>ox])?|(-\.+-)(>)?|(~{3,}))/;
function readArrow(str, i) {
  const r = str.slice(i), lead = r.length - r.trimStart().length, t = r.trimStart();
  let m = t.match(ARROW_TEXT), label = "", style = "solid", from = false, to = false, len;
  if (m) { from = Boolean(m[1]); label = cleanLabel(m[3]); to = m[4].endsWith(">"); style = m[2] === "==" ? "thick" : "solid"; len = m[0].length; }
  else if ((m = t.match(ARROW))) {
    from = Boolean(m[1]); len = m[0].length;
    if (m[6]) style = "none";
    else if (m[4]) { style = "dotted"; to = Boolean(m[5]); }
    else { style = m[2].startsWith("=") ? "thick" : "solid"; to = Boolean(m[3]); }
  } else return null;
  let end = i + lead + len;
  const lab = str.slice(end).match(/^\s*\|([^|]*)\|/);
  if (lab) { label = cleanLabel(lab[1]); end += lab[0].length; }
  return { label, style, from, to, end };
}

function parseFlow(lines) {
  const head = lines[0].match(/^(?:flowchart|graph)(?:-elk)?\s*(TB|TD|BT|LR|RL)?/i);
  let dir = (head?.[1] || "TD").toUpperCase(); if (dir === "TB") dir = "TD";
  const nodes = new Map(), edges = [];
  const touch = (n) => {
    const cur = nodes.get(n.id);
    if (!cur) nodes.set(n.id, { id: n.id, label: n.label ?? n.id, shape: n.shape });
    else if (n.label !== null) { cur.label = n.label; cur.shape = n.shape; }
    return n.id;
  };
  for (const raw of lines.slice(1)) {
    const line = raw.replace(/%%.*$/, "").trim();
    if (!line || /^(subgraph|end$|classDef|class\s|style\s|linkStyle|click\s|direction|accTitle|accDescr)/i.test(line)) continue;
    for (const stmt of line.split(";")) {
      let i = 0, prev = null;
      for (let guard = 0; guard < 50; guard++) {
        const group = [];
        for (let g = 0; g < 20; g++) {
          const n = readNode(stmt, i); if (!n) break;
          group.push(touch(n)); i = n.end;
          const amp = stmt.slice(i).match(/^\s*&\s*/); if (amp) i += amp[0].length; else break;
        }
        if (!group.length) break;
        if (prev) for (const a of prev.ids) for (const b of group) edges.push({ from: a, to: b, ...prev.arrow });
        const arrow = readArrow(stmt, i);
        if (!arrow) break;
        prev = { ids: group, arrow: { label: arrow.label, style: arrow.style, startArrow: arrow.from, endArrow: arrow.to } }; i = arrow.end;
      }
    }
  }
  return nodes.size ? { dir, nodes, edges } : null;
}

function layoutFlow({ dir, nodes, edges }) {
  const ids = [...nodes.keys()], LR = dir === "LR" || dir === "RL";
  for (const n of nodes.values()) {
    const ls = linesOf(n.label), tw = textW(n.label);
    n.w = Math.max(64, tw + 30); n.h = 40 + (ls.length - 1) * 16;
    if (n.shape === "diamond") { n.w = n.w * 1.35; n.h = n.h * 1.45; }
    if (n.shape === "circle") { n.w = n.h = Math.max(n.w, n.h) + 6; }
  }
  const adj = new Map(ids.map((i) => [i, []]));
  for (const e of edges) if (e.from !== e.to) adj.get(e.from).push(e.to);
  const state = new Map(), back = new Set();
  const dfs = (u) => { state.set(u, 1); for (const v of adj.get(u)) { if (state.get(v) === 1) back.add(u + ">" + v); else if (!state.get(v)) dfs(v); } state.set(u, 2); };
  ids.forEach((i) => { if (!state.get(i)) dfs(i); });
  const fwd = edges.filter((e) => e.from !== e.to && !back.has(e.from + ">" + e.to));
  const rank = new Map(ids.map((i) => [i, 0]));
  for (let it = 0; it < ids.length + 1; it++) {
    let ch = false;
    for (const e of fwd) if (rank.get(e.to) < rank.get(e.from) + 1) { rank.set(e.to, rank.get(e.from) + 1); ch = true; }
    if (!ch) break;
  }
  const R = Math.max(...rank.values()), cols = Array.from({ length: R + 1 }, () => []);
  ids.forEach((i) => cols[rank.get(i)].push(i));
  const pos = new Map();
  const reindex = () => cols.forEach((c) => c.forEach((id, k) => pos.set(id, k)));
  reindex();
  const bary = (id, nb) => { const p = nb.filter((x) => rank.get(x) !== rank.get(id)).map((x) => pos.get(x)); return p.length ? p.reduce((a, b) => a + b, 0) / p.length : pos.get(id); };
  const preds = new Map(ids.map((i) => [i, []])); fwd.forEach((e) => preds.get(e.to).push(e.from));
  for (let it = 0; it < 4; it++) {
    for (let r = 1; r <= R; r++) { cols[r].sort((a, b) => bary(a, preds.get(a)) - bary(b, preds.get(b))); reindex(); }
    for (let r = R - 1; r >= 0; r--) { cols[r].sort((a, b) => bary(a, adj.get(a)) - bary(b, adj.get(b))); reindex(); }
  }
  const main = (n) => (LR ? n.w : n.h), cross = (n) => (LR ? n.h : n.w);
  const maxLab = (r) => Math.max(0, ...edges.filter((e) => e.label && rank.get(e.from) === r).map((e) => textW(e.label)));
  let mainPos = 0; const mp = [];
  cols.forEach((c, r) => { mp[r] = mainPos; const size = Math.max(...c.map((id) => main(nodes.get(id)))); mainPos += size + (LR ? Math.max(84, maxLab(r) + 44) : Math.max(64, 40)); });
  const gapC = LR ? 26 : 40;
  const colCross = cols.map((c) => c.reduce((s, id) => s + cross(nodes.get(id)), 0) + gapC * (c.length - 1));
  const maxCross = Math.max(...colCross);
  cols.forEach((c, r) => {
    let cp = (maxCross - colCross[r]) / 2; const size = Math.max(...c.map((id) => main(nodes.get(id))));
    for (const id of c) {
      const n = nodes.get(id), m = mp[r] + (size - main(n)) / 2;
      if (LR) { n.x = m; n.y = cp; } else { n.x = cp; n.y = m; }
      cp += cross(n) + gapC;
    }
  });
  for (const id of ids) nodes.get(id).rank = rank.get(id);
  const W = (LR ? mainPos - 84 : maxCross), H = (LR ? maxCross : mainPos - 64);
  if (dir === "RL") for (const n of nodes.values()) n.x = W - n.x - n.w;
  if (dir === "BT") for (const n of nodes.values()) n.y = H - n.y - n.h;
  return { W, H, LR, dir };
}

function drawNode(n) {
  const cx = n.x + n.w / 2, cy = n.y + n.h / 2, ls = linesOf(n.label);
  let shape;
  if (n.shape === "diamond") shape = `<polygon class="dg-node" points="${cx},${n.y} ${n.x + n.w},${cy} ${cx},${n.y + n.h} ${n.x},${cy}"/>`;
  else if (n.shape === "circle") shape = `<ellipse class="dg-node" cx="${cx}" cy="${cy}" rx="${n.w / 2}" ry="${n.h / 2}"/>`;
  else { const rx = n.shape === "stadium" ? n.h / 2 : n.shape === "round" ? 14 : n.shape === "cyl" ? 10 : 4; shape = `<rect class="dg-node" x="${n.x}" y="${n.y}" width="${n.w}" height="${n.h}" rx="${rx}"/>`; }
  const t = ls.map((l, k) => `<text class="dg-t" x="${cx}" y="${cy + (k - (ls.length - 1) / 2) * 16}" text-anchor="middle" dominant-baseline="central">${esc(l)}</text>`).join("");
  return shape + t;
}

function drawEdge(e, nodes, lay, mid) {
  if (e.style === "none") return "";
  const a = nodes.get(e.from), b = nodes.get(e.to), LR = lay.LR;
  const acx = a.x + a.w / 2, acy = a.y + a.h / 2, bcx = b.x + b.w / 2, bcy = b.y + b.h / 2;
  let d, lx, ly;
  const fwdLR = LR && (lay.dir === "LR" ? b.x > a.x + a.w - 1 : b.x + b.w < a.x + 1), fwdTD = !LR && (lay.dir === "TD" ? b.y > a.y + a.h - 1 : b.y + b.h < a.y + 1);
  if (e.from === e.to) {
    d = `M ${a.x + a.w - 14},${a.y} C ${a.x + a.w - 14},${a.y - 34} ${a.x + 14},${a.y - 34} ${a.x + 14},${a.y}`; lx = acx; ly = a.y - 30;
  } else if ((fwdLR || fwdTD) && Math.abs(b.rank - a.rank) > 1) {
    // lien long : contourne les nœuds intermédiaires par le haut (LR) ou la gauche (TD)
    const lo = Math.min(a.rank, b.rank), hi = Math.max(a.rank, b.rank), between = [...nodes.values()].filter((n) => n.rank > lo && n.rank < hi);
    if (LR) {
      const top = Math.min(a.y, b.y, ...between.map((n) => n.y)) - 34, s = lay.dir === "LR" ? a.x + a.w : a.x, t = lay.dir === "LR" ? b.x : b.x + b.w, dx = lay.dir === "LR" ? 50 : -50;
      d = `M ${s},${acy} C ${s + dx},${top} ${t - dx},${top} ${t},${bcy}`; lx = (s + t) / 2; ly = (acy + bcy) / 8 + 0.75 * top;
    } else {
      const left = Math.min(a.x, b.x, ...between.map((n) => n.x)) - 40, s = lay.dir === "TD" ? a.y + a.h : a.y, t = lay.dir === "TD" ? b.y : b.y + b.h, dy = lay.dir === "TD" ? 50 : -50;
      d = `M ${acx},${s} C ${left},${s + dy} ${left},${t - dy} ${bcx},${t}`; lx = (acx + bcx) / 8 + 0.75 * left; ly = (s + t) / 2;
    }
  } else if (fwdLR) {
    const s = lay.dir === "LR" ? a.x + a.w : a.x, t = lay.dir === "LR" ? b.x : b.x + b.w, m = (s + t) / 2;
    d = `M ${s},${acy} C ${m},${acy} ${m},${bcy} ${t},${bcy}`; lx = m; ly = (acy + bcy) / 2;
  } else if (fwdTD) {
    const s = lay.dir === "TD" ? a.y + a.h : a.y, t = lay.dir === "TD" ? b.y : b.y + b.h, m = (s + t) / 2;
    d = `M ${acx},${s} C ${acx},${m} ${bcx},${m} ${bcx},${t}`; lx = (acx + bcx) / 2; ly = m;
  } else if (LR) { // retour ou même colonne : contournement par le bas
    const y = Math.max(a.y + a.h, b.y + b.h) + 36; d = `M ${acx},${a.y + a.h} C ${acx},${y} ${bcx},${y} ${bcx},${b.y + b.h}`; lx = (acx + bcx) / 2; ly = y - 8;
  } else {
    const x = Math.max(a.x + a.w, b.x + b.w) + 46; d = `M ${a.x + a.w},${acy} C ${x},${acy} ${x},${bcy} ${b.x + b.w},${bcy}`; lx = x - 10; ly = (acy + bcy) / 2;
  }
  const cls = `dg-edge${e.style === "dotted" ? " dotted" : e.style === "thick" ? " thick" : ""}`;
  let out = `<path class="${cls}" d="${d}"${e.startArrow ? ` marker-start="url(#${mid})"` : ""}${e.endArrow ? ` marker-end="url(#${mid})"` : ""}/>`;
  if (e.label) { const w = textW(e.label) + 14; out += `<rect class="dg-lbg" x="${lx - w / 2}" y="${ly - 10}" width="${w}" height="20" rx="3"/><text class="dg-l" x="${lx}" y="${ly}" text-anchor="middle" dominant-baseline="central">${esc(e.label)}</text>`; }
  return out;
}

const MARKER = (id) => `<defs><marker id="${id}" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="8" markerHeight="8" orient="auto-start-reverse"><path class="dg-arrow" d="M0,0 L10,5 L0,10 z"/></marker></defs>`;
const wrapSvg = (W, H, inner, mid, label) => `<svg class="dg" xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${Math.ceil(W + 24)} ${Math.ceil(H + 24)}" width="${Math.ceil(W + 24)}" role="img" aria-label="${esc(label)}">${MARKER(mid)}<g transform="translate(12,12)">${inner}</g></svg>`;

function renderFlow(lines) {
  const g = parseFlow(lines);
  if (!g || g.nodes.size > 60) return null;
  const lay = layoutFlow(g), mid = `dg${++counter}`;
  const long = g.edges.some((e) => Math.abs(g.nodes.get(e.to).rank - g.nodes.get(e.from).rank) > 1);
  const pad = long ? 48 : 0;
  const inner = g.edges.map((e) => drawEdge(e, g.nodes, lay, mid)).join("") + [...g.nodes.values()].map(drawNode).join("");
  const label = "Diagramme : " + [...g.nodes.values()].slice(0, 12).map((n) => n.label.replace(/\n/g, " ")).join(", ");
  const shifted = pad ? `<g transform="translate(${lay.LR ? 0 : pad},${lay.LR ? pad : 0})">${inner}</g>` : inner;
  return wrapSvg(lay.W + 20 + (lay.LR ? 0 : pad), lay.H + 22 + (lay.LR ? pad : 0), shifted, mid, label);
}

// ---------- sequenceDiagram ----------
function renderSequence(lines) {
  const parts = new Map(), msgs = [];
  const part = (id, label) => { if (!parts.has(id)) parts.set(id, { id, label: label || id }); else if (label) parts.get(id).label = label; };
  for (const raw of lines.slice(1)) {
    const line = raw.replace(/%%.*$/, "").trim();
    let m;
    if (!line) continue;
    if ((m = line.match(/^(?:participant|actor)\s+(\S+)(?:\s+as\s+(.+))?$/i))) { part(m[1], cleanLabel(m[2] || m[1])); continue; }
    if ((m = line.match(/^(\S+?)\s*(-->>|->>|-->|->|--x|-x|--\)|-\))\s*([+-]?)(\S+?)\s*:\s*(.*)$/))) {
      part(m[1]); part(m[4]); msgs.push({ from: m[1], to: m[4], dashed: m[2].startsWith("--"), open: m[2].endsWith(">") && !m[2].endsWith(">>") || m[2].endsWith(")"), text: cleanLabel(m[5]) });
    }
  }
  if (parts.size < 1 || !msgs.length || parts.size > 12 || msgs.length > 80) return null;
  const list = [...parts.values()], gap = Math.max(150, ...msgs.map((m) => textW(m.text) + 40));
  const bw = (p) => Math.max(90, textW(p.label) + 26);
  list.forEach((p, i) => { p.x = i * gap + bw(list[0]) / 2; p.w = bw(p); });
  const top = 40, step = 44, H = top + 30 + msgs.length * step, W = list[list.length - 1].x + list[list.length - 1].w / 2 + Math.max(0, ...msgs.filter((m) => m.from === m.to).map((m) => textW(m.text) + 60));
  const mid = `dg${++counter}`;
  let out = list.map((p) => `<line class="dg-life" x1="${p.x}" y1="${top}" x2="${p.x}" y2="${H}"/><rect class="dg-node" x="${p.x - p.w / 2}" y="0" width="${p.w}" height="${top - 4}" rx="4"/><text class="dg-t" x="${p.x}" y="${(top - 4) / 2}" text-anchor="middle" dominant-baseline="central">${esc(p.label)}</text>`).join("");
  msgs.forEach((m, i) => {
    const y = top + 30 + i * step, a = parts.get(m.from), b = parts.get(m.to), cls = `dg-edge${m.dashed ? " dotted" : ""}`;
    if (a === b) {
      out += `<path class="${cls}" d="M ${a.x},${y - 10} h 34 v 20 h -34" marker-end="url(#${mid})"/><text class="dg-l" x="${a.x + 42}" y="${y}" dominant-baseline="central">${esc(m.text)}</text>`;
    } else {
      out += `<path class="${cls}" d="M ${a.x},${y} L ${b.x},${y}" marker-end="url(#${mid})"/><text class="dg-l" x="${(a.x + b.x) / 2}" y="${y - 12}" text-anchor="middle" dominant-baseline="central">${esc(m.text)}</text>`;
    }
  });
  return wrapSvg(W, H, out, mid, "Diagramme de séquence : " + list.map((p) => p.label).join(", "));
}

// Renvoie le SVG, ou null si le type de diagramme n'est pas géré ou si la syntaxe est invalide
export function renderMermaid(src) {
  try {
    if (String(src).length > 20_000) return null; // borne le coût du rendu
    const lines = String(src).replace(/\r\n/g, "\n").split("\n").filter((l) => l.trim() && !/^\s*%%/.test(l) && !/^\s*---\s*$/.test(l));
    if (!lines.length) return null;
    const first = lines[0].trim();
    if (/^(flowchart|graph)\b/i.test(first)) return renderFlow(lines.map((l) => l.trim()));
    if (/^sequenceDiagram\b/i.test(first)) return renderSequence(lines);
    return null;
  } catch { return null; }
}
