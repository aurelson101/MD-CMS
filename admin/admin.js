// Scripts de l'admin (servi en 'self', aucun script inline).
const csrf = document.body.dataset.csrf || "";
const $ = (sel, root = document) => root.querySelector(sel);
const $$ = (sel, root = document) => [...root.querySelectorAll(sel)];
const el = (tag, props = {}, ...kids) => { const n = Object.assign(document.createElement(tag), props); n.append(...kids); return n; };

// Confirmation avant action destructrice
document.addEventListener("submit", (e) => {
  const msg = e.target.dataset?.confirm;
  if (msg && !window.confirm(msg)) e.preventDefault();
});

// Boutons « Copier »
document.addEventListener("click", async (e) => {
  const b = e.target.closest("[data-copy]");
  if (!b) return;
  try { await navigator.clipboard.writeText(b.dataset.copy); const old = b.textContent; b.textContent = "Copié ✓"; setTimeout(() => { b.textContent = old; }, 1500); }
  catch { window.prompt("Copiez ce code :", b.dataset.copy); }
});

// ---------- Envoi d'image (éditeur, médiathèque) ----------
async function uploadImage(file, statusEl) {
  if (!/^image\/(png|jpeg|webp|gif)$/.test(file.type)) throw new Error("Format non supporté (PNG, JPEG, WebP, GIF).");
  if (file.size > 12 * 1024 * 1024) throw new Error("Image trop lourde (12 Mo max).");
  if (statusEl) statusEl.textContent = `Envoi de ${file.name}…`;
  const r = await fetch("/admin/media/upload", { method: "POST", headers: { "x-csrf": csrf, "content-type": file.type, "x-filename": encodeURIComponent(file.name) }, body: file });
  if (!r.ok) throw new Error((await r.text()) || "Échec de l'envoi.");
  if (statusEl) statusEl.textContent = "";
  return r.json();
}

