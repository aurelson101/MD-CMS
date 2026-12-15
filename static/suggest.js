// Suggestions dans la barre de recherche du bandeau : filtre /search.json localement (aucune donnée envoyée).
(() => {
  const form = document.querySelector("form.search"), input = form && form.querySelector("input[name=q]");
  if (!input) return;
  const norm = (s) => s.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase();
  let index = null, loading = false, active = -1, items = [];
  const box = document.createElement("ul");
  box.className = "suggest"; box.id = "suggest-list"; box.setAttribute("role", "listbox"); box.hidden = true;
  form.append(box);
  input.setAttribute("role", "combobox"); input.setAttribute("aria-expanded", "false"); input.setAttribute("aria-controls", box.id); input.setAttribute("aria-autocomplete", "list"); input.autocomplete = "off";
  const close = () => { box.hidden = true; input.setAttribute("aria-expanded", "false"); active = -1; };
  const mark = () => items.forEach((li, i) => li.setAttribute("aria-selected", String(i === active)));
  const render = () => {
    const words = norm(input.value).split(/\s+/).filter(Boolean);
    if (!index || !words.length) return close();
    const hits = index.map((e) => {
      const t = norm(e.t), g = norm((e.g || []).join(" "));
      let score = 0;
      for (const w of words) { if (t.startsWith(w)) score += 8; else if (t.includes(w)) score += 5; else if (g.includes(w)) score += 2; else return null; }
      return { e, score };
    }).filter(Boolean).sort((a, b) => b.score - a.score).slice(0, 5);
    box.replaceChildren(); items = [];
    for (const { e } of hits) {
      const li = document.createElement("li"), a = document.createElement("a");
      li.setAttribute("role", "option"); a.href = e.u; a.textContent = e.t; li.append(a); box.append(li); items.push(li);
    }
    if (!hits.length) return close();
    box.hidden = false; input.setAttribute("aria-expanded", "true"); active = -1;
  };
  const load = () => {
    if (index || loading) return;
    loading = true;
    fetch("/search.json").then((r) => r.json()).then((j) => { index = j; render(); }).catch(() => { loading = false; });
  };
  input.addEventListener("focus", load);
  input.addEventListener("input", () => { load(); render(); });
  input.addEventListener("keydown", (e) => {
    if (e.key === "Escape") return close();
    if (box.hidden || !items.length) return;
    if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      e.preventDefault();
      active = (active + (e.key === "ArrowDown" ? 1 : -1) + items.length) % items.length; mark();
    } else if (e.key === "Enter" && active >= 0) { e.preventDefault(); location.href = items[active].querySelector("a").href; }
  });
  document.addEventListener("click", (e) => { if (!form.contains(e.target)) close(); });
})();
