// Rubrique « Monétisation » de l'administration : routes, actions et vues. Réservée à l'administrateur (aucune zone dans ROLE_AREAS).
// Les dépendances du serveur (session, CSRF, audit, rebuild…) sont injectées : aucun doublon de mécanisme de sécurité.
import { esc } from "../lib/markdown.mjs";
import { listItems } from "../lib/content.mjs";
import { affDb, logAff, today, getState } from "./store.mjs";
import { getAffConfig, patchAffConfig, setSecret, hasSecret, secretHint, engineOn } from "./config.mjs";
import { reconcile, headingFor } from "./engine.mjs";
import { boxHtml, DEFAULT_DISCLOSURE } from "./render.mjs";
import { SHOP_SECTIONS } from "./dictionary.mjs";
import { loadDictionary } from "./dictionary.mjs";
import * as api from "./creators.mjs";
import { effectiveMode, syncApi, aiPass, cleanup, linkAudit } from "./service.mjs";
import { aiAvailable, budget } from "./ai.mjs";

const TABS = [["dashboard", "Tableau de bord"], ["partners", "Partenaires"], ["catalog", "Catalogue"], ["articles", "Articles"], ["campaigns", "Campagnes"], ["placements", "Emplacements"], ["shop", "Boutique"], ["legal", "Mentions légales"], ["ai", "Moteur IA"], ["automation", "Automatisation"], ["stats", "Statistiques"], ["revenue", "Revenus"], ["config", "Configuration"], ["logs", "Journaux"]];
const OK = { saved: "Réglages enregistrés.", activated: "Moteur activé : analyse et publication en cours.", deactivated: "Monétisation désactivée immédiatement (le site est republié sans encarts).", tested: "Test de connexion terminé : voir l'état ci-dessous.", analyzed: "Analyse terminée.", done: "Action effectuée.", imported: "Revenus importés.", synced: "Synchronisation terminée." };
const clamp = (v, lo, hi, d) => { const x = parseInt(v, 10); return Number.isFinite(x) ? Math.min(hi, Math.max(lo, x)) : d; };
const fdate = (t) => (t ? new Date(t).toLocaleString("fr-FR") : "—");
const eur = (n) => `${(n || 0).toLocaleString("fr-FR", { minimumFractionDigits: 2, maximumFractionDigits: 2 })} €`;
const pill = (ok, yes, no) => `<span class="pill ${ok ? "ok" : "warn"}">${esc(ok ? yes : no)}</span>`;
const chk = (name, on, label) => `<label class="chk"><input type="checkbox" name="${name}" value="1"${on ? " checked" : ""}> ${label}</label>`;

// Graphique en barres SVG (sans JavaScript ni style en ligne, compatible CSP)
function bars(data, title) {
  const W = 600, H = 120, max = Math.max(1, ...data.map((d) => d.v)), bw = W / Math.max(1, data.length);
  return `<figure class="aff-chart"><figcaption class="muted">${esc(title)}</figcaption><svg viewBox="0 0 ${W} ${H + 18}" role="img" aria-label="${esc(title)}" class="aff-bars">${data.map((d, i) => { const h = Math.round((d.v / max) * H); return `<g><title>${esc(d.l)} : ${d.v}</title><rect x="${(i * bw + 2).toFixed(1)}" y="${H - h}" width="${Math.max(1, bw - 4).toFixed(1)}" height="${h}" rx="2"/></g>`; }).join("")}<line x1="0" y1="${H}" x2="${W}" y2="${H}"/><text x="0" y="${H + 14}">${esc(data[0]?.l || "")}</text><text x="${W}" y="${H + 14}" text-anchor="end">${esc(data.at(-1)?.l || "")}</text></svg></figure>`;
}
const series = (unit) => { // unit : day (30 j) | month (12 mois) | year
  const db = affDb(), len = { day: 10, month: 7, year: 4 }[unit], n = { day: 30, month: 12, year: 5 }[unit], out = [];
  const now = new Date();
  for (let i = n - 1; i >= 0; i--) {
    const d = new Date(Date.UTC(now.getUTCFullYear() - (unit === "year" ? i : 0), now.getUTCMonth() - (unit === "month" ? i : 0), now.getUTCDate() - (unit === "day" ? i : 0)));
    const key = d.toISOString().slice(0, len), v = db.prepare("SELECT COALESCE(SUM(n),0) n FROM aff_clicks WHERE day LIKE ?").get(key + "%").n;
    out.push({ l: key, v });
  }
  return out;
};

