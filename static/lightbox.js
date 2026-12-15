// Visionneuse d'images (galeries et albums) : clavier ← → Échap, clic à l'extérieur pour fermer.
(() => {
  const links = [...document.querySelectorAll("a.gal")];
  if (!links.length || typeof HTMLDialogElement === "undefined") return;
  const dlg = document.createElement("dialog");
  dlg.className = "lb";
  dlg.setAttribute("aria-label", "Visionneuse d'images");
  const img = new Image(), cap = document.createElement("p");
  const btn = (cls, label, txt) => { const b = document.createElement("button"); b.type = "button"; b.className = cls; b.setAttribute("aria-label", label); b.textContent = txt; return b; };
  const prev = btn("lb-prev", "Image précédente", "‹"), next = btn("lb-next", "Image suivante", "›"), close = btn("lb-close", "Fermer", "✕");
  dlg.append(close, prev, img, next, cap);
  document.body.append(dlg);

  let idx = 0, group = [];
  const show = (i) => {
    idx = (i + group.length) % group.length;
    const a = group[idx];
    img.src = a.href;
    img.alt = a.querySelector("img")?.alt || "";
    cap.textContent = img.alt;
  };
  for (const a of links) a.addEventListener("click", (e) => {
    if (e.metaKey || e.ctrlKey || e.shiftKey) return;
    e.preventDefault();
    group = [...a.closest(".gallery").querySelectorAll("a.gal")];
    show(group.indexOf(a));
    dlg.showModal();
  });
  prev.addEventListener("click", () => show(idx - 1));
  next.addEventListener("click", () => show(idx + 1));
  close.addEventListener("click", () => dlg.close());
  dlg.addEventListener("click", (e) => { if (e.target === dlg) dlg.close(); });
  dlg.addEventListener("keydown", (e) => { if (e.key === "ArrowLeft") show(idx - 1); else if (e.key === "ArrowRight") show(idx + 1); });
})();
