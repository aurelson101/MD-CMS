// Aperçu d'un commentaire avant envoi (même rendu que le site : `code`, liens http(s), retours à la ligne). Construit par DOM.
(() => {
  for (const form of document.querySelectorAll("form.cform")) {
    const ta = form.querySelector("textarea[name=body]"), btn = form.querySelector("button[type=submit]");
    if (!ta || !btn) continue;
    const box = document.createElement("div"); box.className = "cpreview"; box.hidden = true; box.setAttribute("aria-live", "polite");
    const tgl = document.createElement("button"); tgl.type = "button"; tgl.className = "ghost"; tgl.textContent = "Aperçu";
    const draw = () => {
      box.replaceChildren();
      const parts = ta.value.split(/(`[^`\n]{1,200}`|https?:\/\/[^\s<]+[^\s<.,;:!?)\]'"])/g);
      for (const part of parts) {
        if (/^`[^`\n]+`$/.test(part)) { const c = document.createElement("code"); c.textContent = part.slice(1, -1); box.append(c); }
        else if (/^https?:\/\//.test(part)) { const a = document.createElement("a"); a.href = part; a.rel = "nofollow ugc noopener"; a.textContent = part.length > 60 ? part.slice(0, 57) + "…" : part; box.append(a); }
        else part.split("\n").forEach((l, i) => { if (i) box.append(document.createElement("br")); box.append(l); });
      }
      if (!ta.value.trim()) box.textContent = "Rien à prévisualiser.";
    };
    tgl.addEventListener("click", () => { box.hidden = !box.hidden; tgl.setAttribute("aria-pressed", String(!box.hidden)); if (!box.hidden) draw(); });
    ta.addEventListener("input", () => { if (!box.hidden) draw(); });
    btn.before(tgl); form.insertBefore(box, btn);
  }
})();