export function createAdmin(D) {
  const { V, send, redirect, gate, ctxOf, csrfOk, badCsrf, readBody, audit, rebuild } = D;
  const base = (title, active, body, ctx, extra = {}) => V.layout(`Monétisation — ${title}`, `
<div class="bar"><h1>Monétisation</h1></div>
<nav class="row filt" aria-label="Sections de la monétisation">${TABS.map(([k, l]) => `<a class="tabl${k === active ? " on" : ""}" href="/admin/monetisation${k === "dashboard" ? "" : "/" + k}"${k === active ? ' aria-current="page"' : ""}>${l}</a>`).join("")}</nav>
${extra.ok ? `<p class="flash ok" role="status">${esc(OK[extra.ok] || "")}</p>` : ""}${extra.info ? `<p class="flash ok" role="status">${esc(extra.info)}</p>` : ""}${extra.err ? `<p class="flash err" role="alert">${esc(extra.err)}</p>` : ""}
${body}`, { ...ctx, active: "monetisation" });
  const form = (ctx, action, inner, cls = "stack") => `<form method="post" action="/admin/monetisation/${action}" class="${cls}">${V.csrfField(ctx.csrf)}${inner}</form>`;
  const posts = () => listItems("post");

  // ---------- Vues ----------
  const dashboard = (ctx, x) => {
    const db = affDb(), c = getAffConfig(), mode = effectiveMode(c), st = api.apiStatus(), ab = budget(c);
    const q = (sql, ...a) => db.prepare(sql).get(...a);
    const ps = posts(), total = ps.length;
    const monet = q("SELECT COUNT(DISTINCT slug) n FROM aff_items WHERE status = 'active' AND slug != 'boutique'").n;
    const rev = (like) => q("SELECT COALESCE(SUM(confirmed),0) c, COALESCE(SUM(estimated),0) e FROM aff_revenue WHERE day LIKE ?", like);
    const t = today(), rd = rev(t), rm = rev(t.slice(0, 7) + "%"), ry = rev(t.slice(0, 4) + "%");
    const clicks = (like) => q("SELECT COALESCE(SUM(n),0) n FROM aff_clicks WHERE day LIKE ?", like).n;
    const alerts = db.prepare("SELECT * FROM aff_log WHERE level IN ('warn','error') AND ts > ? ORDER BY id DESC LIMIT 5").all(Date.now() - 86400_000);
    const last = q("SELECT MAX(analyzed) t FROM aff_articles").t, sync = getState("last_sync");
    const next = c.automation.sync ? (c.lastRun.sync || 0) + 8 * 3600_000 : 0;
    const kpi = (l, v, s = "") => `<div class="card stat"><span class="muted">${l}</span><strong>${v}</strong>${s ? `<small class="muted">${s}</small>` : ""}</div>`;
    return base("Tableau de bord", "dashboard", `
<div class="card"><h2>État du moteur</h2>
<p>${pill(engineOn(c), "Actif", "Inactif")} Mode éditorial : <strong>${esc({ auto: "Automatique (recommandé)", semi: "Semi-automatique", manual: "Manuel" }[c.mode])}</strong> · Amazon : <strong>${mode === "api" ? "Creators API (produits réels)" : mode === "search" ? "recherches générées (sans API)" : "désactivé"}</strong></p>
${engineOn(c)
  ? form(ctx, "deactivate", `<button class="btn bad" data-confirm="Désactiver immédiatement tous les encarts et republier le site ?">Désactivation globale immédiate</button>`, "row")
  : form(ctx, "activate", `<p class="muted">Le moteur analyse vos articles et publie des encarts de recherche Amazon (Tracking ID <code>${esc(c.amazon.partnerTag)}</code>) en fin d'article, 3 recommandations maximum, sans popup ni publicité flottante. Les articles Markdown ne sont jamais modifiés.</p>${chk("confirm", false, "Je valide la première activation en production (mention d'affiliation obligatoire incluse dans chaque encart).")}<button class="btn">Tout activer</button>`)}
</div>
<div class="kpis">
${kpi("Revenus confirmés — jour", eur(rd.c))}${kpi("Revenus confirmés — mois", eur(rm.c))}${kpi("Revenus confirmés — année", eur(ry.c))}${kpi("Revenus estimés (non confirmés)", eur(ry.e), "année, estimation")}
${kpi("Clics aujourd'hui", clicks(t))}${kpi("Clics du mois", clicks(t.slice(0, 7) + "%"))}${kpi("Recommandations actives", q("SELECT COUNT(*) n FROM aff_items WHERE status = 'active'").n)}
${kpi("Produits réels", q("SELECT COUNT(*) n FROM aff_items WHERE status = 'active' AND kind = 'product'").n)}${kpi("Recherches affiliées", q("SELECT COUNT(*) n FROM aff_items WHERE status = 'active' AND kind != 'product'").n)}
${kpi("Articles monétisés", monet, `sur ${total}`)}${kpi("Entrées de boutique", q("SELECT COUNT(*) n FROM aff_items WHERE status = 'active' AND slug = 'boutique'").n)}${kpi("Articles non monétisés", Math.max(0, total - monet))}${kpi("Taux de couverture", total ? Math.round((monet / total) * 100) + " %" : "0 %")}
</div>
<div class="grid2"><div class="card"><h2>Exécution</h2><ul class="bullets"><li>Dernière analyse : ${fdate(last)}</li><li>Dernière synchronisation : ${fdate(sync?.at)}</li><li>Prochaine exécution : ${next ? fdate(Math.max(next, Date.now())) : "automatisation désactivée"}</li></ul></div>
<div class="card"><h2>Partenaires et services</h2><ul class="bullets"><li>Amazon Partenaires France : ${pill(c.amazon.enabled, "activé", "désactivé")}</li><li>Creators API : ${st.configured ? (st.circuit.open ? pill(false, "", "coupe-circuit : " + st.circuit.reason) : st.test?.ok ? pill(true, "connectée", "") : pill(false, "", "à tester")) : '<span class="muted">non configurée (mode sans API)</span>'}</li><li>Moteur IA : ${aiAvailable(c) ? `${esc(c.ai.provider)} · ${ab.day}/${ab.dayMax} jetons aujourd'hui` : "moteur local (aucune IA externe)"}</li></ul></div></div>
${alerts.length ? `<div class="card"><h2>Erreurs et alertes (24 h)</h2><ul class="bullets">${alerts.map((a) => `<li><span class="muted">${fdate(a.ts)}</span> <code>${esc(a.event)}</code> ${esc(a.detail)}</li>`).join("")}</ul></div>` : ""}
<div class="grid2">${bars(series("day"), "Clics par jour (30 jours)")}${bars(series("month"), "Clics par mois (12 mois)")}</div>${bars(series("year"), "Clics par année")}`, ctx, x);
  };

  // Checklist « suis-je bien rémunéré ? » : ce qui dépend du blog est contrôlé automatiquement, le reste est rappelé
  const payCheck = (ctx, c) => {
    const db = affDb(), lc = getState("link_check"), tagOk = /^[a-z0-9]+-21$/.test(c.amazon.partnerTag);
    const live = db.prepare("SELECT COUNT(*) n FROM aff_items WHERE status = 'active'").get().n, clicks = db.prepare("SELECT COALESCE(SUM(n),0) n FROM aff_clicks").get().n;
    const row = (ok, label, hint = "") => `<li>${ok === null ? '<span class="pill warn">à vérifier</span>' : pill(ok, "OK", "problème")} ${label}${hint ? `<br><small class="muted">${hint}</small>` : ""}</li>`;
    return `<div class="card"><h2>Contrôle de rémunération</h2>
<p class="muted">Amazon ne rémunère que les achats réalisés après un clic sur un lien portant votre Tracking ID, sur un site déclaré dans votre compte. Ce contrôle vérifie la partie qui dépend de votre blog.</p>
<ul class="bullets">
${row(engineOn(c), "Moteur actif et encarts publiés")}
${row(tagOk, `Tracking ID <code>${esc(c.amazon.partnerTag)}</code> au format France (se termine par -21)`)}
${row(lc ? lc.invalid === 0 : null, lc ? `Liens publiés : ${lc.total} contrôlés, ${lc.invalid} invalide(s)` : `${live} lien(s) actif(s), jamais contrôlés`, lc?.examples?.length ? esc(lc.examples.join(" ; ")) : "Un lien sans votre Tracking ID n'est jamais publié (garde-fou automatique).")}
${row(c.legal.enabled, "Page et mention d'affiliation publiées (obligatoire chez Amazon)")}
${row(c.amazon.siteDeclared ? true : null, "Site déclaré dans le compte Partenaires", "Sinon Amazon ne crédite pas les commissions. À cocher ci-dessus après vérification.")}
${row(c.amazon.linkTemplateValidated ? true : null, "Modèle de lien validé avec l'outil Link Checker d'Amazon")}
${row(clicks > 0 ? true : null, `Clics comptés sur le blog : ${clicks}`, "Comparez avec le rapport « Clics » de votre compte Partenaires : un écart faible est normal (bloqueurs de publicité).")}
${lc?.net?.length ? row(lc.net.some((n) => n.conclusive && n.tagKept) ? true : null, "Test réseau d'un échantillon", lc.net.map((n) => `${esc(n.kind)} : HTTP ${n.status}${n.conclusive ? (n.tagKept ? ", Tracking ID conservé" : ", Tracking ID perdu !") : " (Amazon répond aux robots : non concluant, utilisez Link Checker)"}`).join(" · ")) : ""}
</ul>
<p class="muted">Rappels : le clic crée un suivi de 24 heures ; seuls les achats éligibles comptent ; la rémunération apparaît dans « Rapports » de votre compte Partenaires après expédition. Amazon peut clôturer un compte sans ventes qualifiantes dans le délai prévu par son contrat : vérifiez-le dans votre compte.</p>
${form(ctx, "links-check", `<button class="btn ghost">Contrôler tous les liens maintenant</button>`, "row")}</div>`;
  };

  const partners = (ctx, x) => {
    const c = getAffConfig(), st = api.apiStatus(), a = c.amazon, t = st.test;
    return base("Partenaires", "partners", `
<div class="card"><h2>Amazon Partenaires France</h2>
${form(ctx, "partners-save", `
<div class="grid2">
${V.field("Tracking ID", `<input name="tag" value="${esc(a.partnerTag)}" maxlength="40" pattern="[a-z0-9-]{3,40}" required>`, "Pré-rempli : votretag-21")}
${V.field("Marketplace", `<select name="marketplace"><option value="www.amazon.fr" selected>France — www.amazon.fr</option></select>`)}
${V.field("Mode", `<select name="mode"><option value="auto"${a.mode === "auto" ? " selected" : ""}>Automatique : API si disponible, sinon recherches</option><option value="search"${a.mode === "search" ? " selected" : ""}>Recherches uniquement (sans API)</option><option value="api"${a.mode === "api" ? " selected" : ""}>API uniquement</option></select>`)}
</div>
${chk("fallback", a.fallback, "Retour automatique au mode sans API en cas d'erreur, de quota dépassé ou de perte d'éligibilité")}
${chk("sitedecl", a.siteDeclared, "Mon site <code>blog.example.com</code> est déclaré dans mon compte Partenaires (Gérer votre compte → Gérer votre site web)")}
${chk("linkok", a.linkTemplateValidated, "Modèle de lien <code>/s?k=…&amp;tag=…</code> validé une fois avec l'outil Link Checker d'Amazon Partenaires")}
<h3>Creators API (facultatif)</h3>
<p class="muted">Les identifiants se créent dans Partenaires Amazon → Outils → Creators API (version <code>3.2</code> pour la France). Ils sont chiffrés (AES-GCM) et ne sont jamais réaffichés.</p>
<div class="grid2">
${V.field("Credential ID", `<input name="cid" autocomplete="off" spellcheck="false" maxlength="200" placeholder="${esc(secretHint("credentialId") || "non renseigné")}">`)}
${V.field("Credential Secret", `<input type="password" name="csecret" autocomplete="new-password" maxlength="300" placeholder="${esc(secretHint("credentialSecret") || "non renseigné")}">`)}
${V.field("Credential Version", `<select name="cver"><option value="">${hasSecret("credentialVersion") ? "(inchangée)" : "choisir"}</option><option value="3.2">3.2 — Europe (France)</option><option value="3.1">3.1 — Amérique du Nord</option><option value="3.3">3.3 — Extrême-Orient</option></select>`)}
</div>
${chk("cclear", false, "Effacer les credentials enregistrés")}
${chk("showprices", a.showPrices, "Afficher les prix (désactivé par défaut : les prix sont figés dans le HTML statique ; limité à 24 h)")}
<p class="muted">À l'enregistrement de credentials : test automatique, contrôle d'éligibilité, activation du connecteur si valide, puis analyse et association des produits.</p>
<button class="btn">Enregistrer</button>`)}
</div>
${payCheck(ctx, c)}
<div class="card"><h2>État de la connexion</h2><ul class="bullets">
<li>Credentials : ${pill(st.configured, "renseignés", "absents")}</li>
<li>Dernier test : ${t ? `${fdate(t.at)} — ${esc(t.message)}` : "jamais"}</li>
<li>Éligibilité : ${t?.eligible === true ? "validée" : t?.eligible === false ? "non éligible (10 ventes qualifiées sur 30 jours requises)" : "non vérifiable pour l'instant"}</li>
<li>Quota : ${st.usedToday} / ${a.dailyCallBudget} appels aujourd'hui (limite Amazon : 1 requête par seconde)</li>
<li>Coupe-circuit : ${st.circuit.open ? `ouvert jusqu'au ${fdate(st.circuit.until)} (${esc(st.circuit.reason)})` : "fermé"}</li>
<li>Dernière synchronisation : ${fdate(getState("last_sync")?.at)}</li></ul>
${form(ctx, "partners-test", `<button class="btn ghost">Tester la connexion</button>`, "row")}</div>`, ctx, x);
  };

  const catalog = (ctx, q, x) => {
    const db = affDb(), per = 25, page = clamp(q.get("p"), 1, 9999, 1), term = String(q.get("q") || "").slice(0, 60);
    const kind = ["search", "product", "category"].includes(q.get("kind")) ? q.get("kind") : "", status = ["active", "pending", "blocked", "replaced", "expired"].includes(q.get("s")) ? q.get("s") : "";
    const sort = { score: "score DESC", clicks: "clicks DESC", date: "created DESC", title: "title COLLATE NOCASE" }[q.get("o")] || "score DESC";
    const where = [], args = [];
    if (term) { where.push("(title LIKE ? OR query LIKE ? OR slug LIKE ? OR category LIKE ?)"); const l = `%${term.replace(/[%_]/g, "")}%`; args.push(l, l, l, l); }
    if (kind) { where.push("kind = ?"); args.push(kind); } if (status) { where.push("status = ?"); args.push(status); }
    const w = where.length ? "WHERE " + where.join(" AND ") : "";
    const rows = db.prepare(`SELECT * FROM aff_items ${w} ORDER BY ${sort} LIMIT ? OFFSET ?`).all(...args, per + 1, (page - 1) * per);
    const link = (o) => "/admin/monetisation/catalog?" + new URLSearchParams(Object.entries({ q: term, kind, s: status, o: q.get("o") || "", p: 1, ...o }).filter(([, v]) => v !== "" && v !== undefined)).toString();
    return base("Catalogue", "catalog", `
<p class="muted">Catalogue généré automatiquement. Aucune saisie nécessaire : bloquer ou modifier une entrée est facultatif.</p>
<form method="get" action="/admin/monetisation/catalog" class="row filt" role="search"><input type="search" name="q" value="${esc(term)}" placeholder="Titre, requête, article, catégorie" aria-label="Rechercher">
<select name="kind" aria-label="Type"><option value="">Tous types</option><option value="search"${kind === "search" ? " selected" : ""}>Recherches</option><option value="product"${kind === "product" ? " selected" : ""}>Produits réels</option></select>
<select name="s" aria-label="Statut"><option value="">Tous statuts</option>${["active", "pending", "blocked", "replaced", "expired"].map((s) => `<option value="${s}"${status === s ? " selected" : ""}>${s}</option>`).join("")}</select>
<select name="o" aria-label="Tri">${[["score", "Score"], ["clicks", "Clics"], ["date", "Date"], ["title", "Titre"]].map(([k, l]) => `<option value="${k}"${q.get("o") === k ? " selected" : ""}>Tri : ${l}</option>`).join("")}</select><button class="btn ghost sm">Filtrer</button></form>
${form(ctx, "catalog-bulk", `<table class="tbl wide"><thead><tr><th></th><th>Recommandation</th><th>Type</th><th>Article</th><th>Score</th><th>Clics</th><th>Statut</th><th>Synchro</th></tr></thead><tbody>
${rows.slice(0, per).map((r) => `<tr><td><input type="checkbox" name="id" value="${esc(r.id)}" aria-label="Sélectionner"></td><td data-l="Recommandation">${esc(r.title)}<br><small class="muted">${esc(r.query)}${r.asin ? ` · ASIN ${esc(r.asin)}` : ""}</small></td><td data-l="Type">${esc(r.kind === "product" ? "produit" : "recherche")} <small class="muted">${esc(r.source)}</small></td><td data-l="Article">${r.slug === "boutique" ? '<a href="/admin/monetisation/shop">Boutique</a>' : `<a href="/admin/monetisation/articles?slug=${esc(r.slug)}">${esc(r.slug)}</a>`}</td><td data-l="Score">${r.score}</td><td data-l="Clics">${r.clicks}</td><td data-l="État"><span class="pill ${r.status === "active" ? "ok" : "warn"}">${esc(r.status)}${r.locked ? " 🔒" : ""}</span></td><td data-l="Synchro">${fdate(r.synced || r.created)}</td></tr>`).join("") || '<tr><td colspan="8" class="muted">Aucune recommandation. Activez le moteur ou lancez une analyse.</td></tr>'}
</tbody></table>
<div class="row"><select name="op" aria-label="Action groupée"><option value="block">Bloquer</option><option value="unblock">Réactiver</option><option value="approve">Approuver (semi-automatique)</option><option value="lock">Verrouiller</option><option value="unlock">Déverrouiller</option><option value="delete">Supprimer</option></select><button class="btn ghost sm">Appliquer à la sélection</button></div>`)}
<nav class="pagination">${page > 1 ? `<a class="btn ghost sm" href="${esc(link({ p: page - 1 }))}">← Précédent</a>` : "<span></span>"}<span class="muted">Page ${page}</span>${rows.length > per ? `<a class="btn ghost sm" href="${esc(link({ p: page + 1 }))}">Suivant →</a>` : "<span></span>"}</nav>`, ctx, x);
  };

  const articles = (ctx, q, x) => {
    const db = affDb(), c = getAffConfig(), slug = String(q.get("slug") || "");
    const ps = posts(), cur = ps.find((p) => p.slug === slug);
    if (cur) {
      const items = db.prepare("SELECT * FROM aff_items WHERE slug = ? ORDER BY status = 'active' DESC, score DESC").all(slug), a = db.prepare("SELECT * FROM aff_articles WHERE slug = ?").get(slug);
      const topics = JSON.parse(a?.topics || "[]");
      return base("Article", "articles", `
<p><a href="/admin/monetisation/articles">← Tous les articles</a></p><h2>${esc(cur.title)}</h2>
<div class="card"><ul class="bullets"><li>Langue détectée : ${esc(a?.lang || "—")} · Potentiel commercial : <strong>${a?.potential ?? 0}/100</strong> · Dernière analyse : ${fdate(a?.analyzed)}</li>
<li>Sujets : ${topics.map((t) => `${esc(t.label)} (${t.score})`).join(", ") || "<span class=\"muted\">aucun lien commercial pertinent : rien n'est recommandé</span>"}</li>
<li>Monétisation : ${a?.disabled ? pill(false, "", "désactivée pour cet article") : pill(true, "active", "")}</li></ul>
<div class="row">${form(ctx, "article-action", `<input type="hidden" name="slug" value="${esc(slug)}"><button class="btn ghost sm" name="op" value="analyze">Analyser maintenant</button><button class="btn ghost sm" name="op" value="regenerate" data-confirm="Régénérer les recommandations ? Les associations verrouillées sont conservées.">Régénérer</button><button class="btn ghost sm" name="op" value="${a?.disabled ? "enable" : "disable"}">${a?.disabled ? "Réactiver la monétisation" : "Désactiver la monétisation pour cet article"}</button>`, "row")}</div></div>
<h3>Prévisualisation des publicités</h3><link rel="stylesheet" href="/aff.css"><div class="aff-preview">${boxHtml(headingFor({ picks: [{ topicLabel: topics[0]?.label }] }) || "Matériel recommandé", items.map((i) => ({ ...i, status: i.status === "pending" ? "active" : i.status })), c) || '<p class="muted">Aucun encart pour cet article.</p>'}</div>
${form(ctx, "article-action", `<input type="hidden" name="slug" value="${esc(slug)}"><table class="tbl wide"><thead><tr><th>Recommandation</th><th>Score</th><th>Clics</th><th>Statut</th><th>Actions</th></tr></thead><tbody>${items.map((r) => `<tr><td data-l="Recommandation">${esc(r.title)}<br><small class="muted">${esc(r.query)}</small></td><td>${r.score}</td><td>${r.clicks}</td><td><span class="pill ${r.status === "active" ? "ok" : "warn"}">${esc(r.status)}${r.locked ? " 🔒" : ""}</span></td><td><button class="btn ghost sm" name="op" value="lock:${esc(r.id)}">${r.locked ? "Déverrouiller" : "Verrouiller"}</button> <button class="btn ghost sm" name="op" value="${r.status === "blocked" ? "unblock" : "block"}:${esc(r.id)}">${r.status === "blocked" ? "Réactiver" : "Exclure"}</button></td></tr>`).join("")}</tbody></table>`)}`, ctx, x);
    }
    const rows = new Map(db.prepare("SELECT * FROM aff_articles").all().map((r) => [r.slug, r]));
    const agg = new Map(db.prepare("SELECT slug, COUNT(*) n, SUM(clicks) c, MAX(score) s FROM aff_items WHERE status = 'active' AND slug != 'boutique' GROUP BY slug").all().map((r) => [r.slug, r]));
    return base("Articles", "articles", `
<div class="row">${form(ctx, "article-action", `<button class="btn" name="op" value="analyze-all">Analyser tous les articles</button>`, "row")}</div>
<table class="tbl wide"><thead><tr><th>Article</th><th>Tags</th><th>Mots-clés détectés</th><th>Potentiel</th><th>Recommandations</th><th>Clics</th><th>Analyse</th></tr></thead><tbody>
${ps.map((p) => { const a = rows.get(p.slug), g = agg.get(p.slug); return `<tr><td data-l="Article"><a href="/admin/monetisation/articles?slug=${esc(p.slug)}">${esc(p.title)}</a>${a?.disabled ? ' <span class="pill warn">désactivé</span>' : ""}</td><td data-l="Tags">${esc(p.tags.join(", "))}</td><td data-l="Mots-clés">${esc(JSON.parse(a?.keywords || "[]").join(", ") || "—")}</td><td data-l="Potentiel">${a?.potential ?? "—"}</td><td data-l="Recommandations">${g?.n || 0}${g ? ` <small class="muted">(max ${g.s})</small>` : ""}</td><td data-l="Clics">${g?.c || 0}</td><td data-l="Analyse">${fdate(a?.analyzed)}</td></tr>`; }).join("")}
</tbody></table>`, ctx, x);
  };

  const campaigns = (ctx, x) => {
    const c = getAffConfig(), db = affDb(), dict = loadDictionary();
    const st = new Map(db.prepare("SELECT topic, COUNT(*) n, COALESCE(SUM(clicks),0) c FROM aff_items WHERE status = 'active' GROUP BY topic").all().map((r) => [r.topic, r]));
    return base("Campagnes", "campaigns", `
<p class="muted">Une campagne = un sujet technique. Ajustez la priorité éditoriale (−10 à +10) ou excluez un sujet : les articles concernés sont réanalysés. Facultatif.</p>
${form(ctx, "campaigns-save", `<table class="tbl wide"><thead><tr><th>Sujet</th><th>Recommandations</th><th>Clics</th><th>Priorité</th><th>Exclure</th></tr></thead><tbody>
${dict.map((t) => `<tr><td data-l="Sujet">${esc(t.label)} <small class="muted">${esc(t.id)}</small></td><td>${st.get(t.id)?.n || 0}</td><td>${st.get(t.id)?.c || 0}</td><td><input type="number" name="prio_${esc(t.id)}" min="-10" max="10" value="${c.priorities[t.id] || 0}" aria-label="Priorité ${esc(t.label)}"></td><td><input type="checkbox" name="ex_${esc(t.id)}" value="1"${c.exclusions.topics.includes(t.id) ? " checked" : ""} aria-label="Exclure ${esc(t.label)}"></td></tr>`).join("")}</tbody></table>
<p class="muted">Le dictionnaire s'étend avec <code>config/affiliate-dictionary.json</code> (sujets, mots, besoins : aucun produit ni ASIN).</p><button class="btn">Enregistrer et réanalyser</button>`)}`, ctx, x);
  };

  const placements = (ctx, x) => {
    const p = getAffConfig().placements, e = getAffConfig().engine;
    return base("Emplacements", "placements", `
${form(ctx, "placements-save", `<div class="card"><h2>Emplacements publicitaires</h2>
${chk("end", p.end, "En fin d'article (par défaut)")}${chk("afterIntro", p.afterIntro, "Après l'introduction")}${chk("middle", p.middle, "Entre deux sections (articles de 4 sections ou plus)")}${chk("sidebar", p.sidebar, "Barre latérale (widget « Matériel » placé dans le widget Texte du site : non requis)")}
${chk("english", p.english, "Encarts aussi sur les traductions anglaises (/en/…)")}${chk("home", p.home, "Page d'accueil")}${chk("tags", p.tags, "Pages de tags")}${chk("hardwarePage", p.hardwarePage, "Page « Matériel recommandé » (/materiel-recommande/)")}
${V.field("Recommandations maximum par encart", `<input type="number" name="max" min="1" max="6" value="${e.maxPerArticle}">`)}
<p class="muted">Aucun popup, interstitiel ni publicité flottante n'est proposé. Encarts statiques, sans JavaScript requis, thèmes clair/sombre, sans décalage de mise en page.</p></div><button class="btn">Enregistrer</button>`)}`, ctx, x);
  };

  const shopPage = (ctx, x) => {
    const sh = getAffConfig().shop, n = affDb().prepare("SELECT COUNT(*) n FROM aff_items WHERE slug = 'boutique' AND status = 'active'").get().n;
    return base("Boutique", "shop", `
<p class="muted">Une page <code>/boutique/</code> qui présente des rayons (serveurs, stockage, réseau, sécurité, livres, IA, accessoires). Tout est généré automatiquement depuis le dictionnaire et classé selon les sujets de vos articles : aucune saisie de produit. Chaque entrée est une recherche Amazon.fr portant votre Tracking ID ; avec la Creators API, elles deviennent de vrais produits.</p>
${form(ctx, "shop-save", `<div class="card">${chk("enabled", sh.enabled, "Publier la boutique (lien ajouté dans le pied de page)")}
${V.field("Titre de la page", `<input name="title" maxlength="60" value="${esc(sh.title)}">`)}
${V.field("Introduction (facultative, texte brut)", `<textarea name="intro" rows="3" maxlength="600" placeholder="Vide = introduction automatique.">${esc(sh.intro)}</textarea>`)}
${V.field("Produits maximum par rayon", `<input type="number" name="per" min="1" max="12" value="${sh.perSection}">`)}
<fieldset class="card"><legend>Rayons affichés</legend>${SHOP_SECTIONS.map((s) => chk("sec_" + s.id, !sh.hidden.includes(s.id), esc(s.label))).join("")}</fieldset>
<button class="btn">Enregistrer et republier</button></div>`)}
<p class="muted">${n} recommandation(s) de boutique active(s). ${sh.enabled ? '<a href="/boutique/" target="_blank" rel="noopener">Voir la boutique ↗</a>' : "Boutique non publiée."} Pour l'ajouter au menu principal : Admin → Menu, ligne <code>Boutique | /boutique/</code>.</p>`, ctx, x);
  };

  const legal = (ctx, x) => {
    const l = getAffConfig().legal;
    return base("Mentions légales", "legal", `
<p class="muted">Page publique du programme d'affiliation, créée et mise à jour automatiquement. Elle est liée depuis chaque encart et, si vous le souhaitez, depuis le pied de page. Adresse : <code>/programme-affiliation-amazon/</code>.</p>
${form(ctx, "legal-save", `<div class="card">${chk("enabled", l.enabled, "Publier la page du programme Amazon")}${chk("footer", l.footerLink, "Lien « Programme Amazon » dans le pied de page")}
${V.field("Titre de la page", `<input name="title" maxlength="80" value="${esc(l.title)}">`)}
${V.field("Phrase d'affiliation (français)", `<textarea name="dfr" rows="3" maxlength="400" placeholder="${esc(DEFAULT_DISCLOSURE.fr)}">${esc(l.disclosureFr)}</textarea>`, "Doit mentionner « Partenaire Amazon ». Vide = phrase officielle par défaut.")}
${V.field("Phrase d'affiliation (anglais)", `<textarea name="den" rows="3" maxlength="400" placeholder="${esc(DEFAULT_DISCLOSURE.en)}">${esc(l.disclosureEn)}</textarea>`, "Doit mentionner « Amazon Associate ». Vide = phrase par défaut.")}
${V.field("Texte de la page (Markdown)", `<textarea name="body" rows="14" maxlength="20000" class="mono" placeholder="Vide = texte automatique (Tracking ID, place de marché, indépendance éditoriale, prix, données).">${esc(l.body)}</textarea>`, "Si vous remplacez le texte, conservez la phrase d'affiliation et la précision que le prix reste identique.")}
<button class="btn">Enregistrer et republier</button></div>`)}
<p><a href="/programme-affiliation-amazon/" target="_blank" rel="noopener">Voir la page publiée ↗</a></p>`, ctx, x);
  };

  const aiPage = (ctx, x) => {
    const c = getAffConfig(), b = budget(c), ai = c.ai, mistralOk = Boolean(process.env.MISTRAL_API_KEY);
    return base("Moteur IA", "ai", `
<p class="muted">Le moteur local fonctionne seul et gratuitement. L'IA est facultative : elle n'analyse que le texte de vos articles (jamais de données Amazon), ne produit que des requêtes de recherche génériques et ne prétend jamais avoir testé un produit. Résultats mis en cache par empreinte du contenu ; repli automatique sur le moteur local.</p>
${form(ctx, "ai-save", `<div class="card">${chk("enabled", ai.enabled, "Activer l'enrichissement par IA")}
<div class="grid2">${V.field("Fournisseur", `<select name="provider">${[["local", "Local uniquement"], ["mistral", `Mistral${mistralOk ? " (clé du serveur détectée)" : " (MISTRAL_API_KEY absente)"}`], ["openai", "OpenAI"], ["anthropic", "Anthropic Claude"], ["ollama", "Ollama local"]].map(([k, l]) => `<option value="${k}"${ai.provider === k ? " selected" : ""}>${l}</option>`).join("")}</select>`)}
${V.field("Modèle (vide = défaut)", `<input name="model" maxlength="60" value="${esc(ai.model)}">`)}
${V.field("Clé OpenAI", `<input type="password" name="k_openai" autocomplete="new-password" maxlength="200" placeholder="${esc(secretHint("openai") || "non renseignée")}">`)}
${V.field("Clé Anthropic", `<input type="password" name="k_anthropic" autocomplete="new-password" maxlength="200" placeholder="${esc(secretHint("anthropic") || "non renseignée")}">`)}
${V.field("URL Ollama", `<input name="ollama" maxlength="120" value="${esc(ai.ollamaUrl)}">`, "Adresse locale uniquement (127.0.0.1 recommandé)")}
${V.field("Jetons maximum par appel", `<input type="number" name="maxTokens" min="100" max="2000" value="${ai.maxTokensPerCall}">`)}
${V.field("Budget quotidien (jetons)", `<input type="number" name="day" min="0" max="5000000" value="${ai.dailyTokens}">`)}
${V.field("Budget mensuel (jetons)", `<input type="number" name="month" min="0" max="50000000" value="${ai.monthlyTokens}">`)}
${V.field("Délai maximum (ms)", `<input type="number" name="timeout" min="3000" max="60000" value="${ai.timeoutMs}">`)}</div>
<p>Consommation : ${b.day} / ${b.dayMax} aujourd'hui · ${b.month} / ${b.monthMax} ce mois-ci · État : ${aiAvailable(c) ? pill(true, "disponible", "") : pill(false, "", "moteur local")}</p>
<button class="btn">Enregistrer</button></div>`)}
${form(ctx, "ai-run", `<button class="btn ghost">Lancer l'analyse IA maintenant</button>`, "row")}`, ctx, x);
  };

  const automation = (ctx, x) => {
    const a = getAffConfig().automation, L = { analyze: "Analyse automatique", links: "Génération automatique des liens", associate: "Association automatique", publish: "Publication automatique", sync: "Synchronisation automatique", replace: "Remplacement des produits", cleanup: "Nettoyage automatique", optimize: "Optimisation des recommandations", reports: "Rapports périodiques", fallback: "Retour automatique sans API" };
    return base("Automatisation", "automation", `${form(ctx, "automation-save", `<div class="card">${Object.keys(L).map((k) => chk(k, a[k], L[k])).join("")}<div class="row"><button class="btn">Enregistrer</button><button class="btn ghost" name="all" value="1">Tout activer</button></div></div>`)}`, ctx, x);
  };

  const stats = (ctx, x) => {
    const db = affDb(), top = db.prepare("SELECT title, slug, SUM(clicks) c FROM aff_items GROUP BY id HAVING c > 0 ORDER BY c DESC LIMIT 15").all();
    const byTopic = db.prepare("SELECT topic, SUM(clicks) c, COUNT(*) n FROM aff_items WHERE status = 'active' GROUP BY topic ORDER BY c DESC").all();
    return base("Statistiques", "stats", `<div class="grid2">${bars(series("day"), "Clics par jour")}${bars(series("month"), "Clics par mois")}</div>
<div class="grid2"><div class="card"><h2>Recommandations les plus cliquées</h2><table class="tbl"><tbody>${top.map((r) => `<tr><td>${esc(r.title)}<br><small class="muted">${esc(r.slug)}</small></td><td>${r.c}</td></tr>`).join("") || '<tr><td class="muted">Pas encore de clics.</td></tr>'}</tbody></table></div>
<div class="card"><h2>Clics par sujet</h2><table class="tbl"><tbody>${byTopic.map((r) => `<tr><td>${esc(r.topic)}</td><td>${r.n} reco.</td><td>${r.c || 0}</td></tr>`).join("")}</tbody></table></div></div>
<p class="muted">Les clics sont comptés sans cookie ni adresse IP. Les ventes ne sont connues que d'Amazon : voir « Revenus ».</p>`, ctx, x);
  };

  const revenue = (ctx, x) => {
    const rows = affDb().prepare("SELECT * FROM aff_revenue ORDER BY day DESC LIMIT 60").all();
    return base("Revenus", "revenue", `
<p class="muted">Amazon ne fournit pas les commissions sans Creators API de reporting. Les revenus <strong>confirmés</strong> sont ceux que vous importez depuis le rapport des gains d'Amazon Partenaires ; les <strong>estimés</strong> restent distincts et ne sont jamais présentés comme confirmés.</p>
${form(ctx, "revenue-import", `<div class="card"><h2>Importer un relevé (CSV)</h2>${V.field("Colonnes : date (AAAA-MM-JJ) ; gains confirmés ; gains estimés ; clics ; commandes", `<textarea name="csv" rows="6" class="mono" maxlength="60000" placeholder="2026-12-01;12,40;18,00;85;3"></textarea>`)}<button class="btn">Importer</button></div>`)}
<table class="tbl"><thead><tr><th>Jour</th><th>Confirmés</th><th>Estimés</th><th>Clics</th><th>Commandes</th></tr></thead><tbody>${rows.map((r) => `<tr><td>${esc(r.day)}</td><td>${eur(r.confirmed)}</td><td>${eur(r.estimated)} <small class="muted">estimation</small></td><td>${r.clicks}</td><td>${r.orders}</td></tr>`).join("") || '<tr><td colspan="5" class="muted">Aucun relevé importé.</td></tr>'}</tbody></table>`, ctx, x);
  };

  const config = (ctx, x) => {
    const c = getAffConfig(), e = c.engine;
    return base("Configuration", "config", `${form(ctx, "config-save", `<div class="card"><h2>Moteur</h2>
${V.field("Mode éditorial", `<select name="mode"><option value="auto"${c.mode === "auto" ? " selected" : ""}>Automatique — recommandé</option><option value="semi"${c.mode === "semi" ? " selected" : ""}>Semi-automatique (validation éditoriale)</option><option value="manual"${c.mode === "manual" ? " selected" : ""}>Manuel</option></select>`, "Automatique : analyse, sélection et publication sans intervention. Semi-automatique : les nouvelles recommandations attendent votre approbation dans le catalogue.")}
<div class="grid2">${V.field("Score de pertinence minimal", `<input type="number" name="min" min="30" max="100" value="${e.minScore}">`, "Défaut 70 : une simple mention dans un article ne suffit pas")}
${V.field("Recommandations maximum par article", `<input type="number" name="max" min="1" max="6" value="${e.maxPerArticle}">`)}</div>
${chk("guaranteeAll", e.guaranteeAll, "Garantir un encart sur chaque article (repli sur des familles génériques quand le sujet est peu commercial)")}${chk("autoMatch", e.autoMatch, "Association automatique à la génération du site")}${chk("autoRefresh", e.autoRefresh, "Réanalyse automatique des articles modifiés")}
${V.field("Articles exclus (un slug par ligne)", `<textarea name="slugs" rows="3" class="mono">${esc(c.exclusions.slugs.join("\n"))}</textarea>`)}
${V.field("Requêtes exclues (une par ligne)", `<textarea name="queries" rows="3" class="mono">${esc(c.exclusions.queries.join("\n"))}</textarea>`)}
<button class="btn">Enregistrer et réanalyser</button></div>`)}
${form(ctx, "run-cleanup", `<button class="btn ghost">Nettoyer maintenant (données expirées)</button>`, "row")}`, ctx, x);
  };

  const logs = (ctx, x) => {
    const rows = affDb().prepare("SELECT * FROM aff_log ORDER BY id DESC LIMIT 200").all();
    return base("Journaux", "logs", `<table class="tbl wide"><thead><tr><th>Date</th><th>Niveau</th><th>Événement</th><th>Détail</th></tr></thead><tbody>${rows.map((r) => `<tr><td>${fdate(r.ts)}</td><td><span class="pill ${r.level === "info" ? "ok" : "warn"}">${esc(r.level)}</span></td><td><code>${esc(r.event)}</code></td><td>${esc(r.detail)}</td></tr>`).join("") || '<tr><td colspan="4" class="muted">Journal vide.</td></tr>'}</tbody></table><p class="muted">Aucun credential n'est jamais écrit dans ce journal. Conservation : 90 jours.</p>`, ctx, x);
  };

  // ---------- Actions ----------
  const reanalyzeAll = () => { const cfg = getAffConfig(); let n = 0; for (const p of posts()) { reconcile(p, cfg, { force: true }); n++; } return n; };
  const lines = (s, max, re) => [...new Set(String(s || "").split(/\r?\n/).map((x) => x.trim()).filter((x) => x && re.test(x)))].slice(0, max);

  async function act(action, f, s, req) {
    const db = affDb();
    switch (action) {
      case "activate": {
        const c = getAffConfig();
        if (!c.firstActivationValidated && f.confirm !== "1") return { err: "Cochez la validation de la première activation." };
        patchAffConfig((x) => { x.enabled = true; x.firstActivationValidated = true; x.amazon.enabled = true; x.mode = x.mode || "auto"; Object.keys(x.automation).forEach((k) => { x.automation[k] = k === "reports" ? x.automation[k] : true; }); });
        await audit(s.user.id, "affiliate_activated", req); logAff("info", "activation", "moteur activé par l'administrateur");
        await rebuild(); return { ok: "activated" };
      }
      case "deactivate": patchAffConfig((x) => { x.enabled = false; }); await audit(s.user.id, "affiliate_deactivated", req); logAff("warn", "deactivation", "désactivation globale"); await rebuild(); return { ok: "deactivated" };
      case "partners-save": {
        const tag = String(f.tag || "").trim();
        if (!/^[a-z0-9-]{3,40}$/.test(tag)) return { err: "Tracking ID invalide." };
        const cid = String(f.cid || "").trim(), cs = String(f.csecret || "").trim(), cv = String(f.cver || "").trim();
        if (cid && !/^[\w.:-]{6,200}$/.test(cid)) return { err: "Credential ID invalide." };
        if (cs && (cs.length < 8 || /\s/.test(cs))) return { err: "Credential Secret invalide." };
        patchAffConfig((x) => { Object.assign(x.amazon, { partnerTag: tag, mode: ["auto", "search", "api"].includes(f.mode) ? f.mode : "auto", fallback: f.fallback === "1", showPrices: f.showprices === "1", linkTemplateValidated: f.linkok === "1", siteDeclared: f.sitedecl === "1" }); });
        if (f.cclear === "1") { for (const k of ["credentialId", "credentialSecret", "credentialVersion"]) setSecret(k, ""); }
        else { if (cid) setSecret("credentialId", cid); if (cs) setSecret("credentialSecret", cs); if (/^3\.[123]$/.test(cv)) setSecret("credentialVersion", cv); }
        await audit(s.user.id, "affiliate_partners_saved", req, cid || cs || cv ? "credentials mis à jour" : "");
        const cur = getAffConfig();
        if (f.cclear !== "1" && (cid || cs || cv) && api.configured() && cur.amazon.mode !== "search") {
          const r = await api.testConnection();                                // 1) test, 2) permissions, 3) éligibilité
          if (r.ok && cur.enabled) { setImmediate(async () => { try { reanalyzeAll(); await syncApi(); await rebuild(); } catch (e) { logAff("error", "post_credentials", e.message); } }); }   // 5-9) analyse, association, remplacement
        }
        await rebuild(); return { ok: "saved" };
      }
      case "links-check": await linkAudit(); await audit(s.user.id, "affiliate_link_audit", req); return { ok: "tested" };
      case "partners-test": if (!api.configured()) return { err: "Credentials absents : renseignez Credential ID, Credential Secret et Version (3.2 pour la France), enregistrez, puis testez." }; await api.testConnection(); await audit(s.user.id, "affiliate_api_test", req); return { ok: "tested" };
      case "config-save": {
        const slugs = lines(f.slugs, 200, /^[a-z0-9-]+$/), queries = lines(f.queries, 100, /^[\p{L}\p{N} +.\-]{2,80}$/u);
        patchAffConfig((x) => { x.mode = ["auto", "semi", "manual"].includes(f.mode) ? f.mode : "auto"; x.engine.minScore = clamp(f.min, 30, 100, 70); x.engine.maxPerArticle = clamp(f.max, 1, 6, 3); x.engine.autoMatch = f.autoMatch === "1"; x.engine.guaranteeAll = f.guaranteeAll === "1"; x.engine.autoRefresh = f.autoRefresh === "1"; x.exclusions.slugs = slugs; x.exclusions.queries = queries; });
        await audit(s.user.id, "affiliate_config_saved", req); reanalyzeAll(); await rebuild(); return { ok: "saved" };
      }
      case "placements-save":
        patchAffConfig((x) => { for (const k of Object.keys(x.placements)) x.placements[k] = f[k] === "1"; x.engine.maxPerArticle = clamp(f.max, 1, 6, 3); });
        await audit(s.user.id, "affiliate_placements_saved", req); await rebuild(); return { ok: "saved" };
      case "shop-save":
        patchAffConfig((x) => { Object.assign(x.shop, { enabled: f.enabled === "1", title: String(f.title || "").replace(/[\r\n<>]/g, " ").trim().slice(0, 60) || "Boutique", intro: String(f.intro || "").replace(/[<>]/g, "").trim().slice(0, 600), perSection: clamp(f.per, 1, 12, 6), hidden: SHOP_SECTIONS.filter((s) => f["sec_" + s.id] !== "1").map((s) => s.id) }); });
        await audit(s.user.id, "affiliate_shop_saved", req); await rebuild(); return { ok: "saved" };
      case "legal-save": {
        const dfr = String(f.dfr || "").trim(), den = String(f.den || "").trim(), body = String(f.body || "").replace(/\r\n/g, "\n").trim();
        if (dfr && !/Partenaire Amazon/i.test(dfr)) return { err: "La phrase française doit mentionner « Partenaire Amazon »." };
        if (den && !/Amazon Associate/i.test(den)) return { err: "La phrase anglaise doit mentionner « Amazon Associate »." };
        if (body && !/Partenaire Amazon/i.test(body)) return { err: "Le texte de la page doit contenir la mention « Partenaire Amazon »." };
        patchAffConfig((x) => { Object.assign(x.legal, { enabled: f.enabled === "1", footerLink: f.footer === "1", title: String(f.title || "").replace(/[\r\n<>]/g, " ").trim().slice(0, 80) || "Programme Partenaires Amazon", disclosureFr: dfr, disclosureEn: den, body }); });
        await audit(s.user.id, "affiliate_legal_saved", req); await rebuild(); return { ok: "saved" };
      }
      case "automation-save":
        patchAffConfig((x) => { for (const k of Object.keys(x.automation)) x.automation[k] = f.all === "1" || f[k] === "1"; });
        await audit(s.user.id, "affiliate_automation_saved", req); return { ok: "saved" };
      case "campaigns-save":
        patchAffConfig((x) => { x.priorities = {}; x.exclusions.topics = []; for (const t of loadDictionary()) { const v = clamp(f["prio_" + t.id], -10, 10, 0); if (v) x.priorities[t.id] = v; if (f["ex_" + t.id] === "1") x.exclusions.topics.push(t.id); } });
        await audit(s.user.id, "affiliate_campaigns_saved", req); reanalyzeAll(); await rebuild(); return { ok: "saved" };
      case "ai-save": {
        const ou = String(f.ollama || "").trim();
        if (ou) { try { const u = new URL(ou); if (!/^https?:$/.test(u.protocol) || !/^(localhost|127\.\d+\.\d+\.\d+|\[::1\]|10\.\d+\.\d+\.\d+|192\.168\.\d+\.\d+|172\.(1[6-9]|2\d|3[01])\.\d+\.\d+|[a-z0-9-]+\.local)$/i.test(u.hostname)) throw 0; } catch { return { err: "URL Ollama invalide : adresse locale ou privée uniquement (localhost, 127.x, 10.x, 192.168.x, 172.16-31.x)." }; } }
        patchAffConfig((x) => { Object.assign(x.ai, { enabled: f.enabled === "1", provider: ["local", "mistral", "openai", "anthropic", "ollama"].includes(f.provider) ? f.provider : "local", model: String(f.model || "").replace(/[^\w.:-]/g, "").slice(0, 60), ollamaUrl: ou || x.ai.ollamaUrl, maxTokensPerCall: clamp(f.maxTokens, 100, 2000, 700), dailyTokens: clamp(f.day, 0, 5e6, 40000), monthlyTokens: clamp(f.month, 0, 5e7, 600000), timeoutMs: clamp(f.timeout, 3000, 60000, 20000) }); });
        for (const [k, n] of [["k_openai", "openai"], ["k_anthropic", "anthropic"]]) if (String(f[k] || "").trim()) setSecret(n, String(f[k]).trim());
        await audit(s.user.id, "affiliate_ai_saved", req); return { ok: "saved" };
      }
      case "ai-run": { const n = await aiPass(); logAff("info", "ai_manual", `${n} proposition(s)`); if (n) await rebuild(); return { ok: "done" }; }
      case "run-cleanup": cleanup(); await rebuild(); return { ok: "done" };
      case "catalog-bulk": {
        const ids = [].concat(f.id || []).filter((i) => /^[a-f0-9]{12}$/.test(i)).slice(0, 200), op = f.op;
        const sql = { block: "UPDATE aff_items SET status = 'blocked' WHERE id = ?", unblock: "UPDATE aff_items SET status = 'active' WHERE id = ?", approve: "UPDATE aff_items SET status = 'active' WHERE id = ? AND status = 'pending'", lock: "UPDATE aff_items SET locked = 1 WHERE id = ?", unlock: "UPDATE aff_items SET locked = 0 WHERE id = ?", delete: "DELETE FROM aff_items WHERE id = ?" }[op];
        if (sql) for (const id of ids) db.prepare(sql).run(id);
        await audit(s.user.id, "affiliate_catalog_bulk", req, `${op} ${ids.length}`); await rebuild(); return { ok: "done" };
      }
      case "article-action": {
        const slug = String(f.slug || ""), p = posts().find((x) => x.slug === slug);
        const [op, id] = String(f.op || "").split(":");
        const cfg = getAffConfig();
        if (op === "analyze-all") { reanalyzeAll(); await rebuild(); await audit(s.user.id, "affiliate_analyze_all", req); return { ok: "analyzed" }; }
        if (!p) return { err: "Article introuvable." };
        if (op === "analyze") reconcile(p, cfg, { force: true });
        else if (op === "regenerate") { db.prepare("DELETE FROM aff_items WHERE slug = ? AND locked = 0 AND status != 'blocked'").run(slug); reconcile(p, cfg, { force: true }); }
        else if (op === "disable" || op === "enable") db.prepare("INSERT INTO aff_articles (slug, hash, analyzed, disabled) VALUES (?, '', ?, ?) ON CONFLICT(slug) DO UPDATE SET disabled = excluded.disabled").run(slug, Date.now(), op === "disable" ? 1 : 0);
        else if (/^[a-f0-9]{12}$/.test(id || "")) {
          if (op === "lock") db.prepare("UPDATE aff_items SET locked = 1 - locked WHERE id = ? AND slug = ?").run(id, slug);
          if (op === "block") db.prepare("UPDATE aff_items SET status = 'blocked' WHERE id = ? AND slug = ?").run(id, slug);
          if (op === "unblock") db.prepare("UPDATE aff_items SET status = 'active' WHERE id = ? AND slug = ?").run(id, slug);
        }
        await audit(s.user.id, "affiliate_article_action", req, `${op} ${slug}`); await rebuild(); return { ok: "done", slug };
      }
      case "revenue-import": {
        let n = 0;
        const ins = db.prepare("INSERT INTO aff_revenue (day, confirmed, estimated, clicks, orders) VALUES (?, ?, ?, ?, ?) ON CONFLICT(day) DO UPDATE SET confirmed = excluded.confirmed, estimated = excluded.estimated, clicks = excluded.clicks, orders = excluded.orders");
        for (const l of String(f.csv || "").split(/\r?\n/).slice(0, 2000)) {
          const [d, c, e, k, o] = l.split(/[;\t]/).map((x) => x.trim());
          if (!/^\d{4}-\d{2}-\d{2}$/.test(d || "")) continue;
          const num = (v) => { const x = parseFloat(String(v || "0").replace(",", ".")); return Number.isFinite(x) && x >= 0 && x < 1e7 ? x : 0; };
          ins.run(d, num(c), num(e), Math.round(num(k)), Math.round(num(o))); n++;
        }
        await audit(s.user.id, "affiliate_revenue_import", req, String(n)); return { ok: "imported" };
      }
    }
    return { err: "Action inconnue." };
  }

  // ---------- Routage ----------
  return async function handle(req, res, path) {
    const s = await gate(req, res); if (!s) return;
    const sub = path.replace(/^\/admin\/monetisation\/?/, "").replace(/\/$/, ""), ctx = await ctxOf(s), url = new URL(req.url, "http://x"), q = url.searchParams;
    const x = { ok: OK[q.get("ok")] ? q.get("ok") : "" };
    if (req.method === "POST") {
      const sp = new URLSearchParams((await readBody(req, 80_000)).toString("utf8")), f = Object.fromEntries(sp.entries());
      if (!csrfOk(req, s, f)) return badCsrf(res, "/admin/monetisation");
      f.id = sp.getAll("id"); // cases à cocher multiples du catalogue
      let r;
      try { r = await act(sub, f, s, req); } catch (e) { logAff("error", "admin_" + sub, e.message); r = { err: "Erreur : " + String(e.message).slice(0, 160) }; }
      const back = r.slug ? `/admin/monetisation/articles?slug=${r.slug}&ok=${r.ok}` : ["partners-save", "partners-test", "links-check"].includes(sub) ? `/admin/monetisation/partners?ok=${r.ok || ""}` : `/admin/monetisation/${["activate", "deactivate"].includes(sub) ? "" : { "shop-save": "shop", "legal-save": "legal", "config-save": "config", "placements-save": "placements", "automation-save": "automation", "campaigns-save": "campaigns", "ai-save": "ai", "ai-run": "ai", "run-cleanup": "config", "catalog-bulk": "catalog", "article-action": "articles", "revenue-import": "revenue" }[sub] || ""}?ok=${r.ok || ""}`;
      if (r.err) return send(res, 400, base("Erreur", "dashboard", "", ctx, { err: r.err }));
      return redirect(res, back);
    }
    const page = { "": dashboard, dashboard, partners, campaigns, placements, shop: shopPage, legal, ai: aiPage, automation, stats, revenue, config, logs }[sub];
    if (sub === "catalog") return send(res, 200, catalog(ctx, q, x));
    if (sub === "articles") return send(res, 200, articles(ctx, q, x));
    if (!page) return send(res, 404, V.simplePage("Introuvable", "Page inconnue.", ["/admin/monetisation", "Retour"]));
    return send(res, 200, page(ctx, x));
  };
}
