// Confort de lecture des articles : progression, sommaire flottant, partage et réactions (aucun traceur, aucun cookie).
(() => {
  const post = document.querySelector("article.post");
  if (!post) return;
  // Initialisation après le chargement, quand le navigateur est au repos : aucun impact sur le premier affichage
  const start = () => (window.requestIdleCallback ? requestIdleCallback(init, { timeout: 3000 }) : setTimeout(init, 500));
  if (document.readyState === "complete") start(); else addEventListener("load", start, { once: true });
  function init() {
  const $ = (s, r = document) => r.querySelector(s);
  const el = (tag, props = {}, ...kids) => { const n = Object.assign(document.createElement(tag), props); n.append(...kids); return n; };
  const words = (post.textContent.match(/\S+/g) || []).length;

  // Barre de progression + temps restant
  const bar = el("div", { className: "rprog", role: "progressbar", ariaLabel: "Progression de la lecture", ariaValueMin: "0", ariaValueMax: "100", ariaValueNow: "0" });
  const left = el("div", { className: "rleft", hidden: true });
  document.body.append(bar, left);
  const toc = $(".toc"), inlineLinks = toc ? [...toc.querySelectorAll("a")] : [];
  const heads = inlineLinks.map((a) => document.getElementById(decodeURIComponent(a.hash.slice(1)))).filter(Boolean);
  let fab = null, panel = null, panelLinks = [];
  if (toc && heads.length) {
    fab = el("button", { type: "button", className: "tocfab", hidden: true, ariaExpanded: "false", textContent: "☰ Sommaire" });
    panel = el("nav", { className: "tocpanel", hidden: true, ariaLabel: "Sommaire de l'article" });
    panelLinks = inlineLinks.map((a) => { const c = a.cloneNode(true); c.className = a.parentElement.className; return c; });
    panel.append(...panelLinks);
    document.body.append(fab, panel);
    fab.addEventListener("click", () => { panel.hidden = !panel.hidden; fab.ariaExpanded = String(!panel.hidden); });
    panel.addEventListener("click", () => { panel.hidden = true; fab.ariaExpanded = "false"; });
    document.addEventListener("keydown", (e) => { if (e.key === "Escape" && !panel.hidden) { panel.hidden = true; fab.ariaExpanded = "false"; fab.focus(); } });
  }
  let ticking = false;
  const update = () => {
    ticking = false;
    const r = post.getBoundingClientRect(), total = r.height - innerHeight, done = total > 0 ? Math.min(1, Math.max(0, -r.top / total)) : 1;
    bar.style.transform = "scaleX(" + done.toFixed(3) + ")"; bar.ariaValueNow = String(Math.round(done * 100));
    const rest = Math.ceil((words * (1 - done)) / 200);
    left.hidden = !(done > 0.05 && done < 0.97 && rest >= 1); if (!left.hidden) left.textContent = "≈ " + rest + " min restante" + (rest > 1 ? "s" : "");
    if (fab) {
      const tr = toc.getBoundingClientRect(), outOfView = tr.bottom < 0 || r.bottom < innerHeight * 0.3;
      fab.hidden = tr.bottom > 0 || r.bottom < innerHeight * 0.3; if (fab.hidden && !panel.hidden) panel.hidden = true; void outOfView;
      let cur = 0; heads.forEach((h, i) => { if (h.getBoundingClientRect().top < innerHeight * 0.3) cur = i; });
      [inlineLinks, panelLinks].forEach((ls) => ls.forEach((a, i) => { if (i === cur && done > 0) a.setAttribute("aria-current", "location"); else a.removeAttribute("aria-current"); }));
    }
  };
  const onScroll = () => { if (!ticking) { ticking = true; requestAnimationFrame(update); } };
  addEventListener("scroll", onScroll, { passive: true }); addEventListener("resize", onScroll, { passive: true }); update();

  // Partage : copie du lien, partage natif quand le navigateur le propose
  const share = $(".share");
  if (share) {
    const copy = $("[data-copy-link]", share), nat = $("[data-native-share]", share);
    copy?.addEventListener("click", async () => {
      const old = copy.textContent;
      try { await navigator.clipboard.writeText(copy.dataset.copyLink); copy.textContent = "Lien copié ✓"; } catch { copy.textContent = "Copie impossible"; }
      setTimeout(() => { copy.textContent = old; }, 1800);
    });
    if (nat && navigator.share) { nat.hidden = false; nat.addEventListener("click", () => { navigator.share({ title: document.title, url: nat.dataset.nativeShare }).catch(() => {}); }); }
  }

  // Ancres de titres : un clic copie l'adresse de la section
  post.querySelectorAll("a.hanchor").forEach((a) => a.addEventListener("click", () => {
    const url = location.origin + location.pathname + a.getAttribute("href");
    navigator.clipboard?.writeText(url).then(() => { a.textContent = "✓"; a.setAttribute("aria-label", "Lien copié"); setTimeout(() => { a.textContent = "#"; a.setAttribute("aria-label", "Lien vers cette section"); }, 1600); }).catch(() => {});
  }));

  // Lecture comptée une fois par jour et par visiteur (sans cookie ; ignorée si « Ne pas suivre » est activé)
  const vs = document.querySelector(".reactions")?.dataset.slug;
  if (vs && navigator.doNotTrack !== "1") fetch("/api/v", { method: "POST", headers: { "content-type": "application/json" }, credentials: "omit", keepalive: true, body: JSON.stringify({ s: vs }) }).catch(() => {});

  // Réactions : compteurs agrégés, un vote par visiteur et par emoji (second clic = retrait)
  const box = $(".reactions");
  if (box) {
    const slug = box.dataset.slug, btns = [...box.querySelectorAll("button[data-e]")];
    const paint = (j) => btns.forEach((b) => { const n = j.counts?.[b.dataset.e] || 0; b.querySelector(".n").textContent = n ? String(n) : ""; const on = (j.mine || []).includes(b.dataset.e); b.setAttribute("aria-pressed", String(on)); });
    fetch("/api/react?s=" + encodeURIComponent(slug), { credentials: "omit" }).then((r) => (r.ok ? r.json() : null)).then((j) => { if (j) paint(j); }).catch(() => {});
    btns.forEach((b) => b.addEventListener("click", async () => {
      b.disabled = true;
      try {
        const r = await fetch("/api/react", { method: "POST", headers: { "content-type": "application/json" }, credentials: "omit", body: JSON.stringify({ s: slug, e: b.dataset.e }) });
        const j = await r.json();
        if (r.ok) paint(j); else box.querySelector(".rmsg").textContent = j.error || "Réaction impossible.";
      } catch { box.querySelector(".rmsg").textContent = "Réaction impossible pour le moment."; }
      b.disabled = false;
    }));
  }
  }
})();
