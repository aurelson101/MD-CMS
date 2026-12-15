// Recherche locale : filtre /search.json (aucune donnée envoyée à un tiers).
// Insensible aux accents et à la casse, tolère une faute de frappe, surligne les mots trouvés, propose les tags correspondants.
(() => {
  const q = document.getElementById("q"), out = document.getElementById("results"), status = document.getElementById("status");
  if (!q || !out) return;
  const norm = (s) => s.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase();
  let index = [], tagBox = null;

  // Distance d'édition bornée à 1 (insertion, suppression, substitution, ou deux lettres échangées)
  const near = (a, b) => {
    if (a === b) return true;
    if (Math.abs(a.length - b.length) > 1) return false;
    let i = 0; while (i < a.length && a[i] === b[i]) i++;
    const x = a.slice(i + 1), y = b.slice(i + 1);
    return x === y || a.slice(i) === b.slice(i + 1) || a.slice(i + 1) === b.slice(i) || (a[i] === b[i + 1] && a[i + 1] === b[i] && a.slice(i + 2) === b.slice(i + 2));
  };
  const fuzzy = (w, hay) => w.length >= 5 && hay.split(/[^a-z0-9]+/).some((t) => t.length >= 4 && near(w, t));

  // Texte avec les mots recherchés entourés de <mark>, construit par DOM (jamais par innerHTML)
  const mark = (el, txt, words) => {
    const n = norm(txt), spans = [];
    for (const w of words) for (let i = n.indexOf(w); i !== -1; i = n.indexOf(w, i + w.length)) spans.push([i, i + w.length]);
    spans.sort((a, b) => a[0] - b[0]);
    let pos = 0;
    for (const [s, e] of spans) {
      if (s < pos) continue;
      if (s > pos) el.append(txt.slice(pos, s));
      const m = document.createElement("mark"); m.textContent = txt.slice(s, e); el.append(m); pos = e;
    }
    if (pos < txt.length) el.append(txt.slice(pos));
    return el;
  };
  const snippet = (e, words) => {
    if (e.d) return e.d;
    const n = norm(e.x), i = words.map((w) => n.indexOf(w)).filter((k) => k >= 0).sort((a, b) => a - b)[0];
    if (i === undefined) return e.x.slice(0, 160);
    const s = Math.max(0, i - 60);
    return (s ? "… " : "") + e.x.slice(s, s + 180) + " …";
  };

  const missSent = new Set(); let missTimer = 0;
  function render(term) {
    out.replaceChildren();
    if (tagBox) { tagBox.remove(); tagBox = null; }
    const words = norm(term).split(/\s+/).filter(Boolean);
    if (!words.length) { status.textContent = ""; return; }
    let approx = false;
    const hits = index.map((e) => {
      const title = norm(e.t), tg = norm(e.g.join(" ")), body = norm(`${e.d} ${e.x}`);
      let score = 0;
      for (const w of words) {
        if (title.includes(w)) score += 6; else if (tg.includes(w)) score += 3; else if (body.includes(w)) score += 1;
        else if (fuzzy(w, `${title} ${tg}`)) { score += 1; approx = true; } else return null;
      }
      return { e, score };
    }).filter(Boolean).sort((a, b) => b.score - a.score);
    clearTimeout(missTimer);
    if (!hits.length && norm(term).length >= 3 && !missSent.has(norm(term))) missTimer = setTimeout(() => { missSent.add(norm(term)); try { fetch("/api/q", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ q: term.slice(0, 60) }), keepalive: true }).catch(() => {}); } catch { /* ignoré */ } }, 2000);
    status.textContent = hits.length ? `${hits.length} résultat${hits.length > 1 ? "s" : ""}${approx ? " (orthographe approchante incluse)" : ""}` : "Aucun résultat. Essayez un seul mot ou consultez les archives.";
    const tg = new Map();
    for (const e of index) (e.g || []).forEach((t, k) => { const nt = norm(t); if (e.s?.[k] && words.some((w) => nt.includes(w))) tg.set(e.s[k], t); });
    if (tg.size) {
      tagBox = document.createElement("p"); tagBox.className = "tags"; tagBox.append("Tags : ");
      for (const [slug, name] of [...tg].slice(0, 8)) { const a = document.createElement("a"); a.className = "tag"; a.href = `/tags/${slug}/`; a.textContent = name; tagBox.append(a); }
      out.before(tagBox);
    }
    for (const { e } of hits) {
      const li = document.createElement("li"), a = document.createElement("a"), p = document.createElement("p");
      a.href = e.u; mark(a, e.t, words); mark(p, snippet(e, words), words);
      li.append(a, p); out.append(li);
    }
  }

  fetch("/search.json").then((r) => r.json()).then((j) => {
    index = j;
    q.value = new URLSearchParams(location.search).get("q") || "";
    render(q.value);
    q.addEventListener("input", () => render(q.value));
  }).catch(() => { status.textContent = "Recherche indisponible."; });
})();
