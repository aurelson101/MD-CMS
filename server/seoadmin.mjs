// Rubrique « SEO & GEO » (plugin livré, administrateur) : tableau de bord, titres et descriptions en lot, redirections (vrais 301), réglages, moteurs IA.
// L'éditeur d'articles appelle aussi /admin/seo/analyse (éditeurs compris) pour l'aperçu Google et l'analyse en direct.
import { readFileSync, writeFileSync, existsSync, renameSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";
import { createHash } from "node:crypto";
import * as IN from "../lib/indexnow.mjs";
import { ROOT, DATA, getSite, getMediaMeta } from "../lib/config.mjs";
import { esc } from "../lib/markdown.mjs";
import { listItems, todayParis, coverName } from "../lib/content.mjs";
import { isActive } from "../lib/plugins.mjs";
import { hostingOf, edgeConfig } from "../edge/htaccess.mjs";
import { orphans as findOrphans, monitor404, getIgnored404, saveIgnored404, SEO_ID, AI_BOTS, SCHEMA_TYPES, CODES, getSeo, saveSeo, cleanSeo, analyse, resolveMeta, seoTitle, getRules, saveRules, allRules, checkRule, analyseChains, toCsv, parseCsv, normFrom } from "../lib/seo.mjs";

const MSG = { saved: "Réglages enregistrés, site régénéré.", rows: "Modifications enregistrées, site régénéré.", add: "Redirection enregistrée, site régénéré.", del: "Redirection supprimée, site régénéré.", imp: "Import terminé, site régénéré.", nf: "Redirection créée, site régénéré.", nfign: "Adresse ignorée.", nfres: "Adresse remise dans la liste.", inset: "Réglage IndexNow enregistré, site régénéré.", insent: "Adresses envoyées à IndexNow : voir l'état ci-dessous.", innone: "Rien de nouveau à signaler : toutes les adresses ont déjà été envoyées.", inkey: "Nouvelle clé IndexNow créée, site régénéré.", incheck: "Le fichier clé est accessible et correct.", adopt: "Anciennes règles reprises dans le plugin, site régénéré." };
const TABS = [["", "Tableau de bord"], ["contenus", "Contenus"], ["redirections", "Redirections"], ["404", "Erreurs 404"], ["reglages", "Réglages"], ["geo", "Moteurs IA (GEO)"]];
const level = (l) => (l === "good" ? "ok" : l === "ok" ? "warn" : "bad");
const pill = (label, n, lv) => `<span class="pill ${level(lv)}" title="${esc(label)}">${esc(label)} ${n}</span>`;
const oneLine = (s, n = 200) => String(s ?? "").replace(/\s+/g, " ").trim().slice(0, n);
const DIST = (f) => existsSync(join(ROOT, "dist", f));

export function createSeoAdmin(D) {
  const { V, send, redirect, gate, ctxOf, csrfOk, badCsrf, readBody, json, audit, rebuild, saveSeoFields } = D;
  const flash = (x) => `${x.ok ? `<p class="flash ok" role="status">${esc(x.ok)}</p>` : ""}${x.err ? `<p class="flash err" role="alert">${esc(x.err)}</p>` : ""}`;
  const tabs = (cur) => `<nav class="row seo-tabs" aria-label="SEO & GEO">${TABS.map(([k, l]) => `<a class="btn ${k === cur ? "" : "ghost"} sm" href="/admin/seo${k ? `/${k}` : ""}"${k === cur ? ' aria-current="page"' : ""}>${l}</a>`).join("")}</nav>`;
  const page = (ctx, cur, inner, x = {}) => V.layout("SEO & GEO", `<div class="bar"><h1>SEO &amp; GEO</h1></div>${tabs(cur)}${flash(x)}${inner}`, { ...ctx, active: "seo" });
  const form = (ctx, action, inner, cls = "stack", confirm = "") => `<form method="post" action="/admin/seo/${action}" class="${cls}"${confirm ? ` data-confirm="${esc(confirm)}"` : ""}>${V.csrfField(ctx.csrf)}${inner}</form>`;
  const chk = (name, on, label, hint = "") => `<label class="chk"><input type="checkbox" name="${name}" value="1"${on ? " checked" : ""}> <span>${label}${hint ? `<br><small class="muted">${hint}</small>` : ""}</span></label>`;
  const sel = (name, cur, opts) => `<select name="${name}">${opts.map(([v, l]) => `<option value="${esc(v)}"${String(cur) === String(v) ? " selected" : ""}>${esc(l)}</option>`).join("")}</select>`;

  // Contenus + analyse. « others » ne compte que les contenus publiés (un brouillon ne fait pas concurrence).
  const everything = () => [...listItems("post", { drafts: true }), ...listItems("page", { drafts: true })];
  const othersOf = (all, cfg, site) => all.filter((x) => !x.draft && !x.scheduled).map((x) => ({ slug: x.slug, title: x.title, metaTitle: seoTitle(x, cfg, site.title), description: x.seo.description || x.description, keyword: x.seo.keyword }));
  const inventory = () => { const cfg = getSeo(), site = getSite(), all = everything(), others = othersOf(all, cfg, site); return { cfg, site, rows: all.map((it) => ({ it, res: analyse(it, { cfg, site, others }) })) }; };
  const state = (it) => (it.draft ? "brouillon" : it.scheduled ? "programmé" : "publié");
  const existingPaths = () => new Set(everything().map((x) => `/${x.slug}/`));

  // ---------- Éditeur : panneau SEO ----------
  function panel(it, kind) {
    const cfg = getSeo(), site = getSite(), s = it.seo || cleanSeo({}), media = Object.keys(getMediaMeta()).filter((n) => /^[a-z0-9][a-z0-9._-]*\.(png|jpg|webp|gif)$/.test(n) && !/-\d+\.webp$/.test(n)).slice(0, 300);
    return `<details open id="seo-box" data-url="${esc(site.url)}" data-site="${esc(site.title)}" data-tpl="${esc(cfg.titleTemplate)}" data-sep="${esc(cfg.sep)}" data-kind="${kind}"><summary>SEO &amp; GEO <span id="seo-badge" class="seo-scores"></span></summary><div class="stack">
<div class="serp" id="serp" aria-label="Aperçu dans Google"><div class="serp-u" id="serp-u"></div><div class="serp-t" id="serp-t"></div><div class="serp-d" id="serp-d"></div></div>
${V.field("Requête principale", `<input name="seo_keyword" id="seo-kw" maxlength="80" value="${esc(s.keyword)}" placeholder="Ex. chiffrement post-quantique" autocomplete="off">`, "Le mot ou l'expression que les lecteurs tapent dans Google. Un seul par contenu.")}
${V.field("Requêtes secondaires", `<input name="seo_keywords" id="seo-kws" maxlength="260" value="${esc(s.keywords)}" placeholder="Ex. PQC, ML-KEM, Kyber" autocomplete="off">`, "Jusqu'à 4, séparées par des virgules : chacune est analysée comme la requête principale.")}
${V.field(`Titre SEO <small class="muted" id="seo-title-n"></small>`, `<input name="seo_title" id="seo-title" maxlength="120" value="${esc(s.title)}" placeholder="${esc(cfg.titleTemplate)}">`, "Vide = titre du contenu + nom du site. Variables : %title% %site% %sep%.")}
${V.field(`Méta description <small class="muted" id="seo-desc-n"></small>`, `<textarea name="seo_description" id="seo-desc" rows="3" maxlength="300" placeholder="Vide = résumé, sinon extrait automatique">${esc(s.description)}</textarea>`, "Le texte sous le titre dans Google : 120 à 160 caractères.")}
<ul id="seo-list" class="qlist" aria-live="polite"><li class="info">Analyse en cours…</li></ul>
<details><summary>Options avancées</summary><div class="stack">
${V.field("Adresse canonique", `<input name="seo_canonical" maxlength="300" value="${esc(s.canonical)}" placeholder="Vide = l'adresse de ce contenu">`, "À renseigner si ce contenu reprend un texte publié ailleurs.")}
${V.field("Image de partage (réseaux sociaux)", `<input name="seo_image" list="seo-imgs" maxlength="100" value="${esc(s.image)}" placeholder="Vide = image à la une"><datalist id="seo-imgs">${media.map((n) => `<option value="${esc(n)}">`).join("")}</datalist>`)}
${V.field("Titre pour les réseaux sociaux", `<input name="seo_og_title" maxlength="120" value="${esc(s.ogTitle)}" placeholder="Vide = titre SEO">`, "Facebook, LinkedIn, X, Discord… Utile pour un titre plus accrocheur que celui de Google.")}
${V.field("Description pour les réseaux sociaux", `<textarea name="seo_og_description" rows="2" maxlength="300" placeholder="Vide = méta description">${esc(s.ogDescription)}</textarea>`)}
${V.field("Type de balisage (Schema.org)", sel("seo_type", s.type, [["", `Par défaut (${SCHEMA_TYPES[cfg.schema.defaultType]})`], ...Object.entries(SCHEMA_TYPES)]))}
${chk("seo_noindex", s.noindex, "Ne pas indexer (noindex)", "Exclu de Google, du plan du site et de llms.txt.")}
${chk("seo_nofollow", s.nofollow, "Ne pas suivre les liens (nofollow)")}
</div></details></div></details>`;
  }

  // ---------- Analyse en direct (éditeur) ----------
  // « others » (titres et descriptions des autres contenus) n'est recalculé que si un fichier a changé : relire et rendre tous les articles à chaque frappe serait coûteux sur un gros blog
  const signature = () => { try { return ["posts", "pages"].flatMap((d) => readdirSync(join(ROOT, d)).map((n) => `${d}/${n}:${statSync(join(ROOT, d, n)).mtimeMs}`)).concat(existsSync(join(ROOT, "config", "seo.json")) ? [String(statSync(join(ROOT, "config", "seo.json")).mtimeMs)] : []).join("|"); } catch { return String(Date.now()); } };
  let cache = { sig: "", others: [] };
  async function analyseApi(req, res, s) {
    if (!csrfOk(req, s, null)) return json(res, 403, { error: "csrf" });
    let d; try { d = JSON.parse((await readBody(req, 400_000)).toString("utf8")); } catch { return json(res, 400, { error: "requête illisible" }); }
    const cfg = getSeo(), site = getSite(), body = String(d.body || "").slice(0, 200_000), kind = d.kind === "page" ? "page" : "post";
    const sig = signature(); if (sig !== cache.sig) cache = { sig, others: othersOf(everything(), cfg, site) };
    const it = { slug: oneLine(d.slug, 80), kind, title: oneLine(d.title), description: oneLine(d.description, 300), excerpt: oneLine(body.replace(/[#>*_`[\]()!|-]/g, " "), 240), body, seo: cleanSeo({ seo: d.seo || {} }), image: coverName(d.image), date: /^\d{4}-\d{2}-\d{2}$/.test(d.date || "") ? d.date : todayParis(), checked: /^\d{4}-\d{2}-\d{2}$/.test(d.checked || "") ? d.checked : "", changes: [] };
    const r = analyse(it, { cfg, site, others: cache.others }), m = resolveMeta(it, cfg, site);
    return json(res, 200, { ...r, title: m.title, description: m.description });
  }

  // ---------- Pages ----------
  const dashboard = (ctx, x) => {
    const { rows } = inventory(), live = rows.filter((r) => !r.it.draft && !r.it.scheduled), n = live.length || 1, avg = (g) => Math.round(live.reduce((a, r) => a + r.res.score[g], 0) / n);
    const noDesc = live.filter((r) => !r.it.seo.description && !r.it.description).length, noKw = live.filter((r) => !r.it.seo.keyword).length, dupT = live.filter((r) => r.res.checks.some((c) => c.id === "title-unique" && c.level === "bad")).length, noidx = live.filter((r) => r.it.seo.noindex).length;
    const nf = nf404(30), nfTodo = nf.st ? open404(nf.list).length : null;
    const rules = allRules(getSite()), { loops, chains } = analyseChains(rules), orph = findOrphans(live.map((r) => r.it)).filter((it) => it.kind === "post"), worst = [...live].sort((a, b) => a.res.score.seo - b.res.score.seo).slice(0, 10);
    const stat = (v, l, href, warn) => `<a class="card stat${warn ? " warn" : ""}" href="${href}"><strong>${v}</strong><span>${l}</span></a>`;
    return page(ctx, "", `<div class="kpis">${stat(`${avg("seo")}<small>/100</small>`, "Note SEO moyenne", "/admin/seo/contenus", avg("seo") < 60)}${stat(`${avg("read")}<small>/100</small>`, "Lisibilité moyenne", "/admin/seo/contenus", false)}${stat(`${avg("geo")}<small>/100</small>`, "Visibilité IA moyenne", "/admin/seo/geo", false)}${stat(noDesc, "Sans méta description", "/admin/seo/contenus", noDesc > 0)}${stat(noKw, "Sans requête principale", "/admin/seo/contenus", false)}${stat(dupT, "Titres en double", "/admin/seo/contenus", dupT > 0)}${stat(rules.length, "Redirections", "/admin/seo/redirections", loops.length > 0)}${stat(noidx, "Contenus en noindex", "/admin/seo/contenus", false)}${nfTodo === null ? "" : stat(nfTodo, "404 à traiter (30 j)", "/admin/seo/404", nfTodo > 0)}</div>
${loops.length ? `<p class="flash err" role="alert">${loops.length} boucle(s) de redirection détectée(s) : <a href="/admin/seo/redirections">corrigez-les</a>.</p>` : ""}${chains.length ? `<p class="flash" role="status">${chains.length} chaîne(s) de redirection (A → B → C) : chaque étape coûte un aller-retour, <a href="/admin/seo/redirections">raccourcissez-les</a>.</p>` : ""}
<div class="card"><h2>À améliorer en priorité</h2>${worst.length ? `<table class="tbl wide"><thead><tr><th>Contenu</th><th>Notes</th><th>Premier point à corriger</th></tr></thead><tbody>${worst.map(({ it, res }) => { const bad = res.checks.find((c) => c.level === "bad") || res.checks.find((c) => c.level === "ok"); return `<tr><td data-l="Contenu"><a href="/admin/${it.kind}s/${esc(it.slug)}">${esc(it.title)}</a></td><td data-l="Notes">${pill("SEO", res.score.seo, res.level.seo)} ${pill("Lisibilité", res.score.read, res.level.read)} ${pill("IA", res.score.geo, res.level.geo)}</td><td data-l="Point">${bad ? esc(bad.text) : "—"}</td></tr>`; }).join("")}</tbody></table>` : `<p class="muted">Aucun contenu publié.</p>`}</div>
${orph.length ? `<div class="card"><h2>Contenus orphelins (${orph.length})</h2><p class="muted">Aucun autre contenu ne renvoie vers eux : les moteurs et les lecteurs les découvrent mal. Ajoutez un lien depuis un article proche.</p><ul class="stack">${orph.slice(0, 10).map((it) => `<li><a href="/admin/${it.kind}s/${esc(it.slug)}">${esc(it.title)}</a> <small class="muted">/${esc(it.slug)}/</small></li>`).join("")}</ul></div>` : ""}
<div class="card"><h2>Fichiers pour les moteurs</h2><ul class="stack">${[["sitemap.xml", "Plan du site"], ["robots.txt", "Règles des robots"], ["llms.txt", "Index pour les IA"], ["llms-full.txt", "Contenu complet pour les IA"]].map(([f, l]) => `<li>${DIST(f) ? `<a href="/${f}" target="_blank" rel="noopener">${f}</a> <span class="pill ok">présent</span>` : `<code>${f}</code> <span class="pill warn">absent</span>`} <span class="muted">— ${l}</span></li>`).join("")}</ul></div>`, x);
  };

  const contents = (ctx, q, x) => {
    const { cfg, site, rows } = inventory(), needle = oneLine(q, 80).toLowerCase(), list = rows.filter(({ it }) => !needle || `${it.title} ${it.slug} ${it.seo.keyword}`.toLowerCase().includes(needle)).slice(0, 100);
    return page(ctx, "contenus", `<div class="card"><form method="get" action="/admin/seo/contenus" class="row grow" role="search"><input type="search" name="q" maxlength="80" value="${esc(q)}" placeholder="Rechercher (titre, adresse, requête)" aria-label="Rechercher"><button class="btn ghost">Filtrer</button></form>
<p class="muted">Modifiez les titres SEO, méta descriptions et requêtes principales de tous vos contenus d'un coup. Les champs vides utilisent les valeurs automatiques. ${rows.length > list.length ? `${list.length} sur ${rows.length} contenus affichés : affinez la recherche.` : ""}</p></div>
${form(ctx, "contenus", `<table class="tbl wide"><thead><tr><th>Contenu</th><th>Titre SEO</th><th>Méta description</th><th>Requête</th><th>Notes</th></tr></thead><tbody>${list.map(({ it, res }) => `<tr><td data-l="Contenu"><a href="/admin/${it.kind}s/${esc(it.slug)}">${esc(it.title)}</a><br><small class="muted">/${esc(it.slug)}/ · ${state(it)}</small></td>
<td data-l="Titre SEO"><input name="t__${esc(it.slug)}" maxlength="120" value="${esc(it.seo.title)}" placeholder="${esc(seoTitle({ ...it, seo: {} }, cfg, site.title))}" aria-label="Titre SEO de ${esc(it.title)}"></td>
<td data-l="Méta description"><textarea name="d__${esc(it.slug)}" rows="2" maxlength="300" placeholder="${esc((it.description || it.excerpt).slice(0, 160))}" aria-label="Méta description de ${esc(it.title)}">${esc(it.seo.description)}</textarea></td>
<td data-l="Requête"><input name="k__${esc(it.slug)}" maxlength="80" value="${esc(it.seo.keyword)}" aria-label="Requête principale de ${esc(it.title)}"></td>
<td data-l="Notes">${pill("SEO", res.score.seo, res.level.seo)}<br>${pill("Lisibilité", res.score.read, res.level.read)}<br>${pill("IA", res.score.geo, res.level.geo)}</td></tr>`).join("") || `<tr><td colspan="5" class="muted">Aucun contenu.</td></tr>`}</tbody></table><p><button class="btn">Enregistrer les modifications</button></p>`, "stack")}`, x);
  };

  // ---------- Moniteur 404 : lit data/stats.json (journal nginx agrégé par scripts/stats.mjs) ----------
  const readStats = () => { try { return JSON.parse(readFileSync(join(DATA, "stats.json"), "utf8")); } catch { return null; } };
  const nf404 = (days = 30) => { const st = readStats(); return { st, list: st ? monitor404(st, { rules: allRules(getSite()), existing: [...existingPaths()], ignored: getIgnored404(), days }) : [] }; };
  const open404 = (list) => list.filter((x) => !x.probe && !x.ignored && !x.rule);
  const notFound = (ctx, q, x) => {
    const days = [7, 30, 90].includes(Number(q.get("d"))) ? Number(q.get("d")) : 30, showProbes = q.get("probes") === "1", { st, list } = nf404(days);
    const todo = open404(list), done = list.filter((r) => !r.probe && !r.ignored && r.rule), probes = list.filter((r) => r.probe && !r.ignored), ign = list.filter((r) => r.ignored);
    const row = (r) => `<tr><td data-l="Adresse"><code>${esc(r.path)}</code></td><td data-l="Visites">${r.hits}</td><td data-l="Dernière">${esc(r.last)}</td><td data-l="Action">${r.rule ? `<span class="pill ok">${r.rule.code}</span> ${r.rule.to ? `<code>${esc(r.rule.to)}</code>` : "supprimée"}` : r.probe ? '<span class="pill">sonde de robot</span>' : `<div class="row">${r.suggestion ? form(ctx, "404/redirect", `<input type="hidden" name="from" value="${esc(r.path)}"><input type="hidden" name="to" value="${esc(r.suggestion.path)}"><input type="hidden" name="code" value="301"><button class="btn sm" title="Redirection 301">Rediriger vers ${esc(r.suggestion.path)}</button>`, "inl") : ""}${form(ctx, "404/redirect", `<input type="hidden" name="from" value="${esc(r.path)}"><input type="hidden" name="code" value="410"><button class="btn ghost sm" title="Le contenu n'existe plus">Supprimée (410)</button>`, "inl")}${form(ctx, "404/ignore", `<input type="hidden" name="path" value="${esc(r.path)}"><button class="btn ghost sm">Ignorer</button>`, "inl")}</div>`}</td></tr>`;
    const table = (rows) => `<table class="tbl wide"><thead><tr><th>Adresse introuvable</th><th>Visites</th><th>Dernière</th><th>Action</th></tr></thead><tbody>${rows.slice(0, 100).map(row).join("")}</tbody></table>`;
    const periods = [7, 30, 90].map((n) => `<a class="btn ${n === days ? "" : "ghost"} sm" href="/admin/seo/404?d=${n}"${n === days ? ' aria-current="page"' : ""}>${n} jours</a>`).join(" ");
    return page(ctx, "404", st ? `<div class="card tight"><h2>Erreurs 404</h2><p class="muted">Adresses demandées par vos lecteurs ou par les moteurs de recherche et qui n'existent pas, relevées dans le journal du serveur (sans adresse IP). Une 404 qui revient, c'est du trafic et du référencement perdus : redirigez-la vers la bonne page.</p><p class="row">${periods}<span class="muted">Données au ${esc(String(st.updated || "").slice(0, 10) || "—")}</span></p></div>
<div class="card"><h2>À traiter (${todo.length})</h2>${todo.length ? table(todo) : '<p class="muted">Aucune adresse cassée à traiter sur cette période.</p>'}</div>
${done.length ? `<div class="card"><h2>Déjà redirigées (${done.length})</h2>${table(done)}</div>` : ""}
<div class="card"><h2>Sondes de robots (${probes.length})</h2><p class="muted">Adresses typiques des robots qui cherchent des failles (<code>wp-login.php</code>, <code>.env</code>…). Inutile de les rediriger : le pare-feu s'en charge.</p>${probes.length ? (showProbes ? `${table(probes)}<p><a href="/admin/seo/404?d=${days}">Masquer</a></p>` : `<p><a href="/admin/seo/404?d=${days}&amp;probes=1">Afficher les ${probes.length} sonde(s)</a></p>`) : ""}</div>
${ign.length ? `<div class="card"><h2>Ignorées (${ign.length})</h2><ul class="stack">${ign.slice(0, 100).map((r) => `<li><code>${esc(r.path)}</code> ${form(ctx, "404/restore", `<input type="hidden" name="path" value="${esc(r.path)}"><button class="btn ghost sm">Remettre dans la liste</button>`, "inl")}</li>`).join("")}</ul></div>` : ""}`
      : `<div class="card"><h2>Erreurs 404</h2><p>Aucune donnée pour le moment.</p><p class="muted">Le moniteur lit les statistiques agrégées depuis le journal nginx (<code>data/stats.json</code>, produit par <code>scripts/stats.mjs</code>). Elles apparaissent après le premier passage de <code>md-cms-stats.timer</code>, sur un serveur dédié. Sur un hébergement mutualisé ou en essai local, le journal du serveur web n'est pas accessible : ce moniteur n'est alors pas disponible.</p></div>`, x);
  };

  // Où mène une adresse ? (test de redirection)
  const follow = (rules, from) => {
    const hops = []; let cur = normFrom(from);
    for (let i = 0; i < 10; i++) {
      const r = rules.find((x) => (x.kind === "exact" && (x.from === cur || x.from === `${cur}/` || x.from.replace(/\/$/, "") === cur.replace(/\/$/, ""))) || (x.kind === "prefix" && cur.startsWith(x.from)));
      if (!r) break;
      hops.push({ from: cur, code: r.code, to: r.to });
      if (r.code === 410 || !r.to.startsWith("/")) break;
      if (hops.some((h) => h.from === r.to)) { hops.push({ from: r.to, loop: true }); break; }
      cur = r.to;
    }
    return hops;
  };
  const applyState = () => {
    const conf = join(DATA, "seo", "redirects-server.conf"), st = join(DATA, "seo", "apply-status.json"); let status = null, sha = "";
    try { status = JSON.parse(readFileSync(st, "utf8")); } catch { /* assistant non installé */ }
    try { sha = createHash("sha256").update(readFileSync(conf)).digest("hex").slice(0, 16); } catch { /* pas encore généré */ }
    return { status, sha, hosting: hostingOf(edgeConfig(ROOT), ROOT) };
  };
  const redirections = (ctx, q, x) => {
    const rules = allRules(getSite()), { loops, chains } = analyseChains(rules), a = applyState(), legacy = rules.filter((r) => r.source !== "seo"), test = q.get("test") ? follow(rules, q.get("test")) : null;
    const status = a.hosting === "shared" ? `<span class="pill ok">Hébergement mutualisé</span> Les redirections sont écrites dans le fichier <code>.htaccess</code> du site à chaque publication, avec leur vrai code HTTP.`
      : !a.status ? `<span class="pill warn">Assistant non installé</span> Les pages de redirection (meta refresh) fonctionnent, mais pas encore les vrais codes HTTP : installez <code>blog-redirects-apply</code> (voir <code>docs/SEO.md</code>).`
        : a.status.ok === false ? `<span class="pill warn">Erreur</span> ${esc(a.status.msg)}` : a.status.sha === a.sha ? `<span class="pill ok">Appliqué</span> nginx répond avec les vrais codes HTTP (${new Date(a.status.ts).toLocaleString("fr-FR")}).` : `<span class="pill warn">En attente</span> Application par nginx en cours…`;
    return page(ctx, "redirections", `<div class="card tight"><h2>État</h2><p>${status}</p><p class="muted">${rules.length} règle(s). Une redirection 301 transmet le référencement de l'ancienne adresse à la nouvelle ; 410 indique qu'un contenu est supprimé pour de bon.</p>
${loops.length ? `<p class="flash err" role="alert"><strong>Boucle :</strong> ${loops.slice(0, 3).map((l) => esc(l.join(" → "))).join(" ; ")}</p>` : ""}${chains.length ? `<p class="flash">Chaînes à raccourcir : ${chains.slice(0, 3).map((l) => esc(l.join(" → "))).join(" ; ")}</p>` : ""}</div>
<div class="card"><h2>Ajouter une redirection</h2>${form(ctx, "redirections/add", `<div class="grid2">${V.field("Ancienne adresse", `<input name="from" required maxlength="200" placeholder="/2021/05/ancien-article/" autocomplete="off">`)}${V.field("Nouvelle adresse (vide pour 410)", `<input name="to" maxlength="300" placeholder="/nouvel-article/ ou https://…" autocomplete="off">`)}</div>
<div class="grid2">${V.field("Code", sel("code", 301, Object.entries(CODES)))}${V.field("Portée", sel("kind", "exact", [["exact", "Cette adresse seulement"], ["prefix", "Tout ce qui commence ainsi (ex. /ancien-dossier/)"]]))}</div>${V.field("Note (facultatif)", `<input name="note" maxlength="120">`)}<p><button class="btn">Ajouter</button></p>`)}</div>
<div class="card"><h2>Tester une adresse</h2><form method="get" action="/admin/seo/redirections" class="row"><input name="test" maxlength="200" value="${esc(q.get("test") || "")}" placeholder="/ancienne-adresse/" aria-label="Adresse à tester"><button class="btn ghost">Tester</button></form>
${test ? (test.length ? `<ul class="stack">${test.map((h) => (h.loop ? `<li><span class="pill bad">boucle</span> retour sur <code>${esc(h.from)}</code></li>` : `<li><code>${esc(h.from)}</code> → <span class="pill ok">${h.code}</span> ${h.to ? `<code>${esc(h.to)}</code>` : "supprimée"}</li>`)).join("")}</ul>` : `<p class="muted">Aucune redirection ne s'applique à cette adresse.</p>`) : ""}</div>
<div class="card"><h2>Redirections (${rules.length})</h2>${rules.length ? `<table class="tbl wide"><thead><tr><th>De</th><th>Vers</th><th>Code</th><th>Origine</th><th></th></tr></thead><tbody>${rules.slice(0, 500).map((r) => `<tr><td data-l="De"><code>${esc(r.from)}</code>${r.kind === "prefix" ? ' <span class="pill">préfixe</span>' : ""}${r.note ? `<br><small class="muted">${esc(r.note)}</small>` : ""}</td><td data-l="Vers">${r.code === 410 ? '<span class="muted">supprimée</span>' : `<code>${esc(r.to)}</code>`}</td><td data-l="Code"><span class="pill ${r.code === 301 || r.code === 308 ? "ok" : "warn"}">${r.code}</span></td><td data-l="Origine">${{ seo: "Plugin", reglages: "Réglages", wordpress: "WordPress" }[r.source]}</td><td>${r.source === "seo" ? form(ctx, "redirections/delete", `<input type="hidden" name="from" value="${esc(r.from)}"><input type="hidden" name="kind" value="${r.kind}"><button class="btn bad sm">Supprimer</button>`, "inl", "Supprimer cette redirection ?") : ""}</td></tr>`).join("")}</tbody></table>${rules.length > 500 ? `<p class="muted">500 premières règles affichées sur ${rules.length}.</p>` : ""}` : `<p class="muted">Aucune redirection.</p>`}
${legacy.length ? `<p class="muted">${legacy.length} règle(s) viennent de Réglages ou de l'import WordPress : elles s'appliquent déjà. Reprenez-les ici pour pouvoir les modifier ou les supprimer.</p>${form(ctx, "redirections/adopt", `<button class="btn ghost sm">Reprendre ces ${legacy.length} règle(s) dans le plugin</button>`, "inl")}` : ""}</div>
<div class="card"><h2>Import et export</h2><p class="muted">Format CSV : <code>ancienne,nouvelle,code,portée,note</code> (code et suivants facultatifs ; portée : <code>exact</code> ou <code>prefix</code>). Une ligne d'en-tête est ignorée.</p>
${form(ctx, "redirections/import", `<textarea name="csv" rows="6" maxlength="400000" placeholder="/ancien/,/nouveau/,301" aria-label="Redirections au format CSV"></textarea><p class="row"><button class="btn">Importer</button><a class="btn ghost" href="/admin/seo/redirections/export" download>Exporter (.csv)</a></p>`)}</div>`, x);
  };

  const settings = (ctx, x) => {
    const c = getSeo(), site = getSite(), mediaNames = Object.keys(getMediaMeta()).filter((n) => /\.webp$/.test(n) && !/-\d+\.webp$/.test(n)).slice(0, 300);
    return page(ctx, "reglages", `${form(ctx, "settings", `<input type="hidden" name="section" value="general">
<div class="card"><h2>Titres</h2><div class="grid2">${V.field("Modèle de titre", `<input name="titleTemplate" maxlength="120" value="${esc(c.titleTemplate)}" required>`, "Variables : %title% (obligatoire) %site% %sep%. Ex. « %title% %sep% %site% ».")}${V.field("Séparateur", sel("sep", c.sep, ["—", "–", "-", "|", "·", "•", "»", ":"].map((v) => [v, v])))}</div>
${V.field("Titre de l'accueil", `<input name="homeTitle" maxlength="120" value="${esc(c.homeTitle)}" placeholder="${esc(site.title)}">`)}${V.field("Description de l'accueil", `<textarea name="homeDescription" rows="2" maxlength="300" placeholder="${esc(site.description)}">${esc(c.homeDescription)}</textarea>`, "120 à 160 caractères conseillés.")}</div>
<div class="card"><h2>Indexation</h2><p class="muted">Les pages exclues passent en <code>noindex,follow</code> et quittent le plan du site. Les pages de résultats de recherche sont toujours exclues.</p>${chk("noindex_tags", c.noindex.tags, "Ne pas indexer les pages de tags", "Utile quand beaucoup de tags n'ont que 1 ou 2 articles (contenu mince).")}${chk("noindex_archives", c.noindex.archives, "Ne pas indexer les archives")}${chk("noindex_series", c.noindex.series, "Ne pas indexer les pages de séries")}</div>
<div class="card"><h2>Réseaux sociaux et balisage</h2><div class="grid2">${V.field("Compte X / Twitter du site", `<input name="twitter" maxlength="16" value="${esc(c.social.twitter)}" placeholder="@moncompte">`)}${V.field("Image de partage par défaut", `<input name="socialImage" list="seo-imgs" maxlength="100" value="${esc(c.social.image)}" placeholder="Vide = image du site"><datalist id="seo-imgs">${mediaNames.map((n) => `<option value="${esc(n)}">`).join("")}</datalist>`)}</div>
${V.field("Profils du site sur les réseaux (un par ligne)", `<textarea name="profiles" rows="3" maxlength="900" placeholder="https://github.com/moncompte&#10;https://www.linkedin.com/in/moncompte">${esc(c.social.profiles.join("\n"))}</textarea>`, "Ajoutés au balisage (sameAs) : Google relie ainsi votre site à vos comptes. Adresses https:// uniquement, 8 au maximum.")}
${V.field("Type de balisage des articles", sel("defaultType", c.schema.defaultType, Object.entries(SCHEMA_TYPES)))}${chk("faq", c.schema.faq, "Ajouter le balisage FAQPage", "Quand un article contient au moins 2 sous-titres en question (« Comment… ? ») suivis d'une réponse. Google n'affiche plus ces encarts que pour certains sites, mais les moteurs IA s'en servent.")}</div>
<div class="card"><h2>Vérification des moteurs de recherche</h2><p class="muted">Collez le code de vérification (ou la balise entière) donné par chaque outil : la balise correspondante est ajoutée à toutes les pages.</p><div class="grid2">${V.field("Google Search Console", `<input name="vGoogle" maxlength="200" value="${esc(c.verify.google)}" autocomplete="off">`)}${V.field("Bing Webmaster Tools", `<input name="vBing" maxlength="200" value="${esc(c.verify.bing)}" autocomplete="off">`)}${V.field("Yandex Webmaster", `<input name="vYandex" maxlength="200" value="${esc(c.verify.yandex)}" autocomplete="off">`)}${V.field("Pinterest", `<input name="vPinterest" maxlength="200" value="${esc(c.verify.pinterest)}" autocomplete="off">`)}</div></div><p><button class="btn">Enregistrer</button></p>`)}${indexNowCard(ctx)}`, x);
  };

  // IndexNow : signale à Bing, Yandex… les pages nouvelles, modifiées ou supprimées (voir lib/indexnow.mjs)
  const indexNowCard = (ctx) => {
    const c = getSeo(), site = getSite(), https = String(site.url).startsWith("https://"), envOff = process.env.INDEXNOW === "0", key = IN.getKey(DATA, false), st = IN.status(DATA), tracked = Object.keys(IN.readState(DATA)?.urls || {}).length;
    const live = c.indexnow.enabled && https && !envOff;
    const state = envOff ? '<span class="pill warn">Coupé par INDEXNOW=0</span> La variable <code>INDEXNOW=0</code> du fichier <code>.env</code> désactive IndexNow quel que soit ce réglage.' : !https ? '<span class="pill warn">Site en http</span> IndexNow demande une adresse en <code>https://</code> : renseignez-la dans Réglages → Général.' : c.indexnow.enabled ? '<span class="pill ok">Actif</span>' : '<span class="pill warn">Désactivé</span>';
    const last = !st ? (tracked ? '<p class="muted">Aucun envoi pour le moment : les pages existantes sont mémorisées, seules les prochaines modifications seront signalées.</p>' : '<p class="muted">Aucun envoi pour le moment.</p>') : st.ok ? `<p>Dernier envoi : <strong>${esc(new Date(st.at).toLocaleString("fr-FR"))}</strong> — ${st.sent} adresse(s) acceptée(s).</p>` : `<p class="flash err" role="alert">Dernier envoi échoué (${esc(new Date(st.at).toLocaleString("fr-FR"))}) : ${st.code ? `réponse ${st.code}` : esc(st.error || "erreur réseau")}. ${st.sent ? `${st.sent} adresse(s) étaient déjà passées. ` : ""}Les adresses restantes seront retentées automatiquement.</p>`;
    const act = (action, label, cls = "btn ghost sm", confirm = "", extra = "") => form(ctx, `indexnow/${action}`, `${extra}<button class="${cls}">${label}</button>`, "inl", confirm);
    return `<div class="card"><h2>Indexation instantanée (IndexNow)</h2><p class="muted">À chaque publication, le site prévient Bing, Yandex, Seznam et Naver des pages nouvelles, modifiées ou supprimées, au lieu d'attendre leur prochain passage. <strong>Google n'utilise pas IndexNow</strong> ; pour lui, le plan du site et la Search Console restent la voie. Seules des adresses publiques du plan du site sont envoyées (jamais un brouillon ni un contenu en noindex) : l'adresse du site et la liste de ces pages sont transmises à <code>api.indexnow.org</code>.</p>
<p>${state}</p>
${form(ctx, "settings", `<input type="hidden" name="section" value="indexnow">${chk("indexnow", c.indexnow.enabled, "Signaler mes pages à IndexNow", "Décoché : plus aucun envoi, et le fichier clé n'est plus publié.")}<p><button class="btn">Enregistrer</button></p>`)}
${key ? `<p class="muted">Clé : <code>${esc(key)}</code> — fichier public : <code>${esc(site.url)}/${esc(key)}.txt</code> ${DIST(`${key}.txt`) ? '<span class="pill ok">publié</span>' : '<span class="pill warn">pas encore publié</span>'}</p>` : ""}
${last}${tracked ? `<p class="muted">${tracked} adresse(s) suivie(s).</p>` : ""}
${live ? `<p class="row">${act("send", "Envoyer les modifications maintenant", "btn sm", "", '<input type="hidden" name="mode" value="changes">')}${act("send", "Tout renvoyer", "btn ghost sm", "Renvoyer toutes les adresses du plan du site à IndexNow ? À faire après une refonte, pas à chaque publication.", '<input type="hidden" name="mode" value="all">')}${act("check", "Vérifier le fichier clé")}${act("key", "Nouvelle clé", "btn ghost sm", "Créer une nouvelle clé ? L'ancienne ne sera plus publiée ; les moteurs la reprendront au prochain envoi.")}</p>` : ""}</div>`;
  };

  const geo = (ctx, x) => {
    const c = getSeo(), { rows } = inventory(), live = rows.filter((r) => !r.it.draft && !r.it.scheduled);
    const tips = [["geo-intro", "Une réponse directe en début de texte"], ["geo-questions", "Des sous-titres en forme de question"], ["geo-structure", "Des listes ou tableaux"], ["geo-sources", "Des sources citées"], ["geo-fresh", "Un contenu récent ou mis à jour"], ["geo-desc", "Une description écrite à la main"]];
    return page(ctx, "geo", `${form(ctx, "settings", `<input type="hidden" name="section" value="geo">
<div class="card"><h2>Fichiers pour les assistants IA</h2><p class="muted">Les moteurs de réponse (ChatGPT, Claude, Perplexity, Gemini…) lisent votre site comme un humain, mais ces fichiers leur donnent un chemin direct vers le texte propre.</p>
${chk("llmsTxt", c.geo.llmsTxt, "Publier /llms.txt", "Un index de vos articles, avec leur description, destiné aux modèles de langage.")}${chk("llmsFull", c.geo.llmsFull, "Publier /llms-full.txt", "Le texte complet de tous les contenus en un seul fichier.")}${chk("markdown", c.geo.markdown, "Publier une version Markdown de chaque contenu (/mon-article/index.md)", "Texte débarrassé de la mise en page, annoncé dans l'en-tête de chaque page.")}
${V.field("Présentation ajoutée en tête de llms.txt", `<textarea name="intro" rows="3" maxlength="600" placeholder="Ex. Blog technique d'un ingénieur sécurité. Sujets : sauvegarde, chiffrement, Linux.">${esc(c.geo.intro)}</textarea>`, "Qui êtes-vous, de quoi parle le site : quelques phrases.")}</div>
<div class="card"><h2>Robots d'IA (robots.txt)</h2><p class="muted">Par défaut, le robots.txt suit le <a href="/admin/waf">pare-feu</a> : un robot que vous y bloquez est aussi refusé ici. Vous pouvez forcer un choix ; « Bloquer » interdit l'exploration dans le robots.txt (les robots sérieux le respectent, le pare-feu reste nécessaire pour les autres).</p>
<table class="tbl"><thead><tr><th>Robot</th><th>Politique</th></tr></thead><tbody>${AI_BOTS.map((b) => `<tr><td><code>${esc(b)}</code></td><td>${sel(`bot__${b}`, c.geo.bots[b] || "", [["", "Suivre le pare-feu"], ["allow", "Autoriser"], ["block", "Bloquer"]])}</td></tr>`).join("")}</tbody></table></div>
<div class="card"><h2>robots.txt supplémentaire</h2>${V.field("Règles ajoutées au groupe « tous les robots »", `<textarea name="robotsExtra" rows="4" maxlength="3000" placeholder="Disallow: /brouillons/">${esc(c.robotsExtra)}</textarea>`, "Une règle par ligne : Disallow:, Allow: ou Crawl-delay:. Toute autre ligne est ignorée.")}</div><p><button class="btn">Enregistrer</button></p>`)}
<div class="card"><h2>Votre visibilité auprès des IA</h2><p class="muted">Pourcentage de contenus publiés qui respectent chaque bonne pratique.</p><ul class="stack">${tips.map(([id, l]) => { const ok = live.filter((r) => r.res.checks.some((x) => x.id === id && x.level === "good")).length, pct = live.length ? Math.round((ok * 100) / live.length) : 0; return `<li><span class="pill ${pct >= 75 ? "ok" : pct >= 40 ? "warn" : "bad"}">${pct} %</span> ${l}</li>`; }).join("")}</ul></div>`, x);
  };

  // ---------- Routeur ----------
  const adoptLegacy = () => {
    const rules = getRules(), have = new Set(rules.map((r) => `${r.kind}:${r.from}`)), add = allRules(getSite()).filter((r) => r.source !== "seo" && !have.has(`${r.kind}:${r.from}`)).map(({ source, ...r }) => r);
    saveRules([...rules, ...add]);
    const f = join(ROOT, "config", "redirects.json");   // les règles WordPress reprises quittent l'ancien fichier (elles ne sont plus en double)
    try { const wp = JSON.parse(readFileSync(f, "utf8")); for (const r of add) delete wp[r.from]; writeFileSync(`${f}.tmp`, JSON.stringify(wp, null, 1)); renameSync(`${f}.tmp`, f); } catch { /* pas d'import WordPress */ }
    return add.length;
  };
  async function handle(req, res, path) {
    const s = await gate(req, res); if (!s) return;
    if (!isActive(SEO_ID)) return send(res, 404, V.simplePage("Plugin désactivé", "SEO & GEO est un plugin livré avec MD-CMS. Activez-le dans Extensions.", ["/admin/extensions", "Extensions"]));
    const sub = path.replace(/^\/admin\/seo\/?/, "").replace(/\/$/, "");
    if (sub === "analyse" && req.method === "POST") return analyseApi(req, res, s);
    if (s.user.role !== "admin") return send(res, 403, V.simplePage("Accès refusé", "La gestion du référencement est réservée à l'administrateur.", ["/admin/dashboard", "Retour"]));
    const ctx = await ctxOf(s), q = new URL(req.url, "http://x").searchParams, x = { ok: MSG[q.get("m")] || "", err: q.get("e") ? String(q.get("e")).slice(0, 220) : "" };
    if (req.method === "GET") {
      if (sub === "") return send(res, 200, dashboard(ctx, x));
      if (sub === "contenus") return send(res, 200, contents(ctx, q.get("q") || "", x));
      if (sub === "redirections") return send(res, 200, redirections(ctx, q, x));
      if (sub === "404") return send(res, 200, notFound(ctx, q, x));
      if (sub === "redirections/export") { const body = toCsv(allRules(getSite())); res.writeHead(200, { "content-type": "text/csv; charset=utf-8", "content-disposition": 'attachment; filename="redirections.csv"', "cache-control": "no-store", "x-content-type-options": "nosniff", "content-length": Buffer.byteLength(body) }); return res.end(body); }
      if (sub === "reglages") return send(res, 200, settings(ctx, x));
      if (sub === "geo") return send(res, 200, geo(ctx, x));
      return redirect(res, "/admin/seo");
    }
    if (req.method !== "POST") return redirect(res, "/admin/seo");
    const f = Object.fromEntries(new URLSearchParams((await readBody(req, 600_000)).toString("utf8")).entries());
    if (!csrfOk(req, s, f)) return badCsrf(res, "/admin/seo");
    const back = (to, m) => redirect(res, `/admin/seo/${to}?m=${m}`), fail = (to, e) => redirect(res, `/admin/seo/${to}?e=${encodeURIComponent(String(e.message || e).slice(0, 200))}`);
    try {
      if (sub === "contenus") {
        let changed = 0;
        for (const it of everything()) {
          if (!(`t__${it.slug}` in f)) continue;
          const next = cleanSeo({ seo: { ...it.seo, title: f[`t__${it.slug}`], description: f[`d__${it.slug}`], keyword: f[`k__${it.slug}`] } }), cur = it.seo;
          if (next.title !== cur.title || next.description !== cur.description || next.keyword !== cur.keyword) { saveSeoFields(it.kind, it.slug, next); changed++; }
        }
        await audit(s.user.id, "seo_rows", req, `${changed} contenu(s)`); if (changed) await rebuild();
        return back("contenus", "rows");
      }
      if (sub === "redirections/add") {
        const rule = checkRule(f, { existing: existingPaths() }), cur = getRules().filter((r) => !(r.from === rule.from && r.kind === rule.kind)), next = [...cur, rule], { loops } = analyseChains(next);
        if (loops.some((l) => l.includes(rule.from))) throw new Error(`Cette règle crée une boucle : ${loops.find((l) => l.includes(rule.from)).join(" → ")}`);
        saveRules(next); await audit(s.user.id, "seo_redirect_add", req, `${rule.from} -> ${rule.to || "410"} (${rule.code})`); await rebuild(); return back("redirections", "add");
      }
      if (sub === "404/redirect") {
        const rule = checkRule({ from: f.from, to: f.to, code: f.code === "410" ? 410 : 301, note: "Moniteur 404" }, { existing: existingPaths() }), next = [...getRules().filter((r) => !(r.from === rule.from && r.kind === rule.kind)), rule], { loops } = analyseChains(next);
        if (loops.some((l) => l.includes(rule.from))) throw new Error(`Cette règle crée une boucle : ${loops.find((l) => l.includes(rule.from)).join(" → ")}`);
        saveRules(next); await audit(s.user.id, "seo_404_redirect", req, `${rule.from} -> ${rule.to || "410"} (${rule.code})`); await rebuild(); return back("404", "nf");
      }
      if (sub === "404/ignore" || sub === "404/restore") {
        const path = oneLine(f.path, 120), cur = getIgnored404();
        saveIgnored404(sub === "404/ignore" ? [...cur, path] : cur.filter((x) => x !== path)); await audit(s.user.id, sub === "404/ignore" ? "seo_404_ignore" : "seo_404_restore", req, path); return back("404", sub === "404/ignore" ? "nfign" : "nfres");
      }
      if (sub === "redirections/delete") {
        const from = String(f.from || ""), kind = f.kind === "prefix" ? "prefix" : "exact";
        saveRules(getRules().filter((r) => !(r.from === from && r.kind === kind))); await audit(s.user.id, "seo_redirect_del", req, from); await rebuild(); return back("redirections", "del");
      }
      if (sub === "redirections/adopt") { const n = adoptLegacy(); await audit(s.user.id, "seo_redirect_adopt", req, String(n)); await rebuild(); return back("redirections", "adopt"); }
      if (sub === "redirections/import") {
        const rows = parseCsv(f.csv || "").slice(0, 5000), existing = existingPaths(), cur = getRules(), map = new Map(cur.map((r) => [`${r.kind}:${r.from}`, r])), errors = []; let added = 0;
        rows.forEach((c, i) => {
          if (i === 0 && /^(from|ancienne|origine)/i.test(c[0] || "")) return;
          try { const r = checkRule({ from: c[0], to: c[1], code: c[2] || 301, kind: c[3] === "prefix" ? "prefix" : "exact", note: c[4] }, { existing }); map.set(`${r.kind}:${r.from}`, r); added++; } catch (e) { if (errors.length < 3) errors.push(`ligne ${i + 1} : ${e.message}`); }
        });
        const next = [...map.values()], { loops } = analyseChains(next);
        if (loops.length) throw new Error(`Import refusé : boucle ${loops[0].join(" → ")}`);
        if (!added) throw new Error(errors[0] || "Aucune ligne valide.");
        saveRules(next); await audit(s.user.id, "seo_redirect_import", req, `${added} règle(s)`); await rebuild();
        return errors.length ? redirect(res, `/admin/seo/redirections?m=imp&e=${encodeURIComponent(`${added} importée(s). Ignorées : ${errors.join(" ; ")}`.slice(0, 200))}`) : back("redirections", "imp");
      }
      if (sub === "settings" && f.section === "indexnow") {
        const on = f.indexnow === "1"; saveSeo({ ...getSeo(), indexnow: { enabled: on } }); if (on) IN.getKey(DATA);
        await audit(s.user.id, "seo_indexnow", req, on ? "on" : "off"); await rebuild(); return back("reglages", "inset");
      }
      if (sub === "indexnow/send") {
        if (process.env.INDEXNOW === "0") throw new Error("IndexNow est coupé par INDEXNOW=0 dans le fichier .env.");
        if (!getSeo().indexnow.enabled) throw new Error("Activez d'abord IndexNow.");
        const r = await IN.submit({ siteUrl: getSite().url, dist: join(ROOT, "dist"), dir: DATA, mode: f.mode === "all" ? "all" : "changes" });
        await audit(s.user.id, "seo_indexnow_send", req, `${f.mode === "all" ? "tout" : "modifications"} : ${r.sent} adresse(s)${r.ok ? "" : ` (${r.reason})`}`);
        if (r.reason === "https") throw new Error("IndexNow demande un site en https:// : corrigez l'adresse du site dans Réglages → Général.");
        if (r.reason === "sitemap") throw new Error("Plan du site introuvable : republiez d'abord le site.");
        if (r.reason === "busy") throw new Error("Un envoi est déjà en cours, réessayez dans un instant.");
        if (r.reason === "failed") throw new Error(`IndexNow a refusé l'envoi (${r.code ? `réponse ${r.code}` : r.error || "erreur réseau"}). ${r.sent} adresse(s) étaient déjà passées.`);
        return back("reglages", r.sent ? "insent" : "innone");
      }
      if (sub === "indexnow/key") { IN.newKey(DATA); await audit(s.user.id, "seo_indexnow_key", req); await rebuild(); return back("reglages", "inkey"); }
      if (sub === "indexnow/check") { const r = await IN.checkKey({ siteUrl: getSite().url, dir: DATA }); if (!r.ok) throw new Error(r.error); return back("reglages", "incheck"); }
      if (sub === "settings") {
        const c = getSeo(), geoSection = f.section === "geo";
        const next = geoSection
          ? { ...c, geo: { llmsTxt: f.llmsTxt === "1", llmsFull: f.llmsFull === "1", markdown: f.markdown === "1", intro: f.intro, bots: Object.fromEntries(AI_BOTS.map((b) => [b, f[`bot__${b}`]]).filter(([, v]) => v === "allow" || v === "block")) }, robotsExtra: f.robotsExtra }
          : { ...c, titleTemplate: f.titleTemplate, sep: f.sep, homeTitle: f.homeTitle, homeDescription: f.homeDescription, noindex: { ...c.noindex, tags: f.noindex_tags === "1", archives: f.noindex_archives === "1", series: f.noindex_series === "1" }, social: { image: f.socialImage, twitter: f.twitter, profiles: f.profiles }, verify: { google: f.vGoogle, bing: f.vBing, yandex: f.vYandex, pinterest: f.vPinterest }, schema: { faq: f.faq === "1", defaultType: f.defaultType } };
        saveSeo(next); await audit(s.user.id, "seo_settings", req, geoSection ? "geo" : "general"); await rebuild(); return back(geoSection ? "geo" : "reglages", "saved");
      }
    } catch (e) { return fail(sub.startsWith("indexnow") || (sub === "settings" && f.section === "indexnow") ? "reglages" : sub.startsWith("404") ? "404" : sub.startsWith("redirections") ? "redirections" : sub === "contenus" ? "contenus" : sub === "settings" && f.section === "geo" ? "geo" : sub === "settings" ? "reglages" : "", e); }
    return redirect(res, "/admin/seo");
  }
  return { handle, panel };
}