// ---------- Éditeur Markdown ----------
const body = $("#body"), preview = $("#preview");
if (body && preview) {
  const form = $("#ed"), title = $("#title"), upstatus = $("#upstatus");
  let dirty = false, timer;

  // Aperçu (rendu côté serveur, HTML déjà échappé)
  // Trusted Types : l'aperçu est du HTML déjà échappé par le serveur ; seule cette politique peut l'injecter.
  const tt = window.trustedTypes?.createPolicy ? window.trustedTypes.createPolicy("blog-preview", { createHTML: (s) => s }) : null;
  const render = async () => {
    try {
      const r = await fetch("/admin/preview", { method: "POST", headers: { "x-csrf": csrf, "content-type": "text/plain" }, body: body.value });
      if (r.ok) { const html = (await r.json()).html; preview.innerHTML = tt ? tt.createHTML(html) : html; }
    } catch { /* hors ligne */ }
  };
  const words = () => { const n = (body.value.match(/\S+/g) || []).length; $("#wc").textContent = `${n} mot${n > 1 ? "s" : ""} · ${Math.max(1, Math.round(n / 200))} min`;
    const ext = (body.value.match(/!\[[^\]]*\]\(https?:\/\/[^)\s]+\)|^[ \t]*https?:\/\/\S+\.(?:png|jpe?g|webp|gif)(?:\?\S*)?[ \t]*$/gim) || []).length;
    $("#upstatus").textContent = ext ? `⚠ ${ext} image(s) externe(s) non affichée(s) : cliquez sur « Importer les images externes ».` : "";
  };
  const changed = () => { dirty = true; clearTimeout(timer); timer = setTimeout(() => { render(); words(); saveLocal(); autoImport(); }, 800); };
  form.addEventListener("submit", async (e) => {
    // Publication : on rappelle les points d'attention (non bloquant)
    if (e.submitter?.id === "btn-publish" && !form.dataset.qok) {
      const w = qualityIssues().filter((i) => i.level === "warn");
      if (w.length && !window.confirm(w.length + " point(s) d'attention :\n\n- " + w.map((i) => i.text).join("\n- ") + "\n\nPublier quand même ?")) { e.preventDefault(); return; }
      form.dataset.qok = "1";
    }
    if (form.dataset.imported || !EXT.test(body.value)) return;
    e.preventDefault();
    const sub = e.submitter;
    upstatus.textContent = "Import des images externes avant l'enregistrement…";
    try { await localizeAll(); } catch { /* on enregistre quand même */ }
    form.dataset.imported = "1";
    form.requestSubmit(sub);
  });
  body.addEventListener("input", changed);
  render(); words();
  // Images externes (https://…) : copiées dans la médiathèque pour s'afficher (la CSP n'autorise que les images du blog)
  const EXT = /!\[[^\]]*\]\(https:\/\/[^)\s]+\)|^[ \t]*https:\/\/\S+\.(?:png|jpe?g|webp|gif)(?:\?\S*)?[ \t]*$/im;
  let importing = null;
  const localizeAll = () => (importing ||= (async () => {
    const r = await fetch("/admin/media/localize", { method: "POST", headers: { "x-csrf": csrf, "content-type": "text/plain" }, body: body.value });
    if (!r.ok) throw new Error((await r.text()) || "Échec de l'import.");
    const j = await r.json();
    if (j.ok) { body.value = j.body; changed(); }
    return j;
  })().finally(() => { importing = null; }));
  // ---------- Contrôle qualité en direct (titre, résumé, images, titres, liens…) ----------
  const field = (n) => form.elements[n]?.value || "";
  const qualityIssues = () => {
    const out = [], text = body.value, words = (text.match(/\S+/g) || []).length, isPost = Boolean(form.elements.date);
    const add = (level, t) => out.push({ level, text: t });
    const tl = title.value.trim().length;
    if (tl < 15) add("warn", "Titre trop court (15 caractères minimum conseillés).");
    else if (tl > 70) add("warn", "Titre long (" + tl + " car.) : coupé dans Google au-delà de ~60.");
    const dl = field("description").trim().length;
    if (!dl) add("info", "Pas de résumé : un extrait automatique sera utilisé.");
    else if (dl > 160) add("warn", "Résumé de " + dl + " caractères : Google coupe vers 160.");
    else if (dl < 50) add("info", "Résumé court (" + dl + " car.) : 50 à 160 conseillés.");
    if (isPost && !field("tags").trim()) add("warn", "Aucun tag : l'article n'apparaîtra dans aucune rubrique.");
    if (isPost && !field("image")) add("info", "Pas d'image à la une (aperçus de partage plus pauvres).");
    if (words < 300 && isPost) add("warn", "Article court (" + words + " mots) : 300 minimum conseillés pour le référencement.");
    const noAlt = (text.match(/!\[\s*\]\(/g) || []).length;
    if (noAlt) add("warn", noAlt + " image(s) sans description (accessibilité, SEO).");
    const ext = (text.match(new RegExp(EXT.source, "gim")) || []).length;
    if (ext) add("warn", ext + " image(s) externe(s) non importée(s).");
    const prose = text.replace(/^ {0,3}(`{3,}|~{3,})[\s\S]*?^ {0,3}\1[^\n]*$/gm, ""); // le code (ex. « # commentaire » shell) n'est pas du texte d'article
    if (/^# /m.test(prose)) add("warn", "Titre de niveau 1 (#) dans le texte : le titre de l'article est déjà le H1.");
    let prev = 1, skipped = false;
    for (const m of prose.matchAll(/^(#{2,6}) /gm)) { if (m[1].length > prev + 1) skipped = true; prev = m[1].length; }
    if (skipped) add("warn", "Hiérarchie des titres : un niveau est sauté (ex. ## puis ####).");
    if (/\]\(http:\/\//.test(text)) add("warn", "Lien(s) en http:// non sécurisé(s).");
    if (/\[\s*\]\([^)]+\)/.test(text)) add("warn", "Lien(s) sans texte.");
    if ((text.match(/^```\s*$/gm) || []).length >= 2) add("info", "Bloc(s) de code sans langage : détection automatique utilisée.");
    return out;
  };
  const renderQuality = () => {
    const list = $("#q-list"), badge = $("#q-badge");
    if (!list) return;
    const issues = qualityIssues(), warns = issues.filter((i) => i.level === "warn").length;
    list.replaceChildren(...(issues.length ? issues.map((i) => el("li", { className: i.level, textContent: (i.level === "warn" ? "⚠ " : "ℹ ") + i.text })) : [el("li", { className: "ok", textContent: "✓ Rien à signaler." })]));
    badge.textContent = warns ? warns + " alerte" + (warns > 1 ? "s" : "") : "OK"; badge.className = "pill " + (warns ? "warn" : "ok");
  };
  form.addEventListener("input", () => { clearTimeout(renderQuality.t); renderQuality.t = setTimeout(renderQuality, 400); });
  renderQuality();
  // SEO & GEO (plugin) : aperçu Google immédiat, analyse complète demandée au serveur (un seul moteur, jamais de innerHTML)
  const seoBox = $("#seo-box");
  if (seoBox) {
    const f = form.elements, kwF = $("#seo-kw"), stF = $("#seo-title"), sdF = $("#seo-desc"), list = $("#seo-list"), badge = $("#seo-badge"), d = seoBox.dataset;
    const fill = (t) => t.replace(/%title%/g, title.value.trim() || "Titre").replace(/%site%/g, d.site).replace(/%sep%/g, d.sep).replace(/\s{2,}/g, " ").trim();
    const auto = () => body.value.replace(/[#>*_`\[\]()!|-]/g, " ").replace(/\s+/g, " ").trim();
    const cut = (t, n) => (t.length > n ? t.slice(0, n - 1).replace(/\s+\S*$/, "") + "…" : t);
    const serp = () => {
      const t = fill(stF.value.trim() || d.tpl), desc = sdF.value.trim() || (f.description ? f.description.value.trim() : "") || auto();
      $("#serp-t").textContent = cut(t, 60);
      $("#serp-u").textContent = d.url.replace(/^https?:\/\//, "") + " › " + (f.slug ? f.slug.value : "");
      $("#serp-d").textContent = cut(desc, 160);
      const tn = $("#seo-title-n"), dn = $("#seo-desc-n"); if (tn) tn.textContent = "(" + t.length + " / 60)"; if (dn) dn.textContent = "(" + desc.length + " / 160)";
    };
    const MARK = { good: "✓ ", ok: "◐ ", bad: "✕ ", info: "ℹ " }, CLS = { good: "ok", ok: "warn", bad: "bad", info: "info" }, GROUP = { seo: "Référencement", read: "Lisibilité", geo: "Moteurs IA" };
    let seq = 0;
    const analyse = async () => {
      const me = ++seq;
      try {
        const r = await fetch("/admin/seo/analyse", { method: "POST", headers: { "x-csrf": csrf, "content-type": "application/json" }, body: JSON.stringify({
          slug: f.slug ? f.slug.value : "", kind: seoBox.dataset.kind, title: title.value, body: body.value, description: f.description ? f.description.value : "", date: f.date ? f.date.value : "", checked: f.checked ? f.checked.value : "", image: f.image ? f.image.value : "",
          seo: { keyword: kwF.value, title: stF.value, description: sdF.value, canonical: f.seo_canonical ? f.seo_canonical.value : "", noindex: f.seo_noindex ? f.seo_noindex.checked : false, nofollow: f.seo_nofollow ? f.seo_nofollow.checked : false, image: f.seo_image ? f.seo_image.value : "", type: f.seo_type ? f.seo_type.value : "", keywords: f.seo_keywords ? f.seo_keywords.value : "", ogTitle: f.seo_og_title ? f.seo_og_title.value : "", ogDescription: f.seo_og_description ? f.seo_og_description.value : "" } }) });
        if (me !== seq || !r.ok) return;
        const j = await r.json(); if (me !== seq) return;
        badge.replaceChildren(...["seo", "read", "geo"].map((g) => el("span", { className: "pill " + CLS[j.level[g]], title: GROUP[g], textContent: { seo: "SEO", read: "Lis.", geo: "IA" }[g] + " " + j.score[g] })));
        const items = [];
        for (const g of ["seo", "read", "geo"]) {
          items.push(el("li", { className: "grp", textContent: GROUP[g] + " — " + j.score[g] + "/100" }));
          for (const c of j.checks.filter((x) => x.group === g)) items.push(el("li", { className: CLS[c.level], textContent: MARK[c.level] + c.text }));
        }
        if (j.suggestions && j.suggestions.length) {
          items.push(el("li", { className: "grp", textContent: "Liens internes suggérés" }));
          for (const x of j.suggestions) items.push(el("li", { className: "info", textContent: "ℹ « " + x.title + " » : [texte](/" + x.slug + "/)" }));
        }
        list.replaceChildren(...items);
      } catch { /* hors ligne : l'aperçu reste affiché */ }
    };
    serp(); analyse();
    let t1; form.addEventListener("input", () => { serp(); clearTimeout(t1); t1 = setTimeout(analyse, 900); });
    form.addEventListener("change", () => { clearTimeout(t1); t1 = setTimeout(analyse, 200); });
  }
  let lastTried = "";
  const autoImport = async () => {
    const found = body.value.match(new RegExp(EXT.source, "gim")) || [];
    if (!found.length || found.join("|") === lastTried) return; // même liste déjà tentée : pas de boucle
    lastTried = found.join("|");
    upstatus.textContent = "Import des images externes…";
    try {
      const j = await localizeAll();
      upstatus.textContent = j.failed.length ? "⚠ Images non importées : " + j.failed.join(" ; ") : "";
    } catch (err) { upstatus.textContent = "⚠ " + err.message; }
  };
  autoImport();

  // Défilement synchronisé (écran large, deux colonnes) : l'aperçu suit la position dans le texte
  let syncing = false;
  body.addEventListener("scroll", () => {
    if (syncing || getComputedStyle(preview).display === "none") return;
    const max = body.scrollHeight - body.clientHeight, pmax = preview.scrollHeight - preview.clientHeight;
    if (max > 0 && pmax > 0 && preview.scrollHeight > preview.clientHeight) { syncing = true; preview.scrollTop = (body.scrollTop / max) * pmax; requestAnimationFrame(() => { syncing = false; }); }
  }, { passive: true });

  // Onglets Écrire / Aperçu (petits écrans)
  $$("[data-tab]").forEach((b) => b.addEventListener("click", () => {
    $(".panes").dataset.show = b.dataset.tab;
    $$("[data-tab]").forEach((x) => { x.classList.toggle("on", x === b); x.setAttribute("aria-pressed", String(x === b)); });
    if (b.dataset.tab === "preview") render();
  }));

  // Adresse générée depuis le titre (nouveau contenu uniquement)
  const slug = $("#slug");
  let slugTouched = false;
  if (slug && form.dataset.new === "1") {
    slug.addEventListener("input", () => { slugTouched = true; });
    title.addEventListener("input", () => {
      if (!slugTouched) slug.value = title.value.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 80);
    });
  }

  // Tags : pastilles cliquables
  const tagsInput = $("#tags");
  $$(".chip").forEach((c) => c.addEventListener("click", () => {
    const list = tagsInput.value.split(",").map((t) => t.trim()).filter(Boolean), t = c.dataset.tag;
    tagsInput.value = (list.includes(t) ? list.filter((x) => x !== t) : [...list, t]).join(", ");
    changed();
  }));

  // Mise en forme
  const sel = () => ({ s: body.selectionStart, e: body.selectionEnd, v: body.value });
  const insert = (text, s, e, selectStart, selectEnd) => {
    // execCommand conserve l'historique d'annulation (Ctrl+Z) ; setRangeText en secours
    body.focus(); body.setSelectionRange(s, e);
    let done = false;
    const before = body.value;
    try { done = text ? document.execCommand("insertText", false, text) : document.execCommand("delete"); } catch { /* repli ci-dessous */ }
    if (!done) { body.value = before; body.setRangeText(text, s, e, "end"); }
    if (selectStart !== undefined) body.setSelectionRange(selectStart, selectEnd);
    body.focus(); changed();
  };
  const wrap = (before, after = before, placeholder = "texte") => {
    const { s, e, v } = sel(), chosen = v.slice(s, e) || placeholder;
    insert(before + chosen + after, s, e, s + before.length, s + before.length + chosen.length);
  };
  const lines = (fn) => {
    const { s, e, v } = sel(), a = v.lastIndexOf("\n", s - 1) + 1, nl = v.indexOf("\n", e), b = nl < 0 ? v.length : nl;
    const out = v.slice(a, b).split("\n").map(fn).join("\n");
    insert(out, a, b, a, a + out.length);
  };
  const block = (text) => {
    const { s, e, v } = sel(), pre = s > 0 && !v.slice(0, s).endsWith("\n\n") ? (v.slice(0, s).endsWith("\n") ? "\n" : "\n\n") : "";
    insert(`${pre}${text}\n\n`, s, e);
  };
  const actions = {
    h2: () => lines((l) => `## ${l.replace(/^#+\s*/, "")}`),
    h3: () => lines((l) => `### ${l.replace(/^#+\s*/, "")}`),
    bold: () => wrap("**"), italic: () => wrap("*"), strike: () => wrap("~~"),
    ul: () => lines((l) => `- ${l.replace(/^\s*([-*]|\d+\.)\s+/, "")}`),
    ol: () => { let n = 0; lines((l) => `${++n}. ${l.replace(/^\s*([-*]|\d+\.)\s+/, "")}`); },
    quote: () => lines((l) => `> ${l.replace(/^>\s?/, "")}`),
    code: () => { const { s, e, v } = sel(); v.slice(s, e).includes("\n") ? wrap("```\n", "\n```", "code") : wrap("`", "`", "code"); },
    link: (b) => linkForm(b || $('[data-md="link"]')),
    table: () => block("| Colonne 1 | Colonne 2 |\n|---|---|\n| Valeur | Valeur |"),
    hr: () => block("---"),
    more: () => block("<!--more-->"),
    codeblock: (b) => openPop(b, LANGS.map(([v, l]) => item(l, () => fence(v)))),
    callout: (b) => openPop(b, CALLOUTS.map(([v, l, i]) => item(i + " " + l, () => callout(v)))),
    color: (b) => openPop(b, COLORS.map((c) => item(c, () => { wrap("{" + c + ":", "}"); closePop(); }, "sw-" + c))),
    mark: () => wrap("==", "=="),
    localize: async (b) => {
      const old = b.textContent; b.disabled = true; b.textContent = "Import en cours…";
      try {
        const j = await localizeAll();
        window.alert(j.total ? j.ok + " image(s) importée(s) sur " + j.total + "." + (j.failed.length ? "\n\nÉchecs :\n" + j.failed.join("\n") : "") : "Aucune image externe (https://…) dans le texte.");
      } catch (err) { window.alert(err.message); }
      b.disabled = false; b.textContent = old;
    },
    emoji: (b) => openPop(b, EMOJIS.map((ch) => item(ch, () => { const { s, e } = sel(); insert(ch, s, e); closePop(); }, "emo")), "emojis"),
    image: (b) => imageForm(b),
    gallery: () => pickMany.click(),
  };
  // Menus déroulants de la barre d'outils (langage du code, encadrés, couleurs, emojis)
  const LANGS = [["", "Détection automatique"], ["bash", "Bash / Shell"], ["python", "Python"], ["powershell", "PowerShell"], ["js", "JavaScript"], ["json", "JSON"], ["yaml", "YAML"], ["sql", "SQL"], ["nginx", "Nginx"], ["dockerfile", "Dockerfile"], ["html", "HTML / XML"], ["ini", "Config (ini, conf)"], ["php", "PHP"], ["go", "Go"], ["text", "Texte brut"]];
  const CALLOUTS = [["info", "Information", "ℹ️"], ["tip", "Astuce", "💡"], ["success", "Réussite", "✅"], ["warning", "Attention", "⚠️"], ["danger", "Danger", "🚨"], ["note", "Note", "📝"]];
  const COLORS = ["rouge", "vert", "bleu", "orange", "violet", "cyan", "gris"];
  const EMOJIS = ["✅", "❌", "⚠️", "🚨", "ℹ️", "💡", "📌", "📝", "👉", "➡️", "✔️", "⭐", "🔥", "🚀", "🎯", "🎉", "👍", "👀", "🔒", "🔓", "🔑", "🛡️", "🐛", "🔍", "🧰", "⚙️", "🖥️", "💾", "📦", "🧪", "📊", "🌐", "☁️", "⚡", "💀", "🔐", "🕵️", "📡", "🧱", "🧯"];
  const popEl = el("div", { className: "pop", hidden: true });
  $(".toolbar").append(popEl);
  let popFor = null;
  const item = (label, fn, cls = "") => el("button", { type: "button", className: "popi " + cls, textContent: label, onclick: fn });
  const closePop = () => { popEl.hidden = true; popFor = null; };
  const openPop = (btn, items, cls = "") => {
    if (popFor === btn && !popEl.hidden) return closePop();
    popEl.replaceChildren(...items); popEl.className = "pop " + cls; popEl.hidden = false; popFor = btn;
  };
  document.addEventListener("click", (e) => { if (!popEl.hidden && !e.target.closest(".pop") && !e.target.closest("[data-md]")) closePop(); });
  document.addEventListener("keydown", (e) => { if (e.key === "Escape") closePop(); });
  const input = (ph, val = "") => el("input", { type: "text", className: "popin", placeholder: ph, value: val, autocomplete: "off", spellcheck: false });
  const lbl = (t) => el("span", { className: "poplbl", textContent: t });
  const onEnter = (inp, fn) => inp.addEventListener("keydown", (e) => { if (e.key === "Enter") { e.preventDefault(); fn(); } });
  const linkForm = (btn) => {
    const { s, e, v } = sel(), url = input("https://…", "https://"), txt = input("Texte affiché (facultatif)", v.slice(s, e));
    const go = () => {
      const u = url.value.trim();
      if (!/^(https?:\/\/|mailto:|\/|#)\S+$/i.test(u)) { url.focus(); return; }
      insert("[" + (txt.value.trim() || u) + "](" + u + ")", s, e); closePop();
    };
    onEnter(url, go); onEnter(txt, go);
    openPop(btn, [lbl("Adresse du lien"), url, lbl("Texte"), txt, item("Insérer le lien", go, "primary")], "form");
    url.focus(); url.select();
  };
  const imageForm = (btn) => {
    const url = input("https://exemple.com/image.png"), alt = input("Description (accessibilité)");
    const status = el("span", { className: "muted poplbl" });
    const go = async (okBtn) => {
      const u = url.value.trim();
      if (!/^(https:\/\/|\/media\/)\S+$/i.test(u)) { status.textContent = "Adresse https:// requise."; url.focus(); return; }
      const { s, e } = sel(), a = alt.value.replace(/[\[\]]/g, "").trim();
      if (u.startsWith("/media/")) { insert("![" + a + "](" + u + ")\n", s, e); closePop(); return; }
      okBtn.disabled = true; status.textContent = "Import de l'image…";
      try {
        const r = await fetch("/admin/media/localize", { method: "POST", headers: { "x-csrf": csrf, "content-type": "text/plain" }, body: "![" + a + "](" + u + ")" });
        if (!r.ok) throw new Error((await r.text()) || "Échec de l'import.");
        const j = await r.json();
        if (!j.ok) throw new Error(j.failed[0] || "Image introuvable ou refusée.");
        insert(j.body.trim() + "\n", s, e); closePop();
      } catch (err) { status.textContent = err.message; okBtn.disabled = false; }
    };
    const ok = item("Insérer depuis cette adresse", () => go(ok), "primary");
    onEnter(url, () => go(ok)); onEnter(alt, () => go(ok));
    const up = item("…ou envoyer un fichier", () => { closePop(); pick.click(); });
    openPop(btn, [lbl("Adresse de l'image (copiée dans votre médiathèque)"), url, lbl("Description"), alt, ok, status, up], "form");
    url.focus();
  };
  const fence = (lang) => {
    const { s, e, v } = sel(), chosen = v.slice(s, e) || "commande ou code ici", pre = s > 0 && !v.slice(0, s).endsWith("\n") ? "\n" : "", headTxt = pre + "```" + lang + "\n";
    insert(headTxt + chosen + "\n```\n", s, e, s + headTxt.length, s + headTxt.length + chosen.length); closePop();
  };
  const callout = (type) => {
    const { s, e, v } = sel(), chosen = v.slice(s, e) || "Votre message", pre = s > 0 && !v.slice(0, s).endsWith("\n") ? "\n" : "", headTxt = pre + ":::" + type + "\n";
    insert(headTxt + chosen + "\n:::\n", s, e, s + headTxt.length, s + headTxt.length + chosen.length); closePop();
  };
  $$("[data-md]").forEach((b) => b.addEventListener("click", () => actions[b.dataset.md]?.(b)));
  // Entrée : poursuit une liste ou une citation (ligne vide = fin de liste) ; Tab / Maj+Tab : indente les lignes sélectionnées
  body.addEventListener("keydown", (e) => {
    if (e.ctrlKey || e.metaKey || e.altKey || e.isComposing) return;
    const { s, e: en, v } = sel();
    if (e.key === "Enter" && !e.shiftKey && s === en) {
      const a = v.lastIndexOf("\n", s - 1) + 1, line = v.slice(a, s), m = line.match(/^(\s*)([-*+]|\d+\.|>)\s+(.*)$/);
      const inFence = (v.slice(0, a).match(/^ {0,3}(```|~~~)/gm) || []).length % 2 === 1;
      if (m && !inFence) {
        e.preventDefault();
        if (!m[3].trim()) { insert("", a, s); return; } // item vide : on sort de la liste
        const n = /^\d+\./.test(m[2]) ? parseInt(m[2], 10) + 1 + "." : m[2];
        insert("\n" + m[1] + n + " ", s, en);
      }
    } else if (e.key === "Tab" && !e.ctrlKey) {
      e.preventDefault();
      if (s === en && !e.shiftKey) { insert("  ", s, en); return; }
      const a = v.lastIndexOf("\n", s - 1) + 1, nl = v.indexOf("\n", en), b = nl < 0 ? v.length : nl;
      const out = v.slice(a, b).split("\n").map((l) => (e.shiftKey ? l.replace(/^( {1,2}|\t)/, "") : "  " + l)).join("\n");
      insert(out, a, b, a, a + out.length);
    }
  });
  // Coller une adresse sur du texte sélectionné : crée le lien
  body.addEventListener("paste", (e) => {
    const { s, e: en, v } = sel(), t = (e.clipboardData?.getData("text") || "").trim();
    if (s !== en && /^https?:\/\/\S+$/.test(t) && !v.slice(s, en).includes("\n") && !(e.clipboardData?.files || []).length) {
      e.preventDefault(); insert("[" + v.slice(s, en) + "](" + t + ")", s, en);
    }
  });
  body.addEventListener("keydown", (e) => {
    if (!(e.ctrlKey || e.metaKey)) return;
    const k = e.key.toLowerCase();
    if (k === "b") { e.preventDefault(); actions.bold(); }
    else if (k === "i") { e.preventDefault(); actions.italic(); }
    else if (k === "k") { e.preventDefault(); actions.link(); }
    else if (k === "s") { e.preventDefault(); form.requestSubmit($("#btn-draft")); }
  });

  // Images : bouton, glisser-déposer, copier-coller
  const pick = el("input", { type: "file", accept: "image/png,image/jpeg,image/webp,image/gif", hidden: true });
  document.body.append(pick);
  const addImage = async (file) => {
    try {
      const alt = window.prompt("Description de l'image (accessibilité)", "") ?? "";
      const { url } = await uploadImage(file, upstatus);
      const { s, e } = sel();
      insert(`![${alt}](${url})\n`, s, e);
    } catch (err) { upstatus.textContent = ""; window.alert(err.message); }
  };
  pick.addEventListener("change", () => { if (pick.files[0]) addImage(pick.files[0]); pick.value = ""; });
  // Galerie : plusieurs images envoyées puis insérées dans un bloc :::gallery
  const pickMany = el("input", { type: "file", accept: "image/png,image/jpeg,image/webp,image/gif", multiple: true, hidden: true });
  document.body.append(pickMany);
  pickMany.addEventListener("change", async () => {
    const files = [...pickMany.files]; pickMany.value = "";
    try {
      const lines = [];
      for (const f of files) { const { url } = await uploadImage(f, upstatus); lines.push(`![](${url})`); }
      if (lines.length) block(`:::gallery\n${lines.join("\n")}\n:::`);
    } catch (err) { upstatus.textContent = ""; window.alert(err.message); }
  });
  body.addEventListener("dragover", (e) => { if (e.dataTransfer?.types.includes("Files")) e.preventDefault(); });
  body.addEventListener("drop", (e) => { const f = [...(e.dataTransfer?.files || [])].find((x) => x.type.startsWith("image/")); if (f) { e.preventDefault(); addImage(f); } });
  body.addEventListener("paste", (e) => { const f = [...(e.clipboardData?.files || [])].find((x) => x.type.startsWith("image/")); if (f) { e.preventDefault(); addImage(f); } });

  // Sauvegarde locale automatique (filet de sécurité) et alerte avant de quitter
  const key = `blog-draft:${form.dataset.key}`;
  let remote = 0;
  function saveLocal() {
    clearTimeout(remote);
    remote = setTimeout(() => fetch("/admin/draft", { method: "POST", headers: { "x-csrf": csrf, "content-type": "application/json" }, body: JSON.stringify({ key: form.dataset.key, title: title.value, body: body.value }) }).catch(() => {}), 4000);
    try { localStorage.setItem(key, JSON.stringify({ title: title.value, body: body.value, t: Date.now() })); $("#saved").textContent = `Copie locale ${new Date().toLocaleTimeString("fr-FR")}`; } catch { /* stockage indisponible */ }
  }
  let hadLocal = false;
  try {
    const old = JSON.parse(localStorage.getItem(key) || "null");
    hadLocal = Boolean(old?.body?.trim());
    if (old && old.body !== body.value && old.body?.trim() && window.confirm(`Une copie locale non enregistrée du ${new Date(old.t).toLocaleString("fr-FR")} existe. La restaurer ?`)) {
      body.value = old.body; if (old.title) title.value = old.title; dirty = true; render(); words();
    }
  } catch { /* ignoré */ }
  // Copie côté serveur (autre appareil ou stockage du navigateur vidé) : proposée seulement si elle diffère du texte affiché
  fetch("/admin/draft?key=" + encodeURIComponent(form.dataset.key)).then((r) => (r.ok ? r.json() : {})).then((d) => {
    if (d.body?.trim() && d.body !== body.value && !dirty && !hadLocal && window.confirm(`Une copie du serveur non enregistrée du ${new Date(d.updated).toLocaleString("fr-FR")} existe. La restaurer ?`)) {
      body.value = d.body; if (d.title) title.value = d.title; dirty = true; render(); words();
    }
  }).catch(() => {});
  form.addEventListener("submit", () => { dirty = false; clearTimeout(remote); try { localStorage.removeItem(key); } catch { /* ignoré */ } });
  window.addEventListener("beforeunload", (e) => { if (dirty) { e.preventDefault(); e.returnValue = ""; } });
  form.addEventListener("input", () => { dirty = true; });
}

// ---------- Médiathèque ----------
const mfile = $("#media-file");
if (mfile) {
  mfile.addEventListener("change", async () => {
    const st = $("#upstatus");
    try { for (const f of mfile.files) await uploadImage(f, st); location.reload(); }
    catch (err) { st.textContent = ""; window.alert(err.message); }
  });
}

// ---------- Avatar ----------
const afile = $("#avatar-file");
if (afile) {
  afile.addEventListener("change", async () => {
    const f = afile.files[0];
    if (!f) return;
    if (f.size > 512 * 1024) return window.alert("Image trop lourde (512 Ko max).");
    const r = await fetch("/admin/profile/avatar", { method: "POST", headers: { "x-csrf": csrf, "content-type": f.type }, body: f });
    if (r.ok) location.href = "/admin/profile?m=avatar"; else window.alert((await r.text()) || "Échec de l'envoi.");
  });
}

// ---------- Image à la une / d'en-tête (aperçu, envoi, médiathèque) ----------
for (const box of $$("[data-cover]")) {
  const val = $("[data-cover-value]", box), prev = $("[data-cover-prev]", box), grid = $("[data-cover-grid]", box);
  const show = (name) => {
    val.value = name;
    prev.replaceChildren(name ? el("img", { src: "/admin/media/file/" + name, alt: "Aperçu" }) : el("span", { className: "muted", textContent: "Aucune image" }));
    val.dispatchEvent(new Event("input", { bubbles: true }));
  };
  const file = el("input", { type: "file", accept: "image/png,image/jpeg,image/webp,image/gif", hidden: true });
  box.append(file);
  $("[data-cover-upload]", box).addEventListener("click", () => file.click());
  file.addEventListener("change", async () => {
    if (!file.files[0]) return;
    try { const { url } = await uploadImage(file.files[0], null); show(url.replace(/^\/media\//, "")); } catch (err) { window.alert(err.message); }
    file.value = "";
  });
  $("[data-cover-pick]", box).addEventListener("click", () => { grid.hidden = !grid.hidden; });
  $("[data-cover-clear]", box).addEventListener("click", () => show(""));
  $$("[data-cover-set]", box).forEach((b) => b.addEventListener("click", () => { show(b.dataset.coverSet); grid.hidden = true; }));
}

// ---------- Cadrage de l'image à la une : un clic sur l'aperçu choisit le point à garder visible ----------
{
  const fi = $("#focus"), box = $("[data-cover-prev]");
  if (fi && box) {
    const dot = el("span", { className: "fdot", hidden: true }); box.append(dot);
    const draw = () => { const m = fi.value.match(/^(\d+),(\d+)$/); dot.hidden = !m || !box.querySelector("img"); if (m) { dot.style.left = m[1] + "%"; dot.style.top = m[2] + "%"; } };
    box.addEventListener("click", (e) => {
      const img = box.querySelector("img"); if (!img) return;
      const r = img.getBoundingClientRect();
      if (e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom) return;
      fi.value = Math.round(((e.clientX - r.left) / r.width) * 100) + "," + Math.round(((e.clientY - r.top) / r.height) * 100);
      fi.dispatchEvent(new Event("input", { bubbles: true })); draw();
    });
    new MutationObserver(() => { $("#focus-hint").hidden = !box.querySelector("img"); if (!box.querySelector("img")) fi.value = ""; draw(); }).observe(box, { childList: true });
    draw();
  }
}

// ---------- Kit de partage : textes prêts à copier ----------
{
  const kit = $("#kit"), ta = $("#kit-text");
  if (kit && ta) {
    const make = (kind) => {
      const t = $("#title").value.trim(), d = (form_("description") || "").trim(), url = location.origin + "/" + kit.dataset.slug + "/";
      const tags = (form_("tags") || "").split(",").map((x) => x.trim().toLowerCase().normalize("NFD").replace(/[̀-ͯ]/g, "").replace(/[^a-z0-9]+/g, "")).filter(Boolean).slice(0, 4).map((x) => "#" + x).join(" ");
      if (kind === "link") return url;
      const NL = "\n";
      if (kind === "long") return t + NL + NL + (d ? d + NL + NL : "") + "Lire l'article : " + url + (tags ? NL + NL + tags : "");
      const room = 300 - url.length - (tags ? tags.length + 2 : 0) - 4;
      const body = t + (d ? " — " + d : ""); return (body.length > room ? body.slice(0, room - 1).replace(/\s+\S*$/, "") + "…" : body) + NL + url + (tags ? NL + tags : "");
    };
    function form_(n) { return document.getElementById("ed").elements[n]?.value; }
    $$("[data-kit]", kit).forEach((b) => b.addEventListener("click", () => { ta.value = make(b.dataset.kit); }));
    ta.value = make("short");
    $("#kit-copy").addEventListener("click", async (e) => { try { await navigator.clipboard.writeText(ta.value); e.target.textContent = "Copié ✓"; setTimeout(() => { e.target.textContent = "Copier"; }, 1500); } catch { ta.select(); } });
  }
}

// ---------- Logo du site ----------
const lfile = $("#logo-file");
if (lfile) {
  lfile.addEventListener("change", async () => {
    const f = lfile.files[0];
    if (!f) return;
    if (f.size > 1024 * 1024) return window.alert("Image trop lourde (1 Mo max).");
    const r = await fetch("/admin/settings/logo", { method: "POST", headers: { "x-csrf": csrf, "content-type": f.type }, body: f });
    if (r.ok) location.href = "/admin/settings?m=logo"; else window.alert((await r.text()) || "Échec de l'envoi.");
  });
}

// ---------- Commentaires : sélection groupée ----------
const selAll = $("#sel-all");
if (selAll) selAll.addEventListener("change", () => $$('input[name="ids"]').forEach((c) => { c.checked = selAll.checked; }));

// ---------- Constructeur de menu ----------
const builder = $("#menu-builder");
if (builder) {
  const text = $("#menu-text"), pages = JSON.parse(builder.dataset.pages || "[]");
  text.hidden = true;
  let items = text.value.split("\n").map((l) => l.trim()).filter(Boolean).map((raw) => {
    const child = raw.startsWith("- "), [label, url, auto] = (child ? raw.slice(2) : raw).split("|").map((x) => x.trim());
    return { label: label || "", url: url || "/", auto: auto || "", child };
  });
  const draw = () => {
    builder.replaceChildren();
    items.forEach((it, i) => {
      const label = el("input", { value: it.label, placeholder: "Libellé", maxLength: 60, ariaLabel: "Libellé" });
      const url = el("input", { value: it.url, placeholder: "/adresse/ ou https://…", maxLength: 300, ariaLabel: "Adresse", readOnly: Boolean(it.auto) });
      label.addEventListener("input", () => { it.label = label.value; });
      url.addEventListener("input", () => { it.url = url.value; });
      const btn = (t, title, fn, disabled) => { const b = el("button", { type: "button", className: "btn ghost sm", textContent: t, title, disabled: Boolean(disabled) }); b.addEventListener("click", fn); return b; };
      const move = (d) => { const j = i + d; if (j < 0 || j >= items.length) return; [items[i], items[j]] = [items[j], items[i]]; if (items[0].child) items[0].child = false; draw(); };
      const row = el("div", { className: `mrow${it.child ? " child" : ""}` }, label, url,
        it.auto ? el("span", { className: "pill ok", textContent: `auto : ${it.auto}` }) : el("span"),
        btn("▲", "Monter", () => move(-1), i === 0), btn("▼", "Descendre", () => move(1), i === items.length - 1),
        btn(it.child ? "⇤" : "⇥", it.child ? "Sortir du sous-menu" : "Placer en sous-menu", () => { it.child = !it.child; draw(); }, i === 0 || Boolean(it.auto)),
        btn("✕", "Supprimer", () => { items.splice(i, 1); if (items[0]) items[0].child = false; draw(); }));
      builder.append(row);
    });
  };
  const add = (it) => { items.push({ child: false, auto: "", ...it }); draw(); };
  const bar = $("#menu-add");
  const sel = el("select", { ariaLabel: "Ajouter une page" }, el("option", { value: "", textContent: "+ Ajouter une page…" }), ...pages.map((p, i) => el("option", { value: String(i), textContent: p.label })));
  sel.addEventListener("change", () => { if (sel.value !== "") add(pages[Number(sel.value)]); sel.value = ""; });
  const quick = (t, fn) => { const b = el("button", { type: "button", className: "btn ghost sm", textContent: t }); b.addEventListener("click", fn); return b; };
  bar.append(sel,
    quick("+ Lien libre", () => add({ label: "Nouveau lien", url: "https://" })),
    quick("+ Archives (auto)", () => add({ label: "Archives", url: "/archives/", auto: "archives" })),
    quick("+ Tags (auto)", () => add({ label: "Tags", url: "/tags/", auto: "tags" })),
    quick("+ Albums", () => add({ label: "Albums", url: "/albums/" })),
    quick("+ Accueil", () => add({ label: "Accueil", url: "/" })));
  $("#menu-form").addEventListener("submit", () => {
    text.value = items.filter((it) => it.label.trim()).map((it, i) => `${it.child && i > 0 ? "- " : ""}${it.label.trim().replace(/\|/g, "/")} | ${it.url.trim()}${!it.child && it.auto ? ` | ${it.auto}` : ""}`).join("\n");
  });
  draw();
}

// ---------- Médiathèque : sélection, actions groupées, visionneuse, densité, dépôt de fichiers ----------
const grid = $(".grid-media");
if (grid && $("#selbar")) {
  const figs = () => $$(".grid-media .media");
  const boxes = () => $$("[data-gal]");
  const bar = $("#selbar"), count = $("#selcount"), small = $("#gal-count"), all = $("#sel-all");
  const picked = () => boxes().filter((b) => b.checked);
  const refresh = () => {
    const sel = picked(), n = sel.length;
    bar.hidden = n === 0;
    count.textContent = n ? `${n} sélectionnée${n > 1 ? "s" : ""}` : "";
    small.textContent = "";
    all.checked = n > 0 && n === boxes().length; all.indeterminate = n > 0 && n < boxes().length;
    figs().forEach((f) => f.classList.toggle("picked", f.querySelector("[data-gal]").checked));
  };
  let last = -1;
  grid.addEventListener("click", (e) => {
    const box = e.target.closest("[data-gal]");
    if (!box) return;
    const list = boxes(), i = list.indexOf(box);
    if (e.shiftKey && last >= 0) for (let k = Math.min(i, last); k <= Math.max(i, last); k++) list[k].checked = box.checked;
    last = i; refresh();
  });
  all.addEventListener("change", () => { boxes().forEach((b) => { b.checked = all.checked; }); refresh(); });
  $("#sel-clear").addEventListener("click", () => { boxes().forEach((b) => { b.checked = false; }); refresh(); });
  const flash = (btn, txt) => { const old = btn.textContent; btn.textContent = txt; setTimeout(() => { btn.textContent = old; }, 1500); };
  const copy = async (btn, text) => { try { await navigator.clipboard.writeText(text); flash(btn, "Copié ✓"); } catch { window.prompt("Copiez ce code :", text); } };
  $("#gal-copy").addEventListener("click", (e) => copy(e.currentTarget, `:::gallery\n${picked().map((b) => `![${b.dataset.alt}](/media/${b.dataset.gal})`).join("\n")}\n:::`));
  $("#md-copy").addEventListener("click", (e) => copy(e.currentTarget, picked().map((b) => `![${b.dataset.alt}](/media/${b.dataset.gal})`).join("\n")));
  $("#bulk-del").addEventListener("click", async () => {
    const sel = picked(), used = sel.filter((b) => Number(b.closest(".media").dataset.used) > 0).length;
    if (!sel.length || !window.confirm(`Supprimer ${sel.length} image${sel.length > 1 ? "s" : ""} ?${used ? `\n${used} ${used > 1 ? "sont utilisées" : "est utilisée"} : elle${used > 1 ? "s seront retirées" : " sera retirée"} des contenus (une version précédente de chaque article reste dans l'historique).` : ""}`)) return;
    const r = await fetch("/admin/media/bulk-delete", { method: "POST", headers: { "x-csrf": csrf, "content-type": "application/json" }, body: JSON.stringify({ names: sel.map((b) => b.dataset.gal) }) });
    if (r.ok) location.reload(); else window.alert("Suppression impossible : " + ((await r.json().catch(() => ({}))).error || r.status));
  });

  // Description enregistrée dès la sortie du champ (sans recharger la page)
  grid.addEventListener("submit", (e) => { if (e.target.matches(".alt-form")) e.preventDefault(); }); // Entrée : la description est déjà enregistrée par « change »
  grid.addEventListener("change", async (e) => {
    const inp = e.target.closest("[data-autosave]");
    if (!inp) return;
    const f = inp.form, fig = inp.closest(".media"), box = fig.querySelector("[data-gal]");
    inp.classList.remove("ok", "ko");
    const body = new URLSearchParams(new FormData(f));
    inp.classList.add("saving");
    try {
      const r = await fetch(f.action, { method: "POST", headers: { "content-type": "application/x-www-form-urlencoded" }, body });
      if (!r.ok) throw new Error();
      inp.classList.add("ok"); box.dataset.alt = inp.value;
      const md = fig.querySelector('[data-copy^="!["]'); if (md) md.dataset.copy = `![${inp.value}](/media/${box.dataset.gal})`;
    } catch (err) { inp.classList.add("ko"); inp.title = "Échec : " + (err.message || "réponse refusée"); }
    inp.classList.remove("saving");
  });

  // Densité des vignettes (mémorisée dans ce navigateur)
  const setDens = (d) => { grid.dataset.dens = d; $$("button[data-dens]").forEach((b) => b.setAttribute("aria-pressed", String(b.dataset.dens === d))); try { localStorage.setItem("media-dens", d); } catch { /* ignoré */ } };
  let dens = "m"; try { dens = localStorage.getItem("media-dens") || "m"; } catch { /* ignoré */ }
  setDens(["s", "m", "l"].includes(dens) ? dens : "m");
  $$("[data-dens]").forEach((b) => b.addEventListener("click", () => setDens(b.dataset.dens)));

  // Visionneuse : clic sur une vignette, flèches pour naviguer, Échap pour fermer
  const dlg = document.createElement("dialog"); dlg.className = "mviewer";
  const vimg = document.createElement("img"), vcap = document.createElement("p"), vbar = document.createElement("div");
  vbar.className = "row";
  const vbtn = (t, fn) => { const b = Object.assign(document.createElement("button"), { type: "button", className: "btn ghost sm", textContent: t }); b.addEventListener("click", fn); vbar.append(b); return b; };
  let cur = 0;
  const show = (i) => {
    const l = figs(); cur = (i + l.length) % l.length;
    const f = l[cur], name = f.dataset.name, alt = f.querySelector("[data-gal]").dataset.alt;
    vimg.src = `/admin/media/file/${name}`; vimg.alt = alt;
    vcap.textContent = `${name} · ${f.dataset.dim} · ${f.dataset.size}${alt ? ` · ${alt}` : ""}`;
  };
  vbtn("←", () => show(cur - 1)); vbtn("→", () => show(cur + 1));
  const vmd = vbtn("Copier le Markdown", () => { const f = figs()[cur]; copy(vmd, `![${f.querySelector("[data-gal]").dataset.alt}](/media/${f.dataset.name})`); });
  vbtn("Fermer", () => dlg.close());
  dlg.append(vimg, vcap, vbar); document.body.append(dlg);
  grid.addEventListener("click", (e) => {
    const a = e.target.closest("[data-view]");
    if (!a || e.ctrlKey || e.metaKey || e.shiftKey) return;
    e.preventDefault(); show(figs().indexOf(a.closest(".media"))); dlg.showModal();
  });
  dlg.addEventListener("click", (e) => { if (e.target === dlg) dlg.close(); });
  dlg.addEventListener("keydown", (e) => { if (e.key === "ArrowLeft") show(cur - 1); else if (e.key === "ArrowRight") show(cur + 1); });
  document.addEventListener("keydown", (e) => { if (e.key === "Escape" && !dlg.open && picked().length && !e.target.closest("input, textarea")) { boxes().forEach((b) => { b.checked = false; }); refresh(); } });

  // Dépôt de fichiers n'importe où sur la page
  const zone = $("#dropzone"); let depth = 0;
  const hasFiles = (e) => [...(e.dataTransfer?.types || [])].includes("Files");
  document.addEventListener("dragenter", (e) => { if (hasFiles(e)) { depth++; zone.hidden = false; } });
  document.addEventListener("dragleave", (e) => { if (hasFiles(e) && --depth <= 0) { depth = 0; zone.hidden = true; } });
  document.addEventListener("dragover", (e) => { if (hasFiles(e)) e.preventDefault(); });
  document.addEventListener("drop", async (e) => {
    if (!hasFiles(e)) return;
    e.preventDefault(); depth = 0; zone.hidden = true;
    const files = [...e.dataTransfer.files].filter((f) => f.type.startsWith("image/")), st = $("#upstatus");
    if (!files.length) return;
    try { for (const f of files) await uploadImage(f, st); location.reload(); } catch (err) { st.textContent = ""; window.alert(err.message); }
  });
  refresh();
}

// ---------- Constructeur d'album ----------
const albForm = $("#alb-form");
if (albForm) {
  const lib = JSON.parse(albForm.dataset.lib || "[]"), byName = new Map(lib.map((m) => [m.n, m]));
  let sel = JSON.parse(albForm.dataset.sel || "[]").filter((n) => byName.has(n));
  const caps = (() => { try { const c = JSON.parse(albForm.dataset.caps || "{}"); return c && typeof c === "object" ? c : {}; } catch { return {}; } })(), capsOut = $("#alb-captions");
  const cover = $("#alb-cover"), list = $("#alb-list"), libEl = $("#alb-lib"), out = $("#alb-images"), count = $("#alb-count");
  const thumb = (n) => el("img", { src: `/admin/media/file/${byName.get(n).t}`, alt: byName.get(n).a, loading: "lazy" });
  const draw = () => {
    if (!sel.includes(cover.value)) cover.value = sel[0] || "";
    count.textContent = `(${sel.length})`;
    list.replaceChildren(...sel.map((n, i) => {
      const b = (t, title, fn, dis) => { const x = el("button", { type: "button", className: "btn ghost sm", textContent: t, title, disabled: Boolean(dis) }); x.addEventListener("click", fn); return x; };
      const move = (d) => { const j = i + d; if (j < 0 || j >= sel.length) return; [sel[i], sel[j]] = [sel[j], sel[i]]; draw(); };
      const capIn = el("input", { type: "text", className: "alb-cap", maxLength: 140, placeholder: byName.get(n).a || "Légende (facultative)", value: caps[n] || "", title: "Légende de " + n });
      capIn.addEventListener("input", () => { caps[n] = capIn.value; });
      const item = el("div", { className: "alb-item", draggable: true }, thumb(n), el("div", { className: "alb-meta" }, el("code", { textContent: n }), capIn),
        b(cover.value === n ? "★" : "☆", "Photo de couverture", () => { cover.value = n; draw(); }),
        b("▲", "Monter", () => move(-1), i === 0), b("▼", "Descendre", () => move(1), i === sel.length - 1),
        b("✕", "Retirer de l'album", () => { sel.splice(i, 1); draw(); }));
      item.addEventListener("dragstart", (e) => { e.dataTransfer.effectAllowed = "move"; e.dataTransfer.setData("text/plain", String(i)); item.classList.add("drag"); });
      item.addEventListener("dragend", () => item.classList.remove("drag"));
      item.addEventListener("dragover", (e) => { e.preventDefault(); item.classList.add("over"); });
      item.addEventListener("dragleave", () => item.classList.remove("over"));
      item.addEventListener("drop", (e) => { e.preventDefault(); item.classList.remove("over"); const from = Number(e.dataTransfer.getData("text/plain")); if (Number.isInteger(from) && from !== i && sel[from]) { const [x] = sel.splice(from, 1); sel.splice(i, 0, x); draw(); } });
      return item;
    }));
    libEl.replaceChildren(...lib.filter((m) => !sel.includes(m.n)).map((m) => {
      const x = el("button", { type: "button", title: `Ajouter ${m.n}` }, thumb(m.n));
      x.addEventListener("click", () => { sel.push(m.n); draw(); });
      return x;
    }));
  };
  albForm.addEventListener("submit", () => { out.value = sel.join("\n"); capsOut.value = JSON.stringify(Object.fromEntries(sel.filter((n) => (caps[n] || "").trim()).map((n) => [n, caps[n].trim()]))); });
  $("#alb-all")?.addEventListener("click", () => { for (const m of lib) if (!sel.includes(m.n)) sel.push(m.n); draw(); });
  $("#alb-clear")?.addEventListener("click", () => { if (sel.length && confirm("Retirer toutes les images de l'album ?")) { sel = []; draw(); } });
  // Adresse générée depuis le titre pour un nouvel album
  const t = $("#alb-title"), s = $("#alb-slug");
  if (s && !s.readOnly) { let touched = Boolean(s.value); s.addEventListener("input", () => { touched = true; }); t.addEventListener("input", () => { if (!touched) s.value = t.value.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 80); }); }
  draw();
}

// ---------- Import d'un fichier Markdown ----------
const imp = $("#import-file");
if (imp) {
  imp.addEventListener("change", async () => {
    const f = imp.files[0], st = $("#import-status");
    if (!f) return;
    if (f.size > 400_000) { st.textContent = "Fichier trop volumineux (400 Ko max)."; return; }
    st.textContent = "Import en cours…";
    try {
      const r = await fetch(`/admin/${imp.dataset.kind}s/import`, { method: "POST", headers: { "x-csrf": csrf, "content-type": "text/plain", "x-filename": encodeURIComponent(f.name) }, body: await f.text() });
      const j = await r.json();
      if (!r.ok) throw new Error(j.error || "Échec de l'import.");
      location.href = j.url;
    } catch (err) { st.textContent = err.message; }
  });
}

// ---- Widgets : aperçu des colonnes et flèches de tri ----
{
  const list = document.querySelector(".wlist"), map = document.getElementById("wmap");
  if (list && map) {
    const rows = () => [...list.querySelectorAll(".wrow")], sideOf = (r) => r.querySelector('input[type=radio]:checked')?.value || "off";
    const refresh = () => {
      rows().forEach((r, i) => { r.dataset.side = sideOf(r); r.querySelector(".wpos").value = i + 1; });
      for (const col of map.querySelectorAll("[data-col]")) {
        const ul = col.querySelector("ul"); ul.textContent = "";
        for (const r of rows().filter((x) => sideOf(x) === col.dataset.col)) { const li = document.createElement("li"); li.textContent = r.querySelector('input[name$="_title"]')?.value || r.dataset.name; ul.append(li); }
        if (!ul.children.length) { const li = document.createElement("li"); li.className = "muted"; li.textContent = "—"; ul.append(li); }
      }
    };
    list.addEventListener("change", (e) => { if (e.target.type === "radio") refresh(); });
    list.addEventListener("input", (e) => { if (e.target.name?.endsWith("_title")) refresh(); });
    list.addEventListener("click", (e) => {
      const b = e.target.closest("[data-mv]"); if (!b) return;
      const row = b.closest(".wrow"), dir = Number(b.dataset.mv), side = sideOf(row);
      let o = dir < 0 ? row.previousElementSibling : row.nextElementSibling;
      while (o && sideOf(o) !== side) o = dir < 0 ? o.previousElementSibling : o.nextElementSibling;
      if (!o) return;
      dir < 0 ? o.before(row) : o.after(row); b.focus(); refresh();
    });
    refresh();
  }
}

// ---- Raccourci Ctrl/Cmd+S et alerte de modifications non enregistrées (formulaires hors éditeur) ----
{
  const main = document.querySelector("main.app form.stack[method=post], main.app form.card[method=post]");
  if (main && !document.getElementById("ed")) {
    let dirty = false;
    main.addEventListener("input", () => { dirty = true; }); main.addEventListener("change", () => { dirty = true; });
    main.addEventListener("submit", () => { dirty = false; });
    addEventListener("beforeunload", (e) => { if (dirty) { e.preventDefault(); e.returnValue = ""; } });
    addEventListener("keydown", (e) => { if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "s") { e.preventDefault(); main.requestSubmit(); } });
  }
}

// ---- Newsletter : le bouton d'envoi indique s'il envoie tout de suite ou programme ----
for (const f of document.querySelectorAll("form.nl-send")) {
  const when = f.querySelector('[name="when"]'), btn = f.querySelector("button[data-now]");
  if (when && btn) when.addEventListener("input", () => { btn.textContent = when.value ? btn.dataset.later : btn.dataset.now; });
}

// ---- Barre latérale : accordéon (un groupe ouvert), barre réduite mémorisée, tiroir sur mobile ----
{
  const side = document.getElementById("side");
  if (side) {
    const root = document.documentElement, btn = document.getElementById("side-collapse"), opener = document.getElementById("side-open"), scrim = document.getElementById("scrim");
    const mobile = matchMedia("(max-width: 900px)");
    const setCollapsed = (c) => {
      root.classList.toggle("side-c", c); btn.setAttribute("aria-pressed", String(c));
      btn.title = c ? "Développer le menu" : "Réduire le menu"; btn.setAttribute("aria-label", btn.title);
      try { localStorage.setItem("adm-side", c ? "c" : "e"); } catch { /* ignoré */ }
    };
    btn.setAttribute("aria-pressed", String(root.classList.contains("side-c")));
    btn.addEventListener("click", () => setCollapsed(!root.classList.contains("side-c")));
    const drawer = (open) => {
      document.body.classList.toggle("side-open", open); opener.setAttribute("aria-expanded", String(open)); scrim.hidden = !open;
      if (open) (side.querySelector("a[aria-current]") || side.querySelector("summary, a"))?.focus();
    };
    opener.addEventListener("click", () => drawer(!document.body.classList.contains("side-open")));
    scrim.addEventListener("click", () => drawer(false));
    document.addEventListener("keydown", (e) => { if (e.key === "Escape" && document.body.classList.contains("side-open")) { drawer(false); opener.focus(); } });
    mobile.addEventListener("change", () => drawer(false));
    const groups = [...side.querySelectorAll("details.m-grp")];
    for (const g of groups) {
      g.addEventListener("toggle", () => { if (g.open) for (const o of groups) if (o !== g) o.open = false; });
      // Barre réduite : un clic sur l'icône d'un groupe développe d'abord la barre (le groupe s'ouvre ensuite normalement)
      g.querySelector("summary").addEventListener("click", () => { if (root.classList.contains("side-c") && !mobile.matches) setCollapsed(false); });
    }
  }
}

// ---- Recherche globale (Ctrl+K ou /) ----
{
  const dlg = document.getElementById("cmdk"), q = document.getElementById("cmdk-q"), out = document.getElementById("cmdk-res"), openBtn = document.getElementById("cmdk-open");
  if (dlg && q && out && typeof dlg.showModal === "function") {
    let timer = 0, seq = 0, links = [], cur = -1;
    const mark = () => links.forEach((a, i) => a.classList.toggle("on", i === cur));
    const render = (groups) => {
      out.textContent = ""; links = []; cur = -1;
      if (!groups.length) { const p = document.createElement("p"); p.className = "muted"; p.textContent = q.value.trim() ? "Aucun résultat." : "Tapez pour chercher dans les articles, images, commentaires, albums et abonnés."; out.append(p); return; }
      for (const g of groups) {
        const h = document.createElement("h3"); h.textContent = g.label; out.append(h);
        for (const it of g.items) {
          const a = document.createElement("a"); a.href = it.href; a.setAttribute("role", "option");
          const t = document.createElement("span"); t.textContent = it.t; a.append(t);
          if (it.s) { const s = document.createElement("small"); s.className = "muted"; s.textContent = " · " + it.s; a.append(s); }
          out.append(a); links.push(a);
        }
      }
      cur = 0; mark();
    };
    const search = async () => {
      const my = ++seq, term = q.value.trim();
      if (!term) return render([]);
      try { const r = await fetch("/admin/search?q=" + encodeURIComponent(term), { headers: { accept: "application/json" } }); const j = await r.json(); if (my === seq) render(j.groups || []); }
      catch { if (my === seq) render([]); }
    };
    const open = () => { if (!dlg.open) dlg.showModal(); q.focus(); q.select(); if (!out.childElementCount) render([]); };
    openBtn?.addEventListener("click", open);
    document.addEventListener("keydown", (e) => {
      const typing = /^(INPUT|TEXTAREA|SELECT)$/.test(document.activeElement?.tagName) || document.activeElement?.isContentEditable;
      if (((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "k" && !document.getElementById("body")) || (e.key === "/" && !typing && !e.ctrlKey && !e.metaKey && !e.altKey)) { e.preventDefault(); open(); }
    });
    q.addEventListener("input", () => { clearTimeout(timer); timer = setTimeout(search, 160); });
    q.addEventListener("keydown", (e) => {
      if (e.key === "ArrowDown" && links.length) { e.preventDefault(); cur = (cur + 1) % links.length; mark(); links[cur].scrollIntoView({ block: "nearest" }); }
      else if (e.key === "ArrowUp" && links.length) { e.preventDefault(); cur = (cur - 1 + links.length) % links.length; mark(); links[cur].scrollIntoView({ block: "nearest" }); }
      else if (e.key === "Enter" && links[cur]) { e.preventDefault(); location.href = links[cur].href; }
      else if (e.key === "Escape") { e.preventDefault(); dlg.close(); }          // un champ de recherche efface son texte au premier Échap : on ferme directement la boîte
    });
    dlg.addEventListener("click", (e) => { if (e.target === dlg) dlg.close(); });
  }
}

// ---- Commentaires : raccourcis clavier de modération ----
{
  const cards = [...document.querySelectorAll("article.cm[data-id]")];
  if (cards.length) {
    let i = -1;
    const focus = (n) => { i = Math.max(0, Math.min(cards.length - 1, n)); cards.forEach((c, k) => c.classList.toggle("kb", k === i)); cards[i].focus({ preventScroll: true }); cards[i].scrollIntoView({ block: "center", behavior: "smooth" }); };
    document.addEventListener("keydown", (e) => {
      if (e.ctrlKey || e.metaKey || e.altKey || /^(INPUT|TEXTAREA|SELECT|BUTTON)$/.test(document.activeElement?.tagName) || document.activeElement?.isContentEditable || document.getElementById("cmdk")?.open) return;
      const k = e.key.toLowerCase();
      if (k === "j") { e.preventDefault(); focus(i + 1); } else if (k === "k") { e.preventDefault(); focus(i - 1); }
      else if (i >= 0 && ["a", "s", "d", "r", "x"].includes(k)) {
        e.preventDefault(); const c = cards[i], btn = (act) => c.querySelector(`form[action$="/${act}"] button`);
        if (k === "a") btn("approve")?.click(); else if (k === "s") btn("spam")?.click(); else if (k === "d") btn("delete")?.click();
        else if (k === "x") { const b = c.querySelector('input[name="ids"]'); if (b) b.checked = !b.checked; }
        else { const d = [...c.querySelectorAll("details.reply")].pop(); if (d) { d.open = true; d.querySelector("textarea")?.focus(); } }
      }
    });
  }
}

// ---- Newsletter : chargement d'un fichier d'adresses dans le champ d'import ----
{
  const file = document.getElementById("imp-file"), area = document.getElementById("imp-emails");
  if (file && area) file.addEventListener("change", async () => {
    const f = file.files[0]; if (!f) return;
    if (f.size > 100_000) { alert("Fichier trop volumineux (100 Ko max)."); return; }
    area.value = (await f.text()).slice(0, 30000);
  });
}

// ---- Éditeur : mode plein écran et modèles d'articles ----
{
  const NL = String.fromCharCode(10), L = (...x) => x.join(NL);
  const focusBtn = document.getElementById("btn-focus");
  if (focusBtn) {
    const set = (on) => { document.body.classList.toggle("focus", on); focusBtn.setAttribute("aria-pressed", String(on)); focusBtn.textContent = on ? "Quitter le plein écran" : "Plein écran"; };
    focusBtn.addEventListener("click", () => set(!document.body.classList.contains("focus")));
    document.addEventListener("keydown", (e) => { if (e.key === "Escape" && document.body.classList.contains("focus") && !document.getElementById("cmdk")?.open) set(false); });
  }
  const TEMPLATES = {
    tuto: L("Dans ce tutoriel, nous allons voir comment **[objectif]**.", "", ":::info Prérequis", "- [Prérequis 1]", "- [Prérequis 2]", ":::", "", "## Étape 1 : [titre]", "", "[Explication]", "", "```bash", "commande --exemple", "```", "", "## Étape 2 : [titre]", "", "[Explication]", "", "## Vérification", "", "[Comment vérifier que tout fonctionne]", "", "## Pour aller plus loin", "", "- [Lien ou idée]"),
    retex: L("## Contexte", "", "[Pourquoi ce projet, quel besoin ?]", "", "## Ce que j'ai fait", "", "[Choix techniques, architecture]", "", "## Ce qui a bien fonctionné", "", "- [Point positif]", "", "## Les difficultés rencontrées", "", ":::warning Piège", "[Ce qui a posé problème et comment je l'ai résolu]", ":::", "", "## Ce que je ferais autrement", "", "[Leçons apprises]", "", "## Conclusion", "", "[Bilan en quelques lignes]"),
    veille: L("**En bref :** [résumé en une ou deux phrases].", "", "## Ce qui s'est passé", "", "[Faits, dates, sources]", "", "## Pourquoi c'est important", "", "[Impact pour les lecteurs]", "", "## Que faire ?", "", ":::tip Recommandation", "[Action concrète]", ":::", "", "## Sources", "", "- [Titre de la source](https://exemple.com)"),
    guide: L("Ce guide explique comment configurer **[outil]** pour **[objectif]**.", "", "## Avant de commencer", "", "- Version testée : [x.y]", "- Système : [Linux / Windows]", "", "## Installation", "", "```bash", "# commande d'installation", "```", "", "## Configuration", "", "```yaml", "cle: valeur", "```", "", "## Sécurisation", "", ":::danger Important", "[Précaution de sécurité]", ":::", "", "## Dépannage", "", "| Symptôme | Cause probable | Solution |", "|---|---|---|", "| [erreur] | [cause] | [solution] |"),
  };
  const sel = document.getElementById("tpl"), area = document.getElementById("body");
  if (sel && area) sel.addEventListener("change", () => {
    const t = TEMPLATES[sel.value]; if (!t) return;
    if (area.value.trim() && !confirm("Remplacer le texte actuel par ce modèle ?")) { sel.value = ""; return; }
    area.value = t; area.dispatchEvent(new Event("input", { bubbles: true })); area.focus();
  });
}

// ---- Clés d'accès (WebAuthn) : connexion et enregistrement ----
(() => {
  const login = document.getElementById("pk-login"), reg = document.getElementById("pk-register");
  if (!login && !reg) return;
  const supported = Boolean(window.PublicKeyCredential && navigator.credentials);
  const msg = document.getElementById("pk-msg"), say = (t) => { if (msg) msg.textContent = t; };
  const b64u = (buf) => { let s = ""; for (const b of new Uint8Array(buf)) s += String.fromCharCode(b); return btoa(s).split("+").join("-").split("/").join("_").split("=").join(""); };
  const unb64 = (s) => { let t = s.split("-").join("+").split("_").join("/"); while (t.length % 4) t += "="; const bin = atob(t), a = new Uint8Array(bin.length); for (let i = 0; i < bin.length; i++) a[i] = bin.charCodeAt(i); return a.buffer; };
  const post = async (url, obj, withCsrf) => {
    const r = await fetch(url, { method: "POST", headers: { "content-type": "application/json", ...(withCsrf ? { "x-csrf": csrf } : {}) }, body: JSON.stringify(obj || {}) });
    let j = {}; try { j = await r.json(); } catch { /* réponse vide */ }
    if (!r.ok) throw new Error(j.error || "Erreur " + r.status);
    return j;
  };
  const explain = (e) => (e && e.name === "NotAllowedError" ? "Opération annulée ou expirée." : e && e.name === "InvalidStateError" ? "Cette clé est déjà enregistrée sur cet appareil." : e && e.message ? e.message : "Échec.");
  if (login) {
    if (supported) document.getElementById("pk-box").hidden = false;
    login.addEventListener("click", async () => {
      login.disabled = true; say("Validation sur votre appareil…");
      try {
        const o = await post("/admin/passkey/login/begin"), pk = o.publicKey;
        pk.challenge = unb64(pk.challenge);
        const cred = await navigator.credentials.get({ publicKey: pk }), r = cred.response;
        const j = await post("/admin/passkey/login/finish", { state: o.state, id: cred.id, clientDataJSON: b64u(r.clientDataJSON), authenticatorData: b64u(r.authenticatorData), signature: b64u(r.signature), userHandle: r.userHandle ? b64u(r.userHandle) : "" });
        location.href = j.to;
      } catch (e) { say(explain(e)); login.disabled = false; }
    });
  }
  if (reg) {
    if (supported) document.getElementById("pk-add").hidden = false; else say("Ce navigateur ne gère pas les clés d'accès.");
    reg.addEventListener("click", async () => {
      reg.disabled = true; say("Validation sur votre appareil…");
      try {
        const o = await post("/admin/passkey/register/begin", {}, true), pk = o.publicKey;
        pk.challenge = unb64(pk.challenge); pk.user.id = unb64(pk.user.id);
        pk.excludeCredentials = (pk.excludeCredentials || []).map((c) => ({ ...c, id: unb64(c.id) }));
        const cred = await navigator.credentials.create({ publicKey: pk });
        await post("/admin/passkey/register/finish", { name: document.getElementById("pk-name").value, clientDataJSON: b64u(cred.response.clientDataJSON), attestationObject: b64u(cred.response.attestationObject) }, true);
        location.href = "/admin/profile?m=passkeyok";
      } catch (e) { say(explain(e)); reg.disabled = false; }
    });
  }
})();

// ---- Export / import ZIP ----
(() => {
  const form = document.getElementById("imp-form");
  if (!form) return;
  const out = document.getElementById("imp-out"), go = document.getElementById("imp-go");
  form.addEventListener("submit", async (e) => {
    e.preventDefault();
    const file = document.getElementById("imp-zip").files[0];
    if (!file) return;
    if (file.size > 64 * 1024 * 1024) { out.hidden = false; out.textContent = "Fichier trop volumineux (64 Mo maximum)."; return; }
    go.disabled = true; out.hidden = false; out.textContent = "Import en cours…";
    try {
      const r = await fetch("/admin/transfer/import", { method: "POST", headers: { "x-csrf": csrf, "content-type": "application/zip", "x-mode": document.getElementById("imp-mode").value, "x-config": document.getElementById("imp-config").checked ? "1" : "0" }, body: file });
      const j = await r.json().catch(() => ({}));
      if (!r.ok || !j.report) { out.textContent = "Échec : " + (j.error || "erreur " + r.status); }
      else {
        const p = j.report, nl = String.fromCharCode(10);
        out.textContent = ["Import terminé, site republié.", p.posts + " article(s), " + p.pages + " page(s), " + p.media + " image(s), " + p.config + " réglage(s)", p.skipped + " élément(s) ignoré(s) (déjà présents)"].concat(p.errors.length ? ["", "À vérifier :"].concat(p.errors) : []).join(nl);
      }
    } catch { out.textContent = "Échec de l'envoi."; }
    go.disabled = false;
  });
})();

// Réglages : une section par onglet au lieu d'une page interminable (le formulaire reste unique, tout s'enregistre ensemble)
(() => {
  const form = $('form.card[action="/admin/settings"]');
  if (!form) return;
  const kids = [...form.children], first = kids.findIndex((n) => n.tagName === "H2"), save = kids.filter((n) => n.matches?.("button.btn")).pop();
  if (first < 0) return;
  const groups = [];
  for (const n of kids.slice(first)) {
    if (n === save) break;
    if (n.tagName === "H2") groups.push({ title: n.textContent.trim(), nodes: [] });
    else groups[groups.length - 1].nodes.push(n);
  }
  const tabs = document.createElement("div"), panels = [];
  tabs.className = "row stabs"; tabs.setAttribute("role", "tablist");
  const show = (i) => { panels.forEach((p, k) => { p.hidden = k !== i; }); [...tabs.children].forEach((b, k) => { b.setAttribute("aria-selected", String(k === i)); b.classList.toggle("on", k === i); }); try { sessionStorage.setItem("settings-tab", String(i)); } catch { /* ignoré */ } };
  groups.forEach((g, i) => {
    const p = document.createElement("section"); p.className = "stab"; p.setAttribute("role", "tabpanel"); p.hidden = true;
    const title = document.createElement("h2"); title.textContent = g.title; p.append(title, ...g.nodes); panels.push(p);
    const b = document.createElement("button"); b.type = "button"; b.className = "tabl"; b.setAttribute("role", "tab"); b.textContent = g.title; b.addEventListener("click", () => show(i)); tabs.append(b);
  });
  kids.slice(first).forEach((n) => { if (n !== save && n.tagName === "H2") n.remove(); });
  const ref = save || null;
  form.insertBefore(tabs, ref);
  panels.forEach((p) => form.insertBefore(p, ref));
  // Champ invalide dans un onglet masqué : on bascule dessus pour que l'erreur soit visible
  form.addEventListener("invalid", (e) => { const i = panels.findIndex((p) => p.contains(e.target)); if (i >= 0 && panels[i].hidden) show(i); }, true);
  let start = 0; try { start = Math.min(panels.length - 1, Math.max(0, Number(sessionStorage.getItem("settings-tab")) || 0)); } catch { /* ignoré */ }
  show(start);
})();

// ---------- Listes (articles, pages) : raccourcis clavier j/k, Entrée, x ----------
(() => {
  const rows = $$("table.lst tbody tr").filter((r) => r.querySelector("a.ttl"));
  if (!rows.length) return;
  let cur = -1;
  const go = (i) => { cur = Math.max(0, Math.min(rows.length - 1, i)); rows.forEach((r, k) => r.classList.toggle("kb", k === cur)); rows[cur].scrollIntoView({ block: "nearest" }); };
  addEventListener("keydown", (e) => {
    if (e.ctrlKey || e.metaKey || e.altKey || /^(INPUT|TEXTAREA|SELECT)$/.test(document.activeElement?.tagName || "")) return;
    if (e.key === "j") go(cur + 1);
    else if (e.key === "k") go(cur < 0 ? 0 : cur - 1);
    else if (e.key === "Enter" && cur >= 0 && document.activeElement === document.body) rows[cur].querySelector("a.ttl").click();
    else if (e.key === "x" && cur >= 0) { const c = rows[cur].querySelector('input[name="ids"]'); if (c) c.checked = !c.checked; }
  });
})();

// Migration WordPress : envoi et analyse du fichier d'export, options, avancement. Tout texte venant de WordPress est inséré avec textContent.
(() => {
  const form = document.getElementById("wp-form");
  if (!form) return;
  const $ = (id) => document.getElementById(id);
  const el = (tag, text, cls) => { const e = document.createElement(tag); if (text !== undefined) e.textContent = text; if (cls) e.className = cls; return e; };
  const nl = String.fromCharCode(10);
  let timer = null;
  const post = (url, body, headers = {}) => fetch(url, { method: "POST", headers: { "x-csrf": csrf, ...headers }, body });

  function showAnalysis(a) {
    const box = $("wp-analysis"); box.replaceChildren();
    if (!a) { box.hidden = true; $("wp-options").hidden = true; return; }
    const c = a.counts, ul = el("ul");
    const li = (t) => ul.append(el("li", t));
    box.append(el("p", "Site : " + (a.site.title || "(sans titre)") + (a.site.link ? " — " + a.site.link : "")));
    li(c.posts + " article(s) : " + c.published + " publié(s), " + c.drafts + " brouillon(s), " + c.scheduled + " programmé(s), " + c.private + " privé(s)");
    li(c.pages + " page(s)"); li(c.attachments + " fichier(s) média référencés"); li(c.comments + " commentaire(s) approuvé(s)"); li(c.tags + " étiquette(s)");
    box.append(ul);
    const clash = a.conflicts.posts.length + a.conflicts.pages.length;
    if (clash) box.append(el("p", clash + " adresse(s) existent déjà dans ce blog : " + a.conflicts.posts.concat(a.conflicts.pages).slice(0, 8).join(", ") + (clash > 8 ? "…" : "") + ". Choisissez ci-dessous ce qu'il faut en faire.", "flash err"));
    const sel = $("wp-menu"); if (sel) { sel.replaceChildren(el("option", "Ne pas toucher au menu actuel")); (a.menus || []).forEach((m) => { const o = el("option", m.name + " (" + m.count + " entrées)"); o.value = m.name; sel.append(o); }); sel.closest("label").hidden = !(a.menus || []).length; }
    const NAMES = { wp_block: "bloc(s) réutilisable(s)", wp_template: "modèle(s) de thème", wp_template_part: "partie(s) de modèle", wp_global_styles: "réglage(s) de style", wp_navigation: "menu(s) de navigation", custom_css: "CSS personnalisé", customize_changeset: "brouillon(s) du personnalisateur", oembed_cache: "cache d'intégration", revision: "révision(s)", product: "produit(s) WooCommerce", shop_order: "commande(s) WooCommerce", elementor_library: "modèle(s) Elementor", acf_field_group: "groupe(s) de champs ACF" };
    const other = Object.entries(a.other || {}).map(([k, v]) => v + " " + (NAMES[k] || "contenu de type « " + k.replace(/[^\w-]/g, "").slice(0, 40) + " »")).join(" · ");
    if (other) box.append(el("p", "Non repris (propres à WordPress ou à des extensions) : " + other + ".", "muted"));
    box.hidden = false; $("wp-options").hidden = false;
  }

  function showJob(j) {
    const card = $("wp-job"); if (!j) { card.hidden = true; return; }
    card.hidden = false;
    const running = j.state === "running";
    $("wp-phase").textContent = running ? j.phase + (j.total ? " (" + j.done + " / " + j.total + ")" : "…") : j.state === "done" ? "Import terminé, site republié." : "Import interrompu : " + (j.error || "erreur");
    const bar = $("wp-bar"); bar.max = Math.max(1, j.total || 1); bar.value = running ? j.done || 0 : bar.max; bar.hidden = !running && j.state !== "done";
    $("wp-cancel").hidden = !running; $("wp-go").disabled = running;
    const r = j.report, out = $("wp-report"); out.replaceChildren(); if (!r) return;
    const ul = el("ul");
    if (r.menu) ul.append(el("li", "Menu « " + r.menu.name + " » repris : " + r.menu.items + " entrée(s)" + (r.menu.skipped ? ", " + r.menu.skipped + " écartée(s)" : "")));
    ul.append(el("li", r.created.length + " élément(s) créé(s), " + r.replaced.length + " remplacé(s), " + r.skipped.length + " ignoré(s)"));
    ul.append(el("li", r.images.done + " image(s) copiée(s), " + r.images.failed + " en échec, " + r.images.remote + " laissée(s) sur leur site d'origine"));
    ul.append(el("li", r.comments + " commentaire(s) importé(s), " + r.redirects + " ancienne(s) adresse(s) redirigée(s)"));
    out.append(ul);
    const list = (title, items, cls) => { if (!items.length) return; const d = el("details"); d.append(el("summary", title + " (" + items.length + ")")); const u = el("ul", undefined, cls); for (const t of items.slice(0, 60)) u.append(el("li", t)); d.append(u); out.append(d); };
    list("Éléments importés", r.created.concat(r.replaced).map((x) => x.title + " → /" + x.slug + "/" + (x.draft ? " (brouillon)" : "")));
    list("Ignorés", r.skipped.map((x) => x.title + " (" + x.why + ")"));
    list("Avertissements", r.warnings, "muted"); list("Erreurs", r.errors, "err");
    if (j.state === "done") { const p = el("p"); const a = el("a", "Voir les articles"); a.href = "/admin/posts"; p.append(a); out.append(p); }
  }

  // Avant de commencer : sauvegarde récente, images, espace disque, contenu existant
  function showPreflight(pf) {
    const ul = $("wp-pre-list"); if (!ul || !pf) return; ul.replaceChildren();
    const row = (ok, text, link) => { const li = el("li"); li.append(el("span", ok ? "✓ " : "⚠ ", ok ? "ok" : "warn")); li.append(document.createTextNode(text)); if (link) { li.append(document.createTextNode(" ")); const a = el("a", link[0]); a.href = link[1]; li.append(a); } ul.append(li); };
    const age = pf.backup ? (Date.now() - Date.parse(pf.backup.at)) / 3600_000 : null;
    if (pf.backup && age < 24 * 7) row(true, "Dernière sauvegarde réussie : " + new Date(pf.backup.at).toLocaleString("fr-FR") + ".", ["Voir les sauvegardes", "/admin/backup"]);
    else row(false, pf.backup ? "La dernière sauvegarde date de plus d'une semaine." : "Aucune sauvegarde réussie.", ["Faites-en une avant d'importer", "/admin/backup"]);
    row(true, "Un import ajoute des fichiers (articles, pages, images) : vous pouvez aussi télécharger un export complet de votre blog.", ["Exporter", "/admin/transfer"]);
    row(pf.sharp, pf.sharp ? "Conversion des images en WebP disponible." : "La conversion d'images (sharp) n'est pas installée : les images ne pourront pas être copiées.");
    if (pf.free !== null) row(pf.free > 500 * 1024 * 1024, "Espace disque libre : " + (pf.free / 1048576 >= 1024 ? (pf.free / 1073741824).toFixed(1) + " Go" : Math.round(pf.free / 1048576) + " Mo") + (pf.free > 500 * 1024 * 1024 ? "." : " : prévoyez de la place pour les images."));
    row(true, pf.posts + " article(s) et " + pf.pages + " page(s) existent déjà dans ce blog" + (pf.posts + pf.pages ? " : l'import s'y ajoute, vous choisirez quoi faire des adresses en double." : "."));
    row(true, "Votre ancien site WordPress doit rester en ligne pendant l'import : les images sont téléchargées depuis celui-ci.");
  }

  // Et maintenant ? : liens vers ce qui vient d'être créé, suites à donner, désactivation du plugin
  function showNext(j) {
    const box = $("wp-next"), body = $("wp-next-body"); if (!box) return;
    if (!j || j.state !== "done" || !j.report) { box.hidden = true; return; }
    const r = j.report, items = r.created.concat(r.replaced); body.replaceChildren();
    const p1 = el("p", items.length + " élément(s) à relire. Les brouillons restent invisibles tant que vous ne les publiez pas."); body.append(p1);
    const ul = el("ul");
    for (const x of items.slice(0, 15)) { const li = el("li"); const a = el("a", x.title || x.slug); a.href = "/admin/" + (x.kind === "page" ? "pages" : "posts") + "/" + encodeURIComponent(x.slug); li.append(a); if (x.draft) li.append(el("small", " (brouillon)", "muted")); ul.append(li); }
    body.append(ul); if (items.length > 15) body.append(el("p", "… et " + (items.length - 15) + " autre(s) dans la liste des articles.", "muted"));
    const nav = el("p", undefined, "row");
    for (const [label, href, ext] of [["Tous les articles", "/admin/posts"], ["Les pages", "/admin/pages"], ["Menu du site", "/admin/menu"], ["Voir le site ↗", "/", true], ["Télécharger le rapport", "/admin/migration/report"]]) { const a = el("a", label, "btn ghost sm"); a.href = href; if (ext) { a.target = "_blank"; a.rel = "noopener"; } nav.append(a); }
    body.append(nav);
    if (r.files && r.files.length) body.append(el("p", r.files.length + " fichier(s) lié(s) (PDF, archives…) restent sur l'ancien site : ne le fermez pas tant que vous ne les avez pas récupérés.", "muted"));
    const f = el("form"); f.method = "post"; f.action = "/admin/extensions/toggle"; f.className = "inl";
    for (const [n, v] of [["_csrf", csrf], ["id", "wordpress-import"], ["active", "0"]]) { const i = el("input"); i.type = "hidden"; i.name = n; i.value = v; f.append(i); }
    const b = el("button", "Migration terminée : désactiver le plugin", "btn ghost sm"); b.type = "submit"; f.append(b);
    body.append(el("p", "Le plugin n'est plus utile une fois la migration terminée ; vous pourrez le réactiver à tout moment. Vos contenus importés ne sont pas touchés.", "muted"), f);
    box.hidden = false;
  }

  async function refresh() {
    let s; try { s = await (await fetch("/admin/migration/status", { headers: { accept: "application/json" } })).json(); } catch { return; }
    showPreflight(s.preflight); showAnalysis(s.analysis);
    $("wp-options").hidden = !s.hasFile || (s.job && s.job.state === "running");
    showJob(s.job); showNext(s.job);
    clearTimeout(timer);
    if (s.job && s.job.state === "running") timer = setTimeout(refresh, 2000);
  }

  form.addEventListener("submit", async (e) => {
    e.preventDefault();
    const file = $("wp-file").files[0], btn = $("wp-analyse"), box = $("wp-analysis");
    if (!file) return;
    if (file.size > 64 * 1024 * 1024) { box.hidden = false; box.replaceChildren(el("p", "Fichier trop volumineux (64 Mo maximum). Compressez-le en .xml.gz.", "flash err")); return; }
    btn.disabled = true; box.hidden = false; box.replaceChildren(el("p", "Analyse en cours…"));
    try {
      const r = await post("/admin/transfer/import", file, { "content-type": "application/xml", "x-source": "wordpress" });
      const j = await r.json().catch(() => ({}));
      if (!r.ok || !j.analysis) box.replaceChildren(el("p", "Échec : " + (j.error || "erreur " + r.status), "flash err"));
      else { await refresh(); }
    } catch { box.replaceChildren(el("p", "Échec de l'envoi.", "flash err")); }
    btn.disabled = false;
  });

  $("wp-run").addEventListener("submit", async (e) => {
    e.preventDefault();
    const f = e.target, o = {}; for (const n of ["posts", "pages", "drafts", "private", "images", "comments", "redirects", "allDraft"]) o[n] = f.elements[n].checked; o.onConflict = f.elements.onConflict.value; o.menu = f.elements.menu ? f.elements.menu.value : "";
    if (!confirm("Lancer l'import ? Le blog sera republié à la fin ; rien n'est visible des visiteurs avant.")) return;
    $("wp-go").disabled = true;
    const r = await post("/admin/migration/run", JSON.stringify(o), { "content-type": "application/json" });
    const j = await r.json().catch(() => ({}));
    if (!r.ok) { alert(j.error || "Échec du lancement."); $("wp-go").disabled = false; return; }
    refresh();
  });
  $("wp-cancel").addEventListener("click", async () => { await post("/admin/migration/cancel", ""); });
  $("wp-clear").addEventListener("click", async () => {
    if (!confirm("Effacer le fichier d'export envoyé et le compte rendu ?")) return;
    const r = await post("/admin/migration/clear", ""); if (r.ok) { $("wp-file").value = ""; refresh(); }
  });
  refresh();
})();

// Thèmes : envoi d'une archive .zip (vérifiée côté serveur, installée inactive). Les messages venant du serveur sont insérés avec textContent.
(() => {
  // Import d'un plugin tiers (archive .zip) : même principe, le plugin arrive INACTIF
  const pform = document.getElementById("plugin-form");
  if (pform) {
    const pout = document.getElementById("plugin-out"), pgo = document.getElementById("plugin-go");
    const pstatus = (text, cls) => { pout.hidden = false; pout.replaceChildren(); const p = document.createElement("p"); p.textContent = text; if (cls) p.className = cls; pout.append(p); };
    pform.addEventListener("submit", async (e) => {
      e.preventDefault();
      const file = document.getElementById("plugin-file").files[0];
      if (!file) return;
      if (file.size > 4 * 1024 * 1024) { pstatus("Archive trop volumineuse (4 Mo maximum).", "flash err"); return; }
      pgo.disabled = true; pstatus("Vérification et installation…");
      try {
        const r = await fetch("/admin/transfer/import", { method: "POST", headers: { "x-csrf": csrf, "content-type": "application/zip", "x-source": "plugin" }, body: file });
        const j = await r.json().catch(() => ({}));
        if (!r.ok || !j.ok) pstatus("Refusé : " + (j.error || "erreur " + r.status), "flash err");
        else { pstatus("Plugin « " + j.name + " » " + (j.replaced ? "mis à jour" : "installé") + " (inactif). Rechargement…", "flash ok"); setTimeout(() => location.reload(), 900); }
      } catch { pstatus("Échec de l'envoi.", "flash err"); }
      pgo.disabled = false;
    });
  }
  const form = document.getElementById("theme-form");
  if (!form) return;
  const out = document.getElementById("theme-out"), go = document.getElementById("theme-go");
  const say = (text, cls) => { out.hidden = false; out.replaceChildren(); const p = document.createElement("p"); p.textContent = text; if (cls) p.className = cls; out.append(p); };
  form.addEventListener("submit", async (e) => {
    e.preventDefault();
    const file = document.getElementById("theme-file").files[0];
    if (!file) return;
    if (file.size > 8 * 1024 * 1024) { say("Archive trop volumineuse (8 Mo maximum).", "flash err"); return; }
    go.disabled = true; say("Vérification et installation…");
    try {
      const r = await fetch("/admin/transfer/import", { method: "POST", headers: { "x-csrf": csrf, "content-type": "application/zip", "x-source": "theme" }, body: file });
      const j = await r.json().catch(() => ({}));
      if (!r.ok || !j.ok) say("Refusé : " + (j.error || "erreur " + r.status), "flash err");
      else { say("Thème « " + j.name + " » " + (j.replaced ? "mis à jour" : "installé") + " (inactif). Rechargement…", "flash ok"); setTimeout(() => location.reload(), 900); }
    } catch { say("Échec de l'envoi.", "flash err"); }
    go.disabled = false;
  });
})();
