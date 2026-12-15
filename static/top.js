// Bouton « retour en haut » : apparaît après un défilement, sans dépendance
(() => {
  const b = document.createElement("button");
  b.type = "button"; b.className = "totop"; b.hidden = true; b.setAttribute("aria-label", "Retour en haut de la page"); b.textContent = "↑";
  b.addEventListener("click", () => window.scrollTo({ top: 0, behavior: matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth" }));
  document.body.append(b);
  let t = 0;
  addEventListener("scroll", () => { if (t) return; t = setTimeout(() => { t = 0; b.hidden = scrollY < 900; }, 120); }, { passive: true });
})();

// Confort de lecture : barre de progression, liens d'ancre sur les titres, raccourci « / » pour chercher
(() => {
  const art = document.querySelector("article.post, .post");
  if (art && art.querySelector("h2, h3, p")) {
    const bar = document.createElement("div"); bar.className = "rbar"; bar.setAttribute("aria-hidden", "true"); document.body.prepend(bar);
    let raf = 0;
    const upd = () => { raf = 0; const r = art.getBoundingClientRect(), total = r.height - innerHeight; bar.style.transform = `scaleX(${total > 0 ? Math.min(1, Math.max(0, -r.top / total)) : 0})`; };
    addEventListener("scroll", () => { if (!raf) raf = requestAnimationFrame(upd); }, { passive: true }); upd();
    for (const h of art.querySelectorAll("h2[id], h3[id], h4[id]")) {
      const a = document.createElement("a"); a.className = "hanchor"; a.href = "#" + h.id; a.textContent = "#"; a.setAttribute("aria-label", "Lien vers cette section");
      a.addEventListener("click", () => { try { navigator.clipboard.writeText(location.origin + location.pathname + "#" + h.id); } catch { /* copie facultative */ } });
      h.append(a);
    }
  }
  addEventListener("keydown", (e) => {
    if (e.key !== "/" || e.ctrlKey || e.metaKey || e.altKey || /^(INPUT|TEXTAREA|SELECT)$/.test(document.activeElement?.tagName) || document.activeElement?.isContentEditable) return;
    const s = document.querySelector('.search input, .searchpage input'); if (s) { e.preventDefault(); s.focus(); s.select(); }
  });
})();

// Mode hors ligne (service worker) : uniquement sur le site public, en HTTPS
(() => { if ("serviceWorker" in navigator && location.protocol === "https:" && !location.pathname.startsWith("/admin")) navigator.serviceWorker.register("/sw.js", { scope: "/" }).catch(() => { /* facultatif */ }); })();
