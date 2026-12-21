import { esc } from "../lib/markdown.mjs";
import { SPEC, FIELDS, VARS } from "./mailtpl.mjs";
import { nonce } from "./ctx.mjs";
import { menuModel, ICONS } from "./menu.mjs";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";

// Scripts et feuille de style de l'admin versionnés par leur contenu : cache d'un an, sans risque de version périmée
const ASSET_DIRS = { "admin.css": "../admin/", "admin.js": "../admin/", "sideinit.js": "../admin/", "themetoggle.js": "../static/" };
const assetUrl = (n) => { let v = "0"; try { v = createHash("md5").update(readFileSync(new URL(ASSET_DIRS[n] + n, import.meta.url))).digest("hex").slice(0, 8); } catch { /* sans version */ } return `/admin/assets/${n}?v=${v}`; };
const ASSET_URL = Object.fromEntries(Object.keys(ASSET_DIRS).map((n) => [n, assetUrl(n)]));

export const MESSAGES = {
  saved: "Enregistré et publié (sitemap, flux RSS, recherche et llms.txt mis à jour).",
  draft: "Brouillon enregistré (non visible sur le site).",
  published: "Site publié.",
  linkcheck: "Contrôle des liens lancé : rechargez cette page dans quelques minutes pour voir le résultat.",
  regenerated: "Images régénérées et site mis à jour.",
  "tr-generated": "Traduction générée en brouillon : relisez-la avant de la publier.",
  "tr-saved": "Traduction enregistrée et site mis à jour.",
  "tr-deleted": "Traduction supprimée.",
  "tr-limit": "Trop de traductions demandées : réessayez dans une heure.",
  deleted: "Supprimé et site mis à jour.",
  bulk: "Action appliquée à la sélection, site mis à jour.",
  pw: "Mot de passe modifié.",
  avatar: "Photo mise à jour.",
  logo: "Logo enregistré et site republié.",
  widgets: "Widgets enregistrés et site republié.",
  fixed: "Corrections automatiques appliquées, site republié.",
  purged: "Images non utilisées supprimées.",
  dedup: "Doublons fusionnés : les articles, albums et réglages pointent vers l'image conservée.",
  name: "Nom enregistré.",
  codes: "Nouveaux codes de secours générés.",
  approved: "Fait. Le site a été republié.",
  menu: "Menu enregistré et publié.",
  settings: "Réglages enregistrés et publiés.",
  reset: "Si ce compte existe, un e-mail de réinitialisation vient d'être envoyé.",
  resetok: "Mot de passe réinitialisé. Connectez-vous.",
  sending: "Envoi en cours en arrière-plan (un message toutes les 1,5 s).",
  test: "E-mail de test envoyé à votre adresse.",
  busy: "Un envoi est déjà en cours.",
  already: "Cet article a déjà été envoyé par e-mail.",
  alt: "Description enregistrée.",
  version: "Ancienne version chargée : enregistrez pour la restaurer.",
  review: "Lien de relecture créé : copiez-le depuis le panneau « Lien de relecture ».",
  reviewoff: "Lien de relecture désactivé.",
  scheduled: "Programmé : sera publié automatiquement à la date et à l'heure choisies.",
  badwhen: "Date d'envoi invalide (elle doit être dans le futur).",
  cancelled: "Programmation annulée.",
  emailsaved: "Modifications enregistrées.",
  emailreset: "Textes d'origine rétablis.",
  badcolor: "Couleur invalide.",
  ratelimit: "Trop de tests d'envoi : 10 par heure maximum.",
  rulesaved: "Règle enregistrée.",
  sessions: "Sessions déconnectées.",
  imported: "Import terminé : les e-mails de confirmation partent un par un.",
  reminded: "Rappels en cours d'envoi.",
  testfail: "L'envoi a échoué : vérifiez le jeton SMTP (journal du service).",
  passkeydel: "Clé d'accès supprimée.",
  userrole: "Rôle modifié : l'utilisateur est déconnecté et se reconnecte avec ses nouveaux droits.",
  userdel: "Compte supprimé.",
  passkeyok: "Clé d'accès enregistrée : vous pouvez maintenant l'utiliser pour vous connecter.",
};

// Rôles : l'administrateur a tous les droits ; l'éditeur gère le contenu ; le modérateur gère les commentaires
export const ROLES = { admin: "Administrateur", editor: "Éditeur", moderator: "Modérateur" };
export const ROLE_AREAS = {
  editor: new Set(["dashboard", "posts", "pages", "media", "albums", "quality", "feedback", "stats", "preview", "publish", "profile", "avatar", "search", "passkey"]),
  moderator: new Set(["dashboard", "comments", "feedback", "readers", "profile", "avatar", "search", "passkey"]),
};
export const canArea = (user, area) => user?.role === "admin" || Boolean(ROLE_AREAS[user?.role]?.has(area));

// Menu : le modèle vient de server/menu.mjs (registre déclaratif, filtré par rôle) ; ici seulement le rendu.
const icon = (n) => `<svg class="ico" viewBox="0 0 24 24" aria-hidden="true" focusable="false"><path d="${ICONS[n] || ICONS.puzzle}"/></svg>`;
const badge = (n) => (n ? ` <b class="badge" aria-label="${n} en attente">${n}</b>` : "");
export const navItems = () => menuModel({ active: "", can: () => true }).flatMap((g) => (g.items ? g.items.map((i) => [i.area, i.label]) : [[g.area, g.label]]));
const navHtml = (model) => `<ul class="menu">${model.map((g) => (g.items
  ? `<li><details class="m-grp${g.cur ? " cur" : ""}"${g.open ? " open" : ""}><summary class="m-btn" title="${esc(g.label)}">${icon(g.icon)}<span class="lbl">${esc(g.label)}</span>${badge(g.badge)}<span class="chev" aria-hidden="true"></span></summary>
<ul class="sub">${g.items.map((i) => `<li><a href="${esc(i.href)}"${i.current ? ' aria-current="page"' : ""}>${esc(i.label)}${badge(i.badge)}</a></li>`).join("")}</ul></details></li>`
  : `<li><a class="m-btn${g.cur ? " cur" : ""}" href="${esc(g.href)}" title="${esc(g.label)}"${g.current ? ' aria-current="page"' : ""}>${icon(g.icon)}<span class="lbl">${esc(g.label)}</span></a></li>`)).join("")}</ul>`;
const crumb = (model) => { for (const g of model) { if (g.items) { const i = g.items.find((x) => x.current); if (i) return `<span>${esc(g.label)}</span> <span aria-hidden="true">›</span> <strong>${esc(i.label)}</strong>`; } else if (g.current) return `<strong>${esc(g.label)}</strong>`; } return ""; };

export const layout = (title, body, { user, csrf, active, pending = 0, msg, err } = {}) => { const model = user ? menuModel({ active, pending, can: (a) => canArea(user, a) }) : []; return `<!doctype html>
<html lang="fr"><head>
<meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="robots" content="noindex,nofollow"><meta name="color-scheme" content="dark light">
<title>${esc(title)} — Admin</title>
<link rel="icon" href="/favicon.svg" type="image/svg+xml"><link rel="icon" href="/favicon.ico" sizes="48x48">
<link rel="stylesheet" href="${ASSET_URL["admin.css"]}">
<script nonce="${nonce()}" src="${ASSET_URL["themetoggle.js"]}"></script>
${user ? `<script nonce="${nonce()}" src="${ASSET_URL["sideinit.js"]}"></script>` : ""}
</head><body${csrf ? ` data-csrf="${esc(csrf)}"` : ""}>
${user ? `<div class="shell"><aside class="side" id="side" aria-label="Menu de l'administration">
<div class="side-head"><a class="brand" href="/admin" title="Accueil de l'administration"><span class="prompt">&gt;_</span><span class="lbl"> admin</span></a>
<button type="button" class="side-collapse" id="side-collapse" aria-pressed="false" aria-label="Réduire le menu" title="Réduire le menu"><svg class="ico" viewBox="0 0 24 24" aria-hidden="true" focusable="false"><path d="M15 6l-6 6 6 6"/></svg></button></div>
<nav aria-label="Menu principal">${navHtml(model)}</nav><div class="side-foot"><a href="/" target="_blank" rel="noopener">Voir le site ↗</a></div></aside>
<div class="col"><header class="topbar"><button type="button" class="menu-toggle" id="side-open" aria-controls="side" aria-expanded="false"><svg class="ico" viewBox="0 0 24 24" aria-hidden="true" focusable="false"><path d="M4 7h16M4 12h16M4 17h16"/></svg><span>Menu</span></button>
<p class="crumb">${crumb(model)}</p>
<div class="acts"><button type="button" class="btn ghost sm" id="cmdk-open" aria-label="Rechercher dans l'administration (Ctrl+K)">Rechercher <kbd>Ctrl K</kbd></button><a href="/" target="_blank" rel="noopener">Voir le site ↗</a>${canArea(user, "publish") ? `<form method="post" action="/admin/publish" class="inl"><input type="hidden" name="_csrf" value="${esc(csrf)}"><button class="btn pub sm" title="Régénère tout le site">Republier</button></form>` : ""}
<form method="post" action="/admin/logout" class="inl"><input type="hidden" name="_csrf" value="${esc(csrf)}"><button class="btn ghost sm">Quitter</button></form></div></header>` : ""}
<main class="${user ? "app" : "narrow"}">
${msg ? `<p class="flash ok" role="status">${esc(MESSAGES[msg] || "")}</p>` : ""}
${err ? `<p class="flash err" role="alert">${esc(err)}</p>` : ""}
${body}
</main>
${user ? `</div></div><div class="scrim" id="scrim" hidden></div>` : ""}
${user ? `<dialog id="cmdk" aria-label="Recherche globale"><input type="search" id="cmdk-q" placeholder="Rechercher un article, une image, un commentaire, un abonné…" autocomplete="off" maxlength="60" aria-label="Rechercher"><div id="cmdk-res" role="listbox" aria-label="Résultats"></div><p class="muted cmdk-hint">Entrée pour ouvrir · Échap pour fermer · Ctrl+K pour rouvrir</p></dialog>` : ""}
<script nonce="${nonce()}" src="${ASSET_URL["admin.js"]}" defer></script>
</body></html>`; };

export const field = (label, input, hint = "") => `<label class="f"><span>${label}</span>${input}${hint ? `<small class="muted">${hint}</small>` : ""}</label>`;
export const csrfField = (csrf) => `<input type="hidden" name="_csrf" value="${esc(csrf)}">`;

export const loginPage = (err, msg, passkeys = false) => layout("Connexion", `
<h1>Connexion</h1>
<form method="post" action="/admin/login" class="card" autocomplete="on">
${field("E-mail", `<input type="email" name="email" required autocomplete="username" autofocus>`)}
${field("Mot de passe", `<input type="password" name="password" required autocomplete="current-password">`)}
<button class="btn">Se connecter</button>
<p class="muted"><a href="/admin/forgot">Mot de passe oublié ?</a></p>
</form>
${passkeys ? `<div class="card" id="pk-box" hidden><p class="muted">Sans mot de passe : utilisez une clé d'accès enregistrée dans votre profil (Windows Hello, Touch ID, téléphone, clé de sécurité).</p><button type="button" class="btn ghost" id="pk-login">Se connecter avec une clé d'accès</button><p class="muted" id="pk-msg" role="status"></p></div>` : ""}`, { err, msg });

export const mfaPage = (csrf, err) => layout("Code MFA", `
<h1>Vérification en deux étapes</h1>
<form method="post" action="/admin/mfa" class="card">${csrfField(csrf)}
${field("Code à 6 chiffres (ou code de secours)", `<input name="code" inputmode="numeric" autocomplete="one-time-code" required autofocus maxlength="12">`)}
<button class="btn">Valider</button></form>`, { err });

export const mfaSetupPage = (csrf, svg, secret, err) => layout("Activer le MFA", `
<h1>Activer l'authentification à deux facteurs</h1>
<div class="card"><p>Scannez ce QR code avec une application TOTP (Aegis, 2FAS, Google Authenticator, Bitwarden…).</p>
<div class="qr">${svg}</div>
<p class="muted">Saisie manuelle : <code>${esc(secret)}</code></p>
<form method="post" action="/admin/mfa/setup">${csrfField(csrf)}
${field("Code affiché dans l'application", `<input name="code" inputmode="numeric" autocomplete="one-time-code" required maxlength="6">`)}
<button class="btn">Activer</button></form></div>`, { err });

export const recoveryPage = (csrf, codes) => layout("Codes de secours", `
<h1>Codes de secours</h1>
<div class="card"><p class="warn">Conservez ces codes dans un endroit sûr (gestionnaire de mots de passe). Chacun ne sert qu'une fois et ils ne seront plus affichés.</p>
<pre class="codes">${codes.map(esc).join("\n")}</pre>
<a class="btn" href="/admin/posts">J'ai conservé mes codes</a></div>`, {});

export const forgotPage = (err, msg) => layout("Mot de passe oublié", `
<h1>Réinitialiser le mot de passe</h1>
<form method="post" action="/admin/forgot" class="card">
${field("E-mail du compte", `<input type="email" name="email" required autofocus>`)}
<button class="btn">Envoyer le lien</button>
<p class="muted"><a href="/admin/login">Retour</a></p></form>`, { err, msg });

export const resetPage = (token, err) => layout("Nouveau mot de passe", `
<h1>Nouveau mot de passe</h1>
<form method="post" action="/admin/reset" class="card"><input type="hidden" name="token" value="${esc(token)}">
${field("Nouveau mot de passe (14 caractères min.)", `<input type="password" name="password" required minlength="14" autocomplete="new-password" autofocus>`)}
${field("Confirmation", `<input type="password" name="password2" required minlength="14" autocomplete="new-password">`)}
<button class="btn">Valider</button></form>`, { err });

export const passwordPage = (ctx, forced, err) => layout("Mot de passe", `
<h1>${forced ? "Choisissez un nouveau mot de passe" : "Changer le mot de passe"}</h1>
${forced ? `<p class="muted">Le mot de passe temporaire doit être remplacé avant de continuer.</p>` : ""}
<form method="post" action="/admin/password" class="card">${csrfField(ctx.csrf)}
${field("Mot de passe actuel", `<input type="password" name="current" required autocomplete="current-password">`)}
${field("Nouveau mot de passe (14 caractères min.)", `<input type="password" name="password" required minlength="14" autocomplete="new-password">`)}
${field("Confirmation", `<input type="password" name="password2" required minlength="14" autocomplete="new-password">`)}
<button class="btn">Enregistrer</button></form>`, { ...ctx, user: forced ? null : ctx.user, err });

// ---------- Listes ----------
// Article publié dont la dernière vérification (ou la date) a plus de 12 mois : à revérifier
let staleMonths = 12;
const staleCut = () => { const d = new Date(); d.setMonth(d.getMonth() - staleMonths); return d.toISOString().slice(0, 10); };
const isStale = (p, cut) => p.kind === "post" && !p.draft && !p.scheduled && (p.checked || p.date) < cut;
const stale = (p) => isStale(p, staleCut()) ? ' <span class="pill warn" title="Dernière vérification il y a plus de 12 mois : relire et renseigner « Dernière vérification »">à revérifier</span>' : "";
const stateOf = (p) => (p.draft ? "draft" : p.scheduled ? "scheduled" : "published");
export const listPage = (ctx, kind, items, stats = {}, o = {}) => {
  staleMonths = ctx.staleMonths || 12;
  const post = kind === "post", cut = staleCut(), q = String(o.q || "").trim().toLowerCase();
  const st = ["published", "draft", "scheduled", ...(post ? ["stale"] : [])].includes(o.s) ? o.s : "all";
  const count = { all: items.length, published: 0, draft: 0, scheduled: 0, stale: 0 };
  for (const p of items) { count[stateOf(p)]++; if (post && isStale(p, cut)) count.stale++; }
  const rows = items.filter((p) => (st === "all" || (st === "stale" ? isStale(p, cut) : stateOf(p) === st)) && (!q || [p.title, p.slug, ...(p.tags || [])].some((x) => String(x).toLowerCase().includes(q))));
  const base = `/admin/${kind}s`, PER = 15, pages = Math.max(1, Math.ceil(rows.length / PER)), pg = Math.min(pages, Math.max(1, Number(o.p) || 1));
  const href = (n) => base + "?" + new URLSearchParams({ ...(st !== "all" ? { s: st } : {}), ...(q ? { q } : {}), ...(n > 1 ? { p: String(n) } : {}) }).toString();
  const pager = pages > 1 ? `<nav class="row pager" aria-label="Pages">${pg > 1 ? `<a class="btn ghost sm" href="${href(pg - 1)}">← Précédent</a>` : ""}<span class="muted">Page ${pg} / ${pages} · ${rows.length} résultats</span>${pg < pages ? `<a class="btn ghost sm" href="${href(pg + 1)}">Suivant →</a>` : ""}</nav>` : "";
  const tab = (key, label) => `<a class="tabl${st === key ? " on" : ""}" href="${base}${key === "all" ? "" : "?s=" + key}${q && key !== "all" ? "&q=" + encodeURIComponent(q) : q ? "?q=" + encodeURIComponent(q) : ""}"${st === key ? ' aria-current="page"' : ""}>${label} <span class="muted">(${count[key]})</span></a>`;
  const tagList = (p) => { const t = p.tags || []; return t.length ? `<div class="tags-row">${t.slice(0, 4).map((x) => `<span class="tag">${esc(x)}</span>`).join(" ")}${t.length > 4 ? ` <span class="muted" title="${esc(t.slice(4).join(", "))}">+${t.length - 4}</span>` : ""}</div>` : ""; };
  const activity = (p) => { const x = stats[p.slug] || {}, parts = [];
    if (x.views) parts.push(`<span title="Lectures${x.views30 !== x.views ? ` (${x.views30} sur 30 jours)` : ""}">👁 ${x.views}</span>`);
    if (x.comments) parts.push(`<span title="Commentaires publiés">💬 ${x.comments}</span>`);
    if (x.reactions) parts.push(`<span title="Réactions">❤ ${x.reactions}</span>`);
    if (x.helpful) parts.push(`<span title="« Cet article vous a aidé ? » : oui / non">👍 ${x.helpful[0]} · 👎 ${x.helpful[1]}</span>`);
    return parts.length ? parts.join(" ") : '<span class="muted">—</span>'; };
  const pill = (p) => (p.draft ? '<span class="pill warn">brouillon</span>' : p.scheduled ? '<span class="pill sched">programmé</span>' : '<span class="pill ok">publié</span>') + (post && isStale(p, cut) ? stale(p) : "");
  return layout(post ? "Articles" : "Pages", `
<div class="bar"><h1>${post ? "Articles" : "Pages"}</h1><a class="btn" href="${base}/new">+ ${post ? "Nouvel article" : "Nouvelle page"}</a></div>
<div class="row filt">${tab("all", "Tous")}${tab("published", "Publiés")}${tab("draft", "Brouillons")}${tab("scheduled", "Programmés")}${post ? tab("stale", "À revérifier") : ""}
<form method="get" action="${base}" class="row grow" role="search">${st !== "all" ? `<input type="hidden" name="s" value="${st}">` : ""}<input type="search" name="q" maxlength="80" value="${esc(o.q || "")}" placeholder="Rechercher (titre, adresse, tag)" aria-label="Rechercher"><button class="btn ghost sm">Chercher</button></form></div>
<form method="post" action="${base}/bulk" id="bulk" class="row bulkbar">${csrfField(ctx.csrf)}<label class="chk"><input type="checkbox" id="sel-all"> Tout sélectionner</label>
<select name="act" aria-label="Action sur la sélection"><option value="draft">Repasser en brouillon</option>${post ? '<option value="tag">Ajouter un tag…</option>' : ""}<option value="delete">Supprimer</option></select>
<input name="tag" maxlength="40" placeholder="Tag à ajouter" aria-label="Tag à ajouter" size="14">
<button class="btn ghost sm" data-confirm="Appliquer cette action aux éléments cochés ?">Appliquer</button><span class="muted kbhint">Raccourcis : <kbd>j</kbd>/<kbd>k</kbd> naviguer · <kbd>Entrée</kbd> ouvrir · <kbd>x</kbd> cocher</span></form>
<table class="tbl lst"><thead><tr><th><span class="sr">Sélection</span></th><th>Titre</th>${post ? "<th>Date</th><th>Activité</th>" : "<th>Ordre</th>"}<th>État</th><th><span class="sr">Actions</span></th></tr></thead><tbody>
${rows.slice((pg - 1) * PER, pg * PER).map((p) => `<tr><td><input type="checkbox" name="ids" value="${p.slug}" form="bulk" aria-label="Sélectionner ${esc(p.title)}"></td><td data-l="Titre"><a class="ttl" href="${base}/${p.slug}">${esc(p.title)}</a><br><small class="muted">/${p.slug}/</small>${post ? tagList(p) : ""}</td>${post ? `<td data-l="Date" class="nw">${p.date}${p.scheduled && p.time ? "<br><small class='muted'>" + esc(p.time) + "</small>" : ""}</td><td data-l="Activité" class="act">${activity(p)}</td>` : `<td data-l="Ordre">${p.order}</td>`}<td data-l="État">${pill(p)}</td><td class="nw"><a class="btn ghost sm" href="${base}/${p.slug}">Modifier</a>${!p.draft && !p.scheduled ? ` <a class="btn ghost sm" href="/${p.slug}/" target="_blank" rel="noopener" title="Voir sur le site">↗</a>` : ""}</td></tr>`).join("") || `<tr><td colspan="${post ? 6 : 5}" class="muted">${items.length ? "Aucun résultat pour ce filtre." : `Rien pour le moment. Cliquez sur « + ${post ? "Nouvel article" : "Nouvelle page"} » pour commencer.`}</td></tr>`}
</tbody></table>
${pager}
<div class="row import"><label class="btn ghost sm">Importer un fichier Markdown (.md)<input id="import-file" type="file" accept=".md,.markdown,.txt,text/markdown,text/plain" data-kind="${kind}" hidden></label><span class="muted" id="import-status" role="status">Le fichier est ajouté en brouillon.</span></div>`, ctx);
};

// ---------- Éditeur ----------
const TOOLS = [
  ["h2", "Titre", "Titre de section"], ["h3", "Sous-titre", "Sous-titre"], ["bold", "<b>G</b>", "Gras (Ctrl+B)"], ["italic", "<i>I</i>", "Italique (Ctrl+I)"], ["strike", "<s>S</s>", "Barré"],
  ["link", "Lien", "Insérer un lien (Ctrl+K)"], ["image", "Image", "Insérer une image"], ["gallery", "Galerie", "Insérer plusieurs images en galerie"], ["ul", "• Liste", "Liste à puces"], ["ol", "1. Liste", "Liste numérotée"],
  ["quote", "Citation", "Citation"], ["code", "{ }", "Code dans une phrase"], ["codeblock", "Bloc code ▾", "Bloc de code avec langage et bouton Copier"], ["callout", "Encadré ▾", "Encadré coloré (info, astuce, attention…)"], ["color", "Couleur ▾", "Colorer le texte sélectionné"], ["mark", "Surligner", "Surligner le texte sélectionné"], ["emoji", "😀 ▾", "Insérer un emoji"], ["localize", "Importer les images externes", "Télécharge dans la médiathèque les images (https://…) du texte, pour qu'elles s'affichent"], ["table", "Tableau", "Insérer un tableau"], ["hr", "—", "Séparateur"], ["more", "Lire la suite", "Couper l'extrait ici (page d'accueil)"],
];
// Sélecteur d'image (à la une / en-tête) : aperçu, envoi, choix dans la médiathèque
const coverField = (value, media = [], name = "image", label = "Image à la une") => `<div class="cover-field" data-cover>
<span class="lbl">${label}</span>
<input type="hidden" name="${name}" value="${esc(value || "")}" data-cover-value>
<div class="cover-prev" data-cover-prev>${value ? `<img src="/admin/media/file/${esc(value)}" alt="Aperçu" loading="lazy">` : '<span class="muted">Aucune image</span>'}</div>
<div class="row"><button type="button" class="btn ghost sm" data-cover-upload>Envoyer…</button><button type="button" class="btn ghost sm" data-cover-pick>Médiathèque</button><button type="button" class="btn ghost sm" data-cover-clear>Retirer</button></div>
<div class="cover-grid" data-cover-grid hidden>${media.map((m) => `<button type="button" class="cover-opt" data-cover-set="${esc(m.replace(/-480\.webp$/, ".webp"))}" data-thumb="${esc(m)}"><img src="/admin/media/file/${esc(m)}" alt="" loading="lazy" width="96" height="72"></button>`).join("") || '<span class="muted">Médiathèque vide.</span>'}</div>
<small class="muted">Affichée en tête de l'article, sur les cartes de l'accueil et dans les aperçus de partage (Open Graph).</small></div>`;
const fmtTs = (ts) => new Date(Number(ts)).toLocaleString("fr-FR");
export const editPage = (ctx, kind, it, isNew, err, tagList = [], extra = {}) => {
  const post = kind === "post", scheduled = !isNew && !it.draft && Boolean(it.scheduled), published = !isNew && !it.draft && !scheduled;
  const canReview = post && !isNew;
  return layout(isNew ? "Nouveau" : it.title, `
${extra.viewing ? `<p class="flash ok" role="status">Vous consultez la version du ${fmtTs(extra.viewing)}. Cliquez sur « Enregistrer » pour la restaurer, ou <a href="/admin/${kind}s/${esc(it.slug)}">revenez à la version actuelle</a>.</p>` : ""}
<form method="post" action="/admin/${kind}s/save" class="ed" id="ed" data-key="${esc(`${kind}:${it.slug || "new"}`)}" data-new="${isNew ? 1 : 0}">${csrfField(ctx.csrf)}
<input type="hidden" name="isNew" value="${isNew ? "1" : "0"}">
<div class="ed-bar">
<span class="pill ${published ? "ok" : scheduled ? "sched" : "warn"}">${isNew ? "nouveau" : published ? "publié" : scheduled ? `programmé le ${esc(it.date)}${it.time ? " à " + esc(it.time) : ""}` : "brouillon"}</span>
<span class="grow"></span>
${published ? `<a class="btn ghost" href="/${it.slug}/" target="_blank" rel="noopener">Voir ↗</a>` : ""}
${canReview && !published ? `<button type="submit" class="btn ghost" formtarget="_blank" name="action" value="preview" title="Enregistre le texte en cours (sans changer le statut) puis l'affiche avec le thème du site">Prévisualiser ↗</button>` : ""}
<button type="button" class="btn ghost" id="btn-focus" title="Mode plein écran sans distraction (Échap pour quitter)" aria-pressed="false">Plein écran</button>
<button class="btn ghost" name="action" value="draft" id="btn-draft">${published || scheduled ? "Repasser en brouillon" : "Enregistrer le brouillon"}</button>
<button class="btn pub" name="action" value="publish" id="btn-publish">${published || scheduled ? "Mettre à jour" : "Publier"}</button>
</div>
${isNew && post ? `<label class="f tplsel"><span>Modèle d'article</span><select id="tpl" aria-label="Modèle d'article"><option value="">Article vierge</option><option value="tuto">Tutoriel pas à pas</option><option value="retex">Retour d'expérience</option><option value="veille">Veille et actualité</option><option value="guide">Guide de configuration</option></select></label>` : ""}
<input class="ed-title" id="title" name="title" required maxlength="200" placeholder="${post ? "Titre de l'article" : "Titre de la page"}" value="${esc(it.title)}" aria-label="Titre">
<div class="ed-main">
<div class="ed-write">
<div class="toolbar" role="toolbar" aria-label="Mise en forme">${TOOLS.map(([a, l, t]) => `<button type="button" class="btn ghost sm" data-md="${a}" title="${esc(t)}" aria-label="${esc(t)}">${l}</button>`).join("")}</div>
<div class="tabs" role="tablist"><button type="button" class="on" data-tab="write">Écrire</button><button type="button" data-tab="preview">Aperçu</button></div>
<div class="panes" data-show="write">
<textarea id="body" name="body" rows="24" spellcheck="true" placeholder="Écrivez ici… Glissez une image ou collez-la directement.">${esc(it.body)}</textarea>
<div id="preview" class="preview" aria-live="polite"></div>
</div>
<div class="statusline"><span id="wc">0 mot</span><span id="saved" class="muted"></span><span id="upstatus" class="muted"></span></div>
</div>
<aside class="ed-side">
<details open><summary>Qualité <span id="q-badge" class="pill"></span></summary><ul id="q-list" class="qlist" aria-live="polite"></ul></details>
<details open><summary>Réglages</summary><div class="stack">
${field("Adresse (slug)", `<input name="slug" id="slug" required pattern="[a-z0-9]+(-[a-z0-9]+)*" maxlength="80" value="${esc(it.slug)}"${isNew ? "" : " readonly"}>`, isNew ? "Générée depuis le titre, modifiable." : "Non modifiable après création.")}
${post ? `<div class="grid2">${field("Date de publication", `<input type="date" name="date" required value="${esc(it.date)}">`)}${field("Heure (facultative, heure de Paris)", `<input type="time" name="time" value="${esc(it.time || "")}">`)}</div><p class="muted" id="when-hint">Une date ou une heure future programme la publication : l'article apparaîtra automatiquement, à la minute près.</p>` : field("Position dans le menu", `<input type="number" name="order" min="1" max="99" value="${esc(it.order)}">`)}
${post ? field("Tags", `<input name="tags" id="tags" maxlength="400" value="${esc(it.tags.join(", "))}" placeholder="sécurité, linux, réseau">`, "Séparés par des virgules.") + (tagList.length ? `<div class="chips" id="chips">${tagList.map((t) => `<button type="button" class="chip" data-tag="${esc(t)}">${esc(t)}</button>`).join("")}</div>` : "") : ""}
${post ? coverField(it.image, extra.media) + `<input type="hidden" name="focus" id="focus" value="${esc(it.focus || "")}"><p class="muted" id="focus-hint"${it.image ? "" : " hidden"}>Cliquez sur l'aperçu pour choisir la zone de l'image à garder visible quand elle est recadrée (accueil, en-tête).</p>` : ""}
${post ? field("Dernière vérification", `<input type="date" name="checked" value="${esc(it.checked || "")}">`, "Guides techniques : affiche « Vérifié le … ». Un avertissement « article ancien » apparaît après 12 mois.") : ""}
${post ? field("Position dans « Par où commencer »", `<input type="number" name="start" min="0" max="99" value="${esc(it.start || "")}" placeholder="vide = absent">`, "Si la page « Par où commencer » est activée (Réglages) : 1 = premier article conseillé, 2 = deuxième, etc.") : ""}
${post && !isNew ? field("Note de mise à jour (visible des lecteurs)", `<input name="change_note" maxlength="200" placeholder="Ex. Commandes mises à jour pour la version 24.04">`, `Ajoutée au journal « Mis à jour le … » affiché sous le titre.${(it.changes || []).length ? ` Déjà ${it.changes.length} entrée(s) : ${(it.changes || []).slice(-3).map((c) => esc(c[0])).join(", ")}.` : ""}`) : ""}
${post ? field("Série d'articles", `<input name="series" list="series-list" maxlength="80" value="${esc(it.series || "")}" placeholder="Ex. Durcissement Linux"><datalist id="series-list">${(extra.seriesList || []).map((x) => `<option value="${esc(x)}">`).join("")}</datalist>`, "Les articles d'une même série sont reliés par un encadré de navigation.") : ""}
${field("Résumé", `<textarea name="description" rows="3" maxlength="300" placeholder="Une ou deux phrases">${esc(it.description)}</textarea>`, "Affiché sur l'accueil et dans Google. Vide = extrait automatique.")}
${post ? `<label class="chk"><input type="checkbox" name="comments_off" value="1"${it.comments === false ? " checked" : ""}> Fermer les commentaires</label>
<label class="chk"><input type="checkbox" name="pinned" value="1"${it.pinned ? " checked" : ""}> Épingler en tête de l'accueil</label>
<label class="chk"><input type="checkbox" name="autonews" value="1"${it.autonews ? " checked" : ""}> Envoyer aux abonnés à la publication</label><p class="muted">Une fois l'article publié et inchangé depuis 10 minutes, la newsletter part toute seule (une seule fois), aux abonnés dont les sujets correspondent.</p>` : ""}
</div></details>
${canReview ? `<details${extra.review ? " open" : ""}><summary>Lien de relecture</summary><div class="stack"><p class="muted">Un lien secret permet de relire cet article (même brouillon ou programmé) avant publication. La page n'est pas indexée. Le lien expire au bout de 7 jours.${extra.review && extra.reviewExp ? ` Expire le ${esc(fmtTs(extra.reviewExp))}.` : ""}</p>
${extra.review ? `<input readonly value="${esc(extra.review)}" aria-label="Lien de relecture" class="mono"><div class="row"><button type="button" class="btn ghost sm" data-copy="${esc(extra.review)}">Copier le lien</button><button class="btn bad sm" form="relecture-form">Désactiver</button></div>` : `<button class="btn ghost sm" form="relecture-form">Créer un lien de relecture</button>`}</div></details>` : ""}
${canReview && (extra.notes || []).length ? `<details open><summary>Remarques de relecture (${extra.notes.filter((n) => !n.done).length})</summary><ul class="hist notes">${extra.notes.map((n) => `<li${n.done ? ' class="done"' : ""}><strong>${esc(n.name)}</strong> <small class="muted">${fmtTs(n.created_at * 1000)}</small>${n.quote ? `<blockquote>${esc(n.quote)}</blockquote>` : ""}<p>${esc(n.body).replace(/\n/g, "<br>")}</p><div class="row"><button class="btn ghost sm" form="note-${n.id}" name="op" value="done">${n.done ? "Rouvrir" : "Traitée"}</button><button class="btn bad sm" form="note-${n.id}" name="op" value="delete">Supprimer</button></div></li>`).join("")}</ul>${extra.notes.map((n) => `<form method="post" action="/admin/${kind}s/${esc(it.slug)}/notes" id="note-${n.id}">${csrfField(ctx.csrf)}<input type="hidden" name="id" value="${n.id}"></form>`).join("")}</details>` : ""}
${post && (extra.feedback || []).length ? `<details><summary>Retours des lecteurs (${extra.feedback.length})</summary><ul class="hist notes">${extra.feedback.map((n) => `<li><strong>${n.vote ? "👍 Utile" : "👎 Pas utile"}</strong> <small class="muted">${fmtTs(n.created_at)}</small><p>${esc(n.comment)}</p></li>`).join("")}</ul></details>` : ""}
${post && !isNew ? `<details><summary>Partage sur les réseaux</summary><div class="stack" id="kit" data-slug="${esc(it.slug)}"><p class="muted">Textes prêts à coller (rien n'est envoyé automatiquement). L'image de partage est celle de l'article, ou une carte générée.</p><div class="row"><button type="button" class="btn ghost sm" data-kit="short">Court (Mastodon, X)</button><button type="button" class="btn ghost sm" data-kit="long">Long (LinkedIn)</button><button type="button" class="btn ghost sm" data-kit="link">Lien seul</button></div><textarea id="kit-text" rows="6" readonly aria-label="Texte de partage"></textarea><div class="row"><button type="button" class="btn sm" id="kit-copy">Copier</button><a class="btn ghost sm" id="kit-img" target="_blank" rel="noopener" href="/${esc(it.slug)}/">Voir la page</a></div></div></details>` : ""}
${!isNew && (extra.versions || []).length ? `<details${extra.viewing ? " open" : ""}><summary>Historique (${extra.versions.length})</summary><ul class="hist">${extra.versions.map((v) => `<li><a href="/admin/${kind}s/${esc(it.slug)}?v=${v}"${extra.viewing === v ? ' aria-current="true"' : ""}>${fmtTs(v)}</a> <a class="muted" href="/admin/${kind}s/${esc(it.slug)}/diff?v=${v}" title="Comparer avec la version actuelle">comparer</a></li>`).join("")}</ul></details>` : ""}
<details><summary>Aide Markdown</summary><table class="help"><tbody>
<tr><td><code>## Titre</code></td><td>Titre de section</td></tr><tr><td><code>**gras**</code> <code>*italique*</code></td><td>Mise en valeur</td></tr>
<tr><td><code>[texte](https://…)</code></td><td>Lien</td></tr><tr><td><code>![légende](/media/x.png)</code></td><td>Image</td></tr>
<tr><td><code>- élément</code></td><td>Liste</td></tr><tr><td><code>&gt; citation</code></td><td>Citation</td></tr>
<tr><td><code>:::gallery</code> … <code>:::</code></td><td>Galerie : une image par ligne entre les deux</td></tr><tr><td><code>\`code\`</code></td><td>Code</td></tr><tr><td><code>&lt;!--more--&gt;</code></td><td>Fin de l'extrait</td></tr>
<tr><td><code>\`\`\`bash lines</code></td><td>Bloc de code avec numéros de ligne (le langage peut changer)</td></tr>
<tr><td><code>~~barré~~</code> <code>==surligné==</code></td><td>Barré, surligné</td></tr><tr><td><code>- [ ] à faire</code> <code>- [x] fait</code></td><td>Liste de tâches (retrait de 2 espaces = sous-liste)</td></tr><tr><td><code>texte[^1]</code> + <code>[^1]: note</code></td><td>Note de bas de page</td></tr><tr><td><kbd>Tab</kbd> / <kbd>Maj+Tab</kbd></td><td>Indenter / désindenter</td></tr><tr><td><kbd>Entrée</kbd> dans une liste</td><td>Continue la liste (ligne vide = fin)</td></tr><tr><td>Coller une adresse sur du texte sélectionné</td><td>Crée le lien</td></tr></tbody></table></details>
</aside>
</div>
</form>
${isNew || !post ? "" : `<div class="row"><a class="btn ghost" href="/admin/posts/${it.slug}/translate">Traductions</a></div>`}
${isNew ? "" : `<div class="row danger"><form method="post" action="/admin/${kind}s/${it.slug}/duplicate">${csrfField(ctx.csrf)}<button class="btn ghost">Dupliquer</button></form>
<a class="btn ghost" href="/admin/${kind}s/${it.slug}/export">Exporter en .md</a>
<form method="post" action="/admin/${kind}s/${it.slug}/delete" data-confirm="Supprimer définitivement ? (une copie reste dans l'historique)">${csrfField(ctx.csrf)}<button class="btn bad">Supprimer</button></form>
<form method="post" action="/admin/${kind}s/${it.slug}/relecture" id="relecture-form">${csrfField(ctx.csrf)}</form></div>`}`, { ...ctx, active: `${kind}s`, err });
};

// ---------- Traductions d'un article (une langue activée à la fois) ----------
export const translatePage = (ctx, it, tr, configured, lc = {}) => {
  const slug = esc(it.slug), lang = lc.lang, name = esc(lc.info?.native || lang || "");
  if (!lang) return layout(`Traduction : ${it.title}`, `<div class="bar"><h1>Traduction</h1><a class="btn ghost" href="/admin/posts/${slug}">← Retour à l'article</a></div>
<div class="card"><p>Aucune langue de traduction n'est activée. <a href="/admin/langues">Activez-en une dans Langues</a>.</p></div>`, { ...ctx, active: "posts" });
  const ICON = { published: "✔", draft: "✎", stale: "⚠", error: "✘", missing: "—" };
  const hidden = `<input type="hidden" name="lang" value="${esc(lang)}">`;
  return layout(`Traduction : ${it.title}`, `
<div class="bar"><h1>Traduction — ${name}</h1><a class="btn ghost" href="/admin/posts/${slug}">← Retour à l'article</a></div>
<div class="row filt" aria-label="Langues">${(lc.langs || []).map((l) => `<a class="tabl${l.code === lang ? " on" : ""}" href="/admin/posts/${slug}/translate?lang=${esc(l.code)}"${l.code === lang ? ' aria-current="page"' : ""}>${esc(l.native)} <span class="muted">${ICON[l.status] || ""}</span></a>`).join("")}</div>
<p class="muted">Article : <strong>${esc(it.title)}</strong> (original en ${esc(lc.def?.native || "")}). La version ${name} est publiée sur <code>/${esc(lang)}/${slug}/</code> uniquement une fois la case « Publier » cochée ; elle porte son propre <em>canonical</em> et des liens <em>hreflang</em> vers l'original et les autres langues.</p>
${lc.cell?.stale ? `<p class="flash err" role="status">⚠ L'article original a changé depuis cette traduction.${lc.cell.manual ? " Vous l'avez relue à la main : elle ne sera pas écrasée automatiquement." : " Elle sera retraduite automatiquement si la traduction automatique est activée."}</p>` : ""}
<form method="post" action="/admin/posts/${slug}/translate" class="card">${csrfField(ctx.csrf)}<input type="hidden" name="op" value="generate">${hidden}
${configured ? `<p>${tr ? `Régénérer écrase la version ${name} actuelle (y compris vos corrections).` : "Aucune traduction pour le moment."} La traduction est générée par le modèle choisi dans Langues ; le code, les liens et les images restent inchangés.</p><button class="btn"${tr ? ` data-confirm="Écraser la version ${name} actuelle ?"` : ""}>${tr ? "Régénérer" : "Générer"} la traduction</button>` : `<p class="muted">La traduction automatique n'est pas configurée : <a href="/admin/langues">choisissez un fournisseur et saisissez sa clé</a>, ou rédigez la traduction ci-dessous.</p>`}</form>
<form method="post" action="/admin/posts/${slug}/translate" class="card">${csrfField(ctx.csrf)}<input type="hidden" name="op" value="save">${hidden}
${field(`Titre (${name})`, `<input name="title" maxlength="200" required value="${esc(tr?.title || "")}">`)}
${field(`Description (${name})`, `<input name="description" maxlength="300" value="${esc(tr?.description || "")}">`)}
${field(`Contenu (Markdown, ${name})`, `<textarea name="body" rows="28" class="mono" spellcheck="true"${lc.info?.dir === "rtl" ? ' dir="rtl"' : ""}>${esc(tr?.body || "")}</textarea>`)}
<label class="chk"><input type="checkbox" name="publish" value="1"${tr && !tr.draft ? " checked" : ""}> Publier la version ${name}</label>
<div class="row"><button class="btn">Enregistrer</button></div></form>
${tr ? `<form method="post" action="/admin/posts/${slug}/translate" data-confirm="Supprimer la version ${name} ?">${csrfField(ctx.csrf)}<input type="hidden" name="op" value="delete">${hidden}<button class="btn bad">Supprimer la traduction</button></form>` : ""}`, { ...ctx, active: "posts" });
};

// ---------- Commentaires ----------
export const commentsPage = (ctx, rows, o = { status: "all", term: "", page: 1, pages: 1, total: 0, counts: {} }) => {
  const c = o.counts || {}, all = (c.pending || 0) + (c.approved || 0) + (c.spam || 0);
  const url = (p) => "/admin/comments?" + new URLSearchParams({ ...(o.status !== "all" ? { s: o.status } : {}), ...(o.term ? { q: o.term } : {}), ...(p > 1 ? { p: String(p) } : {}) }).toString();
  const tab = (key, label, n) => `<a class="tabl${o.status === key ? " on" : ""}" href="/admin/comments${key === "all" ? "" : "?s=" + key}"${o.status === key ? ' aria-current="page"' : ""}>${label} <span class="muted">(${n || 0})</span></a>`;
  return layout("Commentaires", `
<div class="bar"><h1>Commentaires</h1><div class="row"><a class="btn ghost sm" href="/admin/readers">Lecteurs</a><a class="btn ghost sm" href="/admin/comments/export?fmt=csv">Exporter</a></div></div>
<p class="muted kbhint">Raccourcis : <kbd>j</kbd>/<kbd>k</kbd> naviguer · <kbd>a</kbd> approuver · <kbd>s</kbd> spam · <kbd>d</kbd> supprimer · <kbd>r</kbd> répondre · <kbd>x</kbd> sélectionner</p>
<div class="row filt">${tab("all", "Tous", all)}${tab("pending", "En attente", c.pending)}${tab("approved", "Publiés", c.approved)}${tab("spam", "Spam", c.spam)}
<form method="get" action="/admin/comments" class="row grow" role="search">${o.status !== "all" ? `<input type="hidden" name="s" value="${esc(o.status)}">` : ""}<input type="search" name="q" maxlength="80" value="${esc(o.term)}" placeholder="Rechercher (nom, e-mail, texte, article)" aria-label="Rechercher"><button class="btn ghost sm">Chercher</button></form></div>
<form method="post" action="/admin/comments/bulk" id="bulk">${csrfField(ctx.csrf)}
<div class="row bulkbar"><label class="chk"><input type="checkbox" id="sel-all"> Tout sélectionner</label>
<button class="btn sm" name="act" value="approve">Approuver la sélection</button>
<button class="btn ghost sm" name="act" value="spam">Marquer comme spam</button>
<button class="btn bad sm" name="act" value="delete" data-confirm="Supprimer les commentaires sélectionnés (et leurs réponses) ?">Supprimer la sélection</button>
${o.status === "spam" && (c.spam || 0) ? `<button class="btn bad sm" name="act" value="purge" data-confirm="Supprimer définitivement tout le spam ?">Vider le spam</button>` : ""}
<span class="muted">${o.total} résultat${o.total > 1 ? "s" : ""}</span></div></form>
${rows.map((c) => `<article class="card cm${c.status === "pending" ? " pend" : c.status === "spam" ? " isspam" : ""}${c.parent_id ? " isreply" : ""}" tabindex="-1" data-id="${c.id}"><div class="meta"><label class="chk"><input type="checkbox" name="ids" value="${c.id}" form="bulk" aria-label="Sélectionner"></label><strong>${esc(c.name)}</strong> ${c.is_author ? '<span class="pill ok">auteur</span>' : ""} ${c.email ? `<a href="/admin/readers?e=${encodeURIComponent(c.email)}" title="Fiche du lecteur">&lt;${esc(c.email)}&gt;</a>` : ""} · sur <a href="/${esc(c.slug)}/#c${c.id}" target="_blank" rel="noopener"><code>${esc(c.slug)}</code></a> <a class="muted" href="/admin/comments?q=${encodeURIComponent(c.slug)}" title="Voir tous les commentaires de cet article">filtrer</a>${c.parent_id ? " · réponse" : ""} <span class="pill ${c.status === "approved" ? "ok" : "warn"}">${c.status === "approved" ? "publié" : c.status === "spam" ? "spam" : "en attente"}</span>${c.notify ? ' <span title="Notifié des réponses">🔔</span>' : ""}<time class="muted when" datetime="${new Date(c.created_at * 1000).toISOString()}">${new Date(c.created_at * 1000).toLocaleString("fr-FR", { dateStyle: "medium", timeStyle: "short" })}</time></div>
<blockquote class="cbody">${esc(c.body).replace(/\n/g, "<br>")}</blockquote>
<div class="row cact">${c.status === "pending" ? `<form method="post" action="/admin/comments/${c.id}/approve">${csrfField(ctx.csrf)}<button class="btn sm">Approuver</button></form>` : ""}
${c.status !== "spam" ? `<form method="post" action="/admin/comments/${c.id}/spam">${csrfField(ctx.csrf)}<button class="btn ghost sm">Spam</button></form>` : ""}
<form method="post" action="/admin/comments/${c.id}/delete" data-confirm="Supprimer ce commentaire (et ses réponses) ?">${csrfField(ctx.csrf)}<button class="btn bad sm">Supprimer</button></form>
<details class="reply"><summary>Modifier</summary><form method="post" action="/admin/comments/${c.id}/edit" class="stack">${csrfField(ctx.csrf)}<input name="name" maxlength="60" required value="${esc(c.name)}" aria-label="Nom"><textarea name="body" rows="4" maxlength="2000" required aria-label="Message">${esc(c.body)}</textarea><button class="btn ghost">Enregistrer la modification</button></form></details>
${c.is_author ? "" : `<details class="reply"><summary>Répondre en tant qu'auteur</summary><form method="post" action="/admin/comments/${c.id}/reply" class="stack">${csrfField(ctx.csrf)}<textarea name="body" rows="3" maxlength="2000" required></textarea><button class="btn">Publier la réponse</button></form></details>`}</div>
</article>`).join("") || `<p class="muted">Aucun commentaire.</p>`}
${o.pages > 1 ? `<nav class="row pager" aria-label="Pages">${o.page > 1 ? `<a class="btn ghost sm" href="${url(o.page - 1)}">← Précédent</a>` : ""}<span class="muted">Page ${o.page} / ${o.pages}</span>${o.page < o.pages ? `<a class="btn ghost sm" href="${url(o.page + 1)}">Suivant →</a>` : ""}</nav>` : ""}`, { ...ctx, active: "comments" });
};

// ---------- Médias ----------
const kb = (n) => (n < 1024 * 1024 ? `${Math.max(1, Math.round(n / 1024))} Ko` : `${(n / 1048576).toFixed(1)} Mo`);
const USAGE_HREF = { post: (r) => `/admin/posts/${r.slug}`, page: (r) => `/admin/pages/${r.slug}`, album: (r) => `/admin/albums/${r.slug}`, site: () => "/admin/settings", widget: () => "/admin/widgets" };
const USAGE_LABEL = { post: "Article", page: "Page", album: "Album", site: "Réglages", widget: "Widget" };
export const mediaPage = (ctx, files, usage = new Map(), o = {}) => {
  const f = o.filter || "all", q = o.q || "", order = o.order || "recent", total = o.total || { n: files.length, bytes: 0, unused: 0, unusedBytes: 0 };
  const tab = (key, label, n) => `<a class="tabl${f === key ? " on" : ""}" href="/admin/media?${new URLSearchParams({ ...(key !== "all" ? { f: key } : {}), ...(q ? { q } : {}), ...(order !== "recent" ? { o: order } : {}) })}"${f === key ? ' aria-current="page"' : ""}>${label} <span class="muted">(${n})</span></a>`;
  const card = (m) => {
    const use = usage.get(m.name) || [];
    const names = use.map((r) => `${USAGE_LABEL[r.kind]} « ${r.title} »`).join(", ");
    const confirm = use.length
      ? `Cette image est utilisée dans : ${names}.\nElle sera aussi retirée de ces contenus (une version précédente de chaque article reste dans l'historique). Supprimer ?`
      : "Supprimer cette image ?";
    return `<figure class="media${use.length ? "" : " unused"}" data-name="${esc(m.name)}" data-used="${use.length}" data-dim="${m.w ? `${m.w}×${m.h}` : ""}" data-size="${kb(m.size)}"><div class="mwrap"><a class="mthumb" href="/admin/media/file/${esc(m.name)}" data-view title="Agrandir"><img src="/admin/media/file/${esc(m.thumb || m.name)}" alt="${esc(m.alt || "")}" loading="lazy" width="320" height="240"></a>
<label class="msel" title="Sélectionner"><input type="checkbox" data-gal="${esc(m.name)}" data-alt="${esc(m.alt || "")}" aria-label="Sélectionner ${esc(m.name)}"></label>
<span class="mbadge ${use.length ? "ok" : "warn"}" title="${use.length ? esc(`Utilisée dans : ${names}`) : "Aucun contenu n'utilise cette image"}">${use.length ? `Utilisée ×${use.length}` : "Non utilisée"}</span>
<span class="msize">${kb(m.size)}${m.orig && m.orig > m.size ? ` · −${Math.round((1 - m.size / m.orig) * 100)} %` : ""}</span></div><figcaption>
<code class="mname" title="${esc(m.name)}">${esc(m.name)}</code>
<small class="muted">${m.w ? `${m.w}×${m.h}` : ""}</small>
<form method="post" action="/admin/media/${m.name}/alt" class="alt-form">${csrfField(ctx.csrf)}<input name="alt" maxlength="200" value="${esc(m.alt || "")}" placeholder="Description (accessibilité, légende)" aria-label="Description de ${esc(m.name)}" data-autosave><button class="btn ghost sm" hidden>OK</button></form>
${use.length ? `<div class="usage" title="${esc(names)}">${use.map((r) => `<a href="${esc(USAGE_HREF[r.kind](r))}">${esc(r.title)}</a>`).join(" · ")}</div>` : ""}
<div class="mact"><button type="button" class="btn ghost sm" data-copy="![${esc(m.alt || "")}](/media/${esc(m.name)})" title="Copier le code Markdown de l'image">Markdown</button><button type="button" class="btn ghost sm" data-copy="/media/${esc(m.name)}" title="Copier l'adresse de l'image">URL</button>
<form method="post" action="/admin/media/${m.name}/delete" data-confirm="${esc(confirm)}">${csrfField(ctx.csrf)}<button class="btn ghost sm mdel" aria-label="Supprimer ${esc(m.name)}" title="Supprimer">🗑</button></form></div></figcaption></figure>`;
  };
  return layout("Médias", `
<div class="bar"><h1>Médias</h1><div class="row"><a class="btn ghost" href="/admin/albums">Albums</a><label class="btn">+ Ajouter des images<input id="media-file" type="file" accept="image/png,image/jpeg,image/webp,image/gif" multiple hidden></label></div></div>
<p class="muted">${total.n} image${total.n > 1 ? "s" : ""} · ${kb(total.bytes)} · ${total.unused} non utilisée${total.unused > 1 ? "s" : ""}${total.unused ? ` (${kb(total.unusedBytes)})` : ""}. Les photos sont redimensionnées, converties en WebP et AVIF et nettoyées de leurs métadonnées (position GPS comprise). Une même image envoyée deux fois n'est stockée qu'une fois.</p>
<p id="upstatus" class="muted" role="status"></p>
<div class="row filt">${tab("all", "Toutes", total.n)}${tab("used", "Utilisées", total.n - total.unused)}${tab("unused", "Non utilisées", total.unused)}
<form method="get" action="/admin/media" class="row grow" role="search">${f !== "all" ? `<input type="hidden" name="f" value="${esc(f)}">` : ""}<input type="search" name="q" maxlength="80" value="${esc(q)}" placeholder="Rechercher (nom, description)" aria-label="Rechercher">
<select name="o" aria-label="Tri" class="sortsel"><option value="recent"${order === "recent" ? " selected" : ""}>Plus récentes</option><option value="old"${order === "old" ? " selected" : ""}>Plus anciennes</option><option value="name"${order === "name" ? " selected" : ""}>Nom</option><option value="size"${order === "size" ? " selected" : ""}>Poids décroissant</option></select><button class="btn ghost sm">Appliquer</button></form></div>
<div class="row mtools"><label class="chk"><input type="checkbox" id="sel-all"> Tout sélectionner</label><span class="muted" id="gal-count" aria-live="polite"></span>
<div class="dens" role="group" aria-label="Taille des vignettes"><button type="button" class="btn ghost sm" data-dens="s" title="Petites vignettes">S</button><button type="button" class="btn ghost sm" data-dens="m" title="Vignettes moyennes">M</button><button type="button" class="btn ghost sm" data-dens="l" title="Grandes vignettes">L</button></div>
<details class="tools"><summary class="btn ghost sm">Outils</summary><div class="toolmenu">
<form method="post" action="/admin/media/regenerate" data-confirm="Régénérer toutes les déclinaisons et versions AVIF des images ? Cela peut prendre une minute.">${csrfField(ctx.csrf)}<button class="btn ghost sm">Régénérer les déclinaisons</button></form>
${total.unused ? `<form method="post" action="/admin/media/purge-unused" data-confirm="Supprimer définitivement les ${total.unused} image(s) non utilisée(s) (${kb(total.unusedBytes)}) ?">${csrfField(ctx.csrf)}<button class="btn bad sm">Supprimer les ${total.unused} non utilisée(s)</button></form>` : ""}</div></details></div>
<div class="selbar" id="selbar" hidden role="toolbar" aria-label="Actions sur la sélection"><strong id="selcount"></strong>
<button type="button" class="btn sm" id="gal-copy">Copier en galerie</button><button type="button" class="btn ghost sm" id="md-copy">Copier le Markdown</button><button type="button" class="btn bad sm" id="bulk-del">Supprimer</button><button type="button" class="btn ghost sm" id="sel-clear">Annuler</button></div>
<div class="dropzone" id="dropzone" hidden>Déposez vos images ici pour les envoyer</div>
<div class="grid-media">${files.map(card).join("") || `<p class="muted">Aucune image${q || f !== "all" ? " pour ce filtre" : " pour le moment"}.</p>`}</div>
${(o.pages || 1) > 1 ? `<nav class="row pager" aria-label="Pages">${o.page > 1 ? `<a class="btn ghost sm" href="/admin/media?${new URLSearchParams({ ...(f !== "all" ? { f } : {}), ...(q ? { q } : {}), ...(order !== "recent" ? { o: order } : {}), ...(o.page > 2 ? { p: String(o.page - 1) } : {}) })}">← Précédent</a>` : ""}<span class="muted">Page ${o.page} / ${o.pages}</span>${o.page < o.pages ? `<a class="btn ghost sm" href="/admin/media?${new URLSearchParams({ ...(f !== "all" ? { f } : {}), ...(q ? { q } : {}), ...(order !== "recent" ? { o: order } : {}), p: String(o.page + 1) })}">Suivant →</a>` : ""}</nav>` : ""}`, { ...ctx, active: "media" });
};


// ---------- Albums ----------
export const albumsPage = (ctx, albums) => layout("Albums", `
<div class="bar"><h1>Albums</h1><a class="btn" href="/admin/albums/new">+ Nouvel album</a></div>
<p class="muted">Un album regroupe des images de la médiathèque et devient une page publique avec visionneuse (<code>/albums/nom/</code>). Ajoutez « Albums » au menu depuis la page Menu.</p>
<table class="tbl"><thead><tr><th>Album</th><th>Photos</th><th>Adresse</th></tr></thead><tbody>
${albums.map((a) => `<tr><td data-l="Album"><div class="alb-row">${a.cover ? `<img src="/admin/media/file/${esc(a.cover)}" alt="" width="64" height="48" loading="lazy">` : ""}<a href="/admin/albums/${a.slug}">${esc(a.title)}</a></div></td><td data-l="Photos">${a.images.length}</td><td data-l="Adresse"><a href="/albums/${a.slug}/" target="_blank" rel="noopener">/albums/${a.slug}/ ↗</a></td></tr>`).join("") || `<tr><td colspan="3" class="muted">Aucun album pour le moment.</td></tr>`}
</tbody></table>`, { ...ctx, active: "albums" });

export const albumEditPage = (ctx, a, isNew, media, err) => layout(isNew ? "Nouvel album" : a.title, `
<div class="bar"><h1>${isNew ? "Nouvel album" : "Album"}</h1></div>
<form method="post" action="/admin/albums/save" class="card" id="alb-form" data-lib="${esc(JSON.stringify(media.map((m) => ({ n: m.name, t: m.thumb || m.name, a: m.alt || "" }))))}" data-sel="${esc(JSON.stringify(a.images))}" data-caps="${esc(JSON.stringify(a.captions || {}))}">${csrfField(ctx.csrf)}
<input type="hidden" name="isNew" value="${isNew ? "1" : "0"}">
<div class="grid2">
${field("Titre", `<input name="title" id="alb-title" required maxlength="80" value="${esc(a.title)}">`)}
${field("Adresse (slug)", `<input name="slug" id="alb-slug" required pattern="[a-z0-9]+(-[a-z0-9]+)*" maxlength="80" value="${esc(a.slug)}"${isNew ? "" : " readonly"}>`)}
</div>
${field("Description", `<input name="description" maxlength="300" value="${esc(a.description)}">`)}
${field("Mise en page de l'album", `<select name="layout">${[["grid", "Grille régulière"], ["mosaic", "Mosaïque (hauteurs libres)"], ["large", "Grandes images (une par ligne)"]].map(([k, l]) => `<option value="${k}"${(a.layout || "grid") === k ? " selected" : ""}>${l}</option>`).join("")}</select>`, "Choisissez le rendu sur la page publique de l'album.")}
<textarea name="images" id="alb-images" hidden></textarea><textarea name="captions" id="alb-captions" hidden></textarea><input type="hidden" name="cover" id="alb-cover" value="${esc(a.cover)}">
<div class="alb"><div><h2>Dans l'album <small class="muted" id="alb-count"></small></h2><p class="muted">Glissez les images pour les réordonner (ou ▲ ▼). ★ = couverture. La légende est facultative ; sinon la description de l'image est utilisée.</p><div class="row"><button type="button" class="btn ghost sm" id="alb-clear">Tout retirer</button></div><div class="alb-list" id="alb-list"></div></div>
<div><h2>Médiathèque</h2><p class="muted">Cliquez sur une image pour l'ajouter. <a href="/admin/media">Envoyer de nouvelles images</a></p><div class="row"><button type="button" class="btn ghost sm" id="alb-all">Tout ajouter</button></div><div class="alb-lib" id="alb-lib"></div></div></div>
<button class="btn">Enregistrer l'album</button></form>
${isNew ? "" : `<form method="post" action="/admin/albums/${a.slug}/delete" class="danger" data-confirm="Supprimer cet album (les images restent dans la médiathèque) ?">${csrfField(ctx.csrf)}<button class="btn bad">Supprimer l'album</button></form>`}`, { ...ctx, active: "albums", err });

// ---------- Newsletter ----------
const NL_PER = 25, nlPage = (d) => Math.min(Math.max(1, Math.ceil(d.subs.length / NL_PER)), Math.max(1, Number(d.p) || 1));
export const newsletterPage = (ctx, d) => {
  const f = d.filter || "all", q = d.q || "", c = d.counts || { active: 0, pending: 0, recent: 0 };
  const last = d.posts.map((p) => p.sent).filter((x) => x && x.status === "sent").sort((a, b) => b.sent_at - a.sent_at)[0];
  const tab = (key, label, n) => `<a class="tabl${f === key ? " on" : ""}" href="/admin/newsletter?${new URLSearchParams({ ...(key !== "all" ? { s: key } : {}), ...(q ? { q } : {}) })}"${f === key ? ' aria-current="page"' : ""}>${label} <span class="muted">(${n})</span></a>`;
  const status = (p) => !p.sent ? `<span class="pill warn">non envoyé · ${p.aud} destinataire${p.aud > 1 ? "s" : ""}</span>`
    : p.sent.status === "scheduled" ? `<span class="pill sched">programmé le ${new Date(p.sent.scheduled_at * 1000).toLocaleString("fr-FR")}</span>`
    : p.sent.status === "sending" ? '<span class="pill sched">envoi en cours…</span>'
    : `<span class="pill ok">envoyé le ${new Date(p.sent.sent_at * 1000).toLocaleDateString("fr-FR")} à ${p.sent.sent_count} abonné${p.sent.sent_count > 1 ? "s" : ""}</span> <span class="pill" title="Ouvertures estimées : certains clients bloquent ou préchargent les images">${p.opens || 0} ouverture${(p.opens || 0) > 1 ? "s" : ""}</span> <span class="pill">${p.clicks} clic${p.clicks > 1 ? "s" : ""}${p.sent.sent_count ? ` (${Math.round((100 * p.clicks) / p.sent.sent_count)} %)` : ""}</span>`;
  const actions = (p) => `<div class="nl-act"><form method="post" action="/admin/newsletter/send">${csrfField(ctx.csrf)}<input type="hidden" name="slug" value="${p.slug}"><input type="hidden" name="test" value="1"><button class="btn ghost sm">M'envoyer un test</button></form><a class="btn ghost sm" href="/admin/newsletter/preview/${esc(p.slug)}" target="_blank" rel="noopener">Aperçu ↗</a>
${p.sent?.status === "scheduled" ? `<form method="post" action="/admin/newsletter/cancel">${csrfField(ctx.csrf)}<input type="hidden" name="slug" value="${p.slug}"><button class="btn bad sm">Annuler la programmation</button></form>`
    : p.sent ? "" : `<form method="post" action="/admin/newsletter/send" class="nl-send" data-confirm="Envoyer (ou programmer) cet article aux abonnés confirmés ?">${csrfField(ctx.csrf)}<input type="hidden" name="slug" value="${p.slug}"><label class="f"><span>Quand ? (vide = maintenant)</span><input type="datetime-local" name="when" aria-label="Programmer l'envoi (vide = immédiat)"></label><label class="chk"><input type="checkbox" name="everyone" value="1"> Envoyer à tous (ignorer les sujets choisis)</label><button class="btn sm" data-now="Envoyer maintenant" data-later="Programmer l'envoi">Envoyer maintenant</button></form>`}</div>`;
  return layout("Newsletter", `
<h1>Newsletter</h1>
${d.enabled ? "" : `<p class="flash err">La newsletter est désactivée : le formulaire d'inscription n'apparaît pas sur le site. Activez-la dans <a href="/admin/settings">Réglages</a> (le jeton SMTP doit être configuré).</p>`}
${d.sending ? '<p class="flash ok" role="status"><strong>Envoi en cours…</strong> un message toutes les 1,5 s, la page peut être fermée.</p>' : ""}
<div class="kpis"><div class="card"><strong>${c.active}</strong><span class="muted">abonné${c.active > 1 ? "s" : ""} confirmé${c.active > 1 ? "s" : ""}</span></div><div class="card"><strong>${c.pending}</strong><span class="muted">en attente de confirmation</span></div><div class="card"><strong>${c.recent}</strong><span class="muted">nouvelle${c.recent > 1 ? "s" : ""} inscription${c.recent > 1 ? "s" : ""} (30 jours)</span></div><div class="card"><strong>${c.unsub || 0}</strong><span class="muted">désinscription${c.unsub > 1 ? "s" : ""} (30 jours)</span></div><div class="card"><strong>${last ? new Date(last.sent_at * 1000).toLocaleDateString("fr-FR") : "—"}</strong><span class="muted">dernier envoi</span></div></div>
<h2>Envoyer un article par e-mail</h2>
<p class="muted">Seuls les abonnés confirmés reçoivent l'e-mail. Chaque article ne peut être envoyé qu'une fois : faites d'abord un test pour vérifier le rendu.</p>
<div class="nl-list">${d.posts.map((p, i) => `${i === 5 ? `<details class="nl-more"><summary class="btn ghost sm">Afficher les ${d.posts.length - 5} articles suivants</summary>` : ""}<div class="card nl-item"><div class="nl-head"><div><a href="/admin/posts/${esc(p.slug)}"><strong>${esc(p.title)}</strong></a><br><small class="muted">${p.date}</small></div>${status(p)}</div>${actions(p)}</div>`).join("")}${d.posts.length > 5 ? "</details>" : ""}${d.posts.length ? "" : '<p class="muted">Aucun article publié.</p>'}</div>
<details class="card imp"><summary><strong>Importer des abonnés</strong> <span class="muted">(liste d'adresses ou fichier CSV)</span></summary>
<form method="post" action="/admin/newsletter/import" class="stack">${csrfField(ctx.csrf)}
<label class="f"><span>Adresses e-mail (une par ligne, ou séparées par des virgules ou des points-virgules)</span><textarea name="emails" id="imp-emails" rows="6" maxlength="30000" class="mono" placeholder="lecteur@exemple.fr"></textarea></label>
<label class="btn ghost sm" for="imp-file">Charger un fichier .csv ou .txt</label><input type="file" id="imp-file" accept=".csv,.txt,text/csv,text/plain" hidden>
<label class="chk"><input type="checkbox" name="consent" value="1" required> Je certifie que ces personnes ont demandé à recevoir la newsletter.</label>
<p class="muted">Chaque adresse reçoit un e-mail de confirmation (double inscription) et ne devient abonnée qu'après avoir cliqué. 300 adresses maximum par import ; les doublons et les adresses invalides sont ignorés.</p>
<div class="row"><button class="btn">Importer et envoyer les confirmations</button></div></form></details>
${d.topics?.length ? `<div class="card"><h2>Sujets choisis par les abonnés</h2><p class="muted">À l'inscription, un lecteur peut choisir des sujets (tags). Un abonné sans choix reçoit tout ; sinon, il ne reçoit que les articles dont un tag correspond (sauf envoi « à tous »). Les clics comptent le nombre de fois où le bouton de l'e-mail a été ouvert : aucun identifiant n'est conservé.</p><div class="tags">${d.topics.map(([t, n]) => `<span class="pill">${esc(t)} · ${n}</span>`).join("")}</div></div>` : ""}
<div class="bar"><h2>Abonnés</h2><div class="row"><a class="btn ghost sm" href="/admin/newsletter/export">Exporter en CSV</a>${c.remindable ? `<form method="post" action="/admin/newsletter/remind" data-confirm="Envoyer un rappel de confirmation aux ${c.remindable} inscription(s) en attente depuis plus d'un jour ? (un seul rappel par adresse)">${csrfField(ctx.csrf)}<button class="btn ghost sm">Relancer ${c.remindable} en attente</button></form>` : ""}${c.pending ? `<form method="post" action="/admin/newsletter/purge-pending" data-confirm="Supprimer les ${c.pending} inscription(s) non confirmée(s) ?">${csrfField(ctx.csrf)}<button class="btn bad sm">Supprimer les ${c.pending} en attente</button></form>` : ""}</div></div>
<div class="row filt">${tab("all", "Tous", c.active + c.pending)}${tab("active", "Confirmés", c.active)}${tab("pending", "En attente", c.pending)}
<form method="get" action="/admin/newsletter" class="row grow" role="search">${f !== "all" ? `<input type="hidden" name="s" value="${esc(f)}">` : ""}<input type="search" name="q" maxlength="80" value="${esc(q)}" placeholder="Rechercher une adresse" aria-label="Rechercher"><button class="btn ghost sm">Rechercher</button></form></div>
<table class="tbl wide"><thead><tr><th>E-mail</th><th>Statut</th><th>Sujets</th><th>Inscrit le</th><th></th></tr></thead><tbody>
${d.subs.slice((nlPage(d) - 1) * NL_PER, nlPage(d) * NL_PER).map((s) => `<tr><td data-l="E-mail">${esc(s.email)}</td><td data-l="Sujets">${s.interests ? esc(s.interests.split(",").join(", ")) : '<span class="muted">tous</span>'}</td><td data-l="Statut"><span class="pill ${s.status === "active" ? "ok" : "warn"}">${s.status === "active" ? "confirmé" : "en attente"}</span></td><td data-l="Inscrit le">${new Date(s.created_at * 1000).toLocaleDateString("fr-FR")}</td>
<td><form method="post" action="/admin/newsletter/${s.id}/delete" data-confirm="Supprimer cet abonné ?">${csrfField(ctx.csrf)}<button class="btn bad sm">Supprimer</button></form></td></tr>`).join("") || `<tr><td colspan="5" class="muted">${q || f !== "all" ? "Aucun abonné pour ce filtre." : "Aucun abonné pour le moment."}</td></tr>`}
</tbody></table>
${d.subs.length > NL_PER ? `<nav class="row pager" aria-label="Pages">${nlPage(d) > 1 ? `<a class="btn ghost sm" href="/admin/newsletter?${new URLSearchParams({ ...(f !== "all" ? { s: f } : {}), ...(q ? { q } : {}), ...(nlPage(d) > 2 ? { p: String(nlPage(d) - 1) } : {}) })}">← Précédent</a>` : ""}<span class="muted">Page ${nlPage(d)} / ${Math.ceil(d.subs.length / NL_PER)} · ${d.subs.length} abonnés</span>${nlPage(d) * NL_PER < d.subs.length ? `<a class="btn ghost sm" href="/admin/newsletter?${new URLSearchParams({ ...(f !== "all" ? { s: f } : {}), ...(q ? { q } : {}), p: String(nlPage(d) + 1) })}">Suivant →</a>` : ""}</nav>` : ""}
${d.subs.length >= 500 ? '<p class="muted">Seuls les 500 plus récents sont affichés : utilisez la recherche ou l\'export CSV.</p>' : ""}`, ctx);
};


// ---------- Menu ----------
export const menuPage = (ctx, text, pages, err) => layout("Menu", `
<h1>Menu du site</h1>
<form method="post" action="/admin/menu" class="card" id="menu-form">${csrfField(ctx.csrf)}
<p class="muted">Construisez votre menu : ajoutez des entrées, réordonnez avec ▲ ▼, et utilisez ⇥ pour en faire un sous-menu de l'entrée précédente.</p>
<div id="menu-builder" data-pages="${esc(JSON.stringify(pages))}"></div>
<div class="row" id="menu-add"></div>
<textarea name="menu" id="menu-text" rows="14" class="mono">${esc(text)}</textarea>
<button class="btn">Enregistrer le menu</button></form>`, { ...ctx, err });

// ---------- Réglages ----------
const ACCENTS = [["vert", "Vert (défaut)"], ["bleu", "Bleu"], ["cyan", "Cyan"], ["violet", "Violet"], ["orange", "Orange"], ["rouge", "Rouge"]];
export const settingsPage = (ctx, s, err, x = {}) => {
  const rc = s.recaptcha || {}, ad = s.adsense || {}, cm = s.comments || {};
  return layout("Réglages", `
<h1>Réglages du site</h1>
<div class="card"><h2>Logo</h2>
<div class="row"><span class="logo-prev">${s.logo ? `<img src="/admin/logo?v=${esc(s.logo)}" alt="Logo actuel" height="48">` : '<span class="muted">Aucun logo : le nom du site est affiché.</span>'}</span>
<label class="btn ghost">${s.logo ? "Remplacer" : "Ajouter"} le logo (PNG, JPEG ou WebP, 1 Mo max)<input id="logo-file" type="file" accept="image/png,image/jpeg,image/webp" hidden></label>
${s.logo ? `<form method="post" action="/admin/settings/logo-delete" data-confirm="Retirer le logo ?">${csrfField(ctx.csrf)}<button class="btn bad sm">Retirer</button></form>` : ""}</div>
<p class="muted">Affiché dans l'en-tête, les métadonnées sociales (Open Graph) et les données structurées. Privilégiez un fond transparent, environ 200×200 px.</p></div>
<form method="post" action="/admin/settings" class="card">${csrfField(ctx.csrf)}
<h2>Général</h2>
<div class="grid2">
${field("Titre du blog", `<input name="title" required maxlength="80" value="${esc(s.title)}">`)}
${field("Nom de l'auteur", `<input name="author" maxlength="60" value="${esc(s.author || "")}">`, "Vide = nom du compte administrateur.")}
</div>
${field("Description (sous le titre)", `<input name="description" maxlength="200" value="${esc(s.description)}">`)}
<h2>Apparence</h2>
${coverField(s.headerImage, x.media, "header_image", "Image d'en-tête (bannière sous le titre, aussi utilisée comme image de partage par défaut)")}
<fieldset class="acc"><legend>Couleur d'accentuation</legend>${ACCENTS.map(([k, l]) => `<label class="swatch"><input type="radio" name="accent" value="${k}"${(s.accent || "vert") === k ? " checked" : ""}><span class="sw sw-${k}" aria-hidden="true"></span>${l}</label>`).join("")}</fieldset>
<h2>Affichage</h2>
<div class="grid2">
${field("Articles par page (accueil, tags)", `<input type="number" name="perPage" min="1" max="50" value="${esc(s.perPage ?? 6)}">`)}
${field("Articles dans le widget « Récents »", `<input type="number" name="recent" min="1" max="15" value="${esc(s.recent ?? 5)}">`)}
</div>
<label class="chk"><input type="checkbox" name="newsletter" value="1"${s.newsletter ? " checked" : ""}> Activer l'inscription à la newsletter (nécessite le jeton SMTP)</label>
<h2>Fonctionnalités optionnelles</h2>
<label class="chk"><input type="checkbox" name="start_on" value="1"${s.features?.start?.enabled ? " checked" : ""}> Page « Par où commencer » (<code>/commencer/</code>) : liste des articles qui ont une position dans l'éditeur</label>
${field("Introduction de la page « Par où commencer »", `<textarea name="start_intro" rows="2" maxlength="500">${esc(s.features?.start?.intro || "")}</textarea>`, "Ajoutez /commencer/ au menu pour la rendre visible.")}
<label class="chk"><input type="checkbox" name="suggest_on" value="1"${s.features?.suggest ? " checked" : ""}> Suggestions dans la barre de recherche pendant la frappe</label>
<label class="chk"><input type="checkbox" name="helpful_on" value="1"${s.features?.helpful ? " checked" : ""}> « Cet article vous a aidé ? » en fin d'article (retours visibles dans l'éditeur)</label>
<label class="chk"><input type="checkbox" name="b_on" value="1"${s.blocks?.enabled ? " checked" : ""}> Blocs réutilisables</label>
${field("Blocs", `<textarea name="b_text" rows="8" class="mono" maxlength="20000" placeholder="=== prerequis ===&#10;**Prérequis :** un serveur Linux…&#10;&#10;=== attention ===&#10;> ⚠️ Faites une sauvegarde avant.">${esc(s.blocks?.text || "")}</textarea>`, "Une ligne « === nom === » (a-z, 0-9, tirets) puis le Markdown du bloc. Dans un article : {{bloc:nom}}. Modifier un bloc met à jour tous les articles.")}
<label class="chk"><input type="checkbox" name="g_on" value="1"${s.glossary?.enabled ? " checked" : ""}> Glossaire (info-bulle sur la première occurrence de chaque terme, page <code>/glossaire/</code>)</label>
${field("Termes", `<textarea name="g_text" rows="6" class="mono" maxlength="20000" placeholder="TOTP | Mot de passe à usage unique basé sur l'heure">${esc((s.glossary?.items || []).map((g) => `${g.t} | ${g.d}`).join("\n"))}</textarea>`, "Un terme par ligne : Terme | définition (200 caractères max).")}
${field("Redirections", `<textarea name="r_text" rows="4" class="mono" maxlength="30000" placeholder="/ancienne-adresse/ | /nouvelle-adresse/">${esc((s.redirects || []).map((r) => `${r.from} | ${r.to}`).join("\n"))}</textarea>`, "Une par ligne : ancienne adresse | nouvelle adresse (chemin ou https://). Générées comme pages de redirection à chaque régénération du site ; ignorées si l'ancienne adresse existe déjà.")}
<h2>Mode maintenance</h2>
<label class="chk"><input type="checkbox" name="m_on" value="1"${s.maintenance?.enabled ? " checked" : ""}> Mettre le site public en maintenance (page 503 ; l'administration reste accessible)</label>
${field("Message affiché (300 caractères max)", `<input name="m_msg" maxlength="300" value="${esc(s.maintenance?.message || "")}" placeholder="Maintenance en cours. Le site revient très bientôt.">`, "Les moteurs de recherche reçoivent un code 503 temporaire : pas d'impact sur le référencement pour une courte durée.")}
<h2>Bandeau d'annonce</h2>
<label class="chk"><input type="checkbox" name="a_on" value="1"${s.announce?.enabled ? " checked" : ""}> Afficher un bandeau en haut du site</label>
${field("Message (200 caractères max)", `<input name="a_text" maxlength="200" value="${esc(s.announce?.text || "")}">`)}
${field("Lien (facultatif)", `<input name="a_url" maxlength="300" placeholder="https://… ou /mon-article/" value="${esc(s.announce?.url || "")}">`)}
<div class="grid2">${field("Du (facultatif)", `<input type="date" name="a_from" value="${esc(s.announce?.from || "")}">`)}${field("Au (facultatif, inclus)", `<input type="date" name="a_to" value="${esc(s.announce?.to || "")}">`, "Le site est régénéré chaque nuit : le bandeau disparaît le lendemain de cette date.")}</div>
<h2>Contenu et relecture</h2>
<div class="grid2">${field("Article « à revérifier » après (mois)", `<input type="number" name="stale_months" min="3" max="60" value="${esc(s.staleMonths ?? 12)}">`, "Badge dans la liste des articles et avertissement « article ancien » sur le site.")}${field("Durée des liens de relecture (jours, 0 = sans limite)", `<input type="number" name="review_days" min="0" max="365" value="${esc(s.reviewDays ?? 7)}">`, "S'applique aux nouveaux liens.")}</div>
<label class="chk"><input type="checkbox" name="link_check" value="1"${s.linkCheck ? " checked" : ""}> Contrôler chaque semaine les liens externes des articles (désactivé par défaut ; résultat dans Qualité, résumé par e-mail si des liens sont cassés)</label>
<label class="chk"><input type="checkbox" name="stale_mail" value="1"${s.staleMail ? " checked" : ""}> Me rappeler chaque semaine par e-mail les articles à revérifier (un message au maximum par semaine, seulement s'il y en a)</label>
<h2>Commentaires</h2>
${field("Fermer les commentaires des articles plus vieux que (jours, 0 = jamais)", `<input type="number" name="c_close" min="0" max="3650" value="${esc(cm.closeAfterDays ?? 0)}">`, "Limite le spam sur les anciens articles. Les commentaires déjà publiés restent visibles.")}
<label class="chk"><input type="checkbox" name="c_auto" value="1"${cm.autoApprove ? " checked" : ""}> Publier directement les commentaires d'un lecteur déjà approuvé (même e-mail)</label>
${field("Mots interdits (un par ligne)", `<textarea name="c_banned" rows="4" class="mono" maxlength="4000" placeholder="un mot par ligne">${esc((cm.banned || []).join("\n"))}</textarea>`, "Un commentaire contenant l'un de ces mots est écarté sans être enregistré. Plus de 2 liens = écarté aussi.")}
<h2>Anti-spam : Google reCAPTCHA v3</h2>
<label class="chk"><input type="checkbox" name="rc_enabled" value="1"${rc.enabled ? " checked" : ""}> Protéger le formulaire de commentaires avec reCAPTCHA v3</label>
<div class="grid2">
${field("Clé de site", `<input name="rc_site" maxlength="80" autocomplete="off" spellcheck="false" value="${esc(rc.siteKey || "")}" class="mono">`, "Publique. À créer sur google.com/recaptcha/admin (type v3, domaine blog.example.com).")}
${field("Clé secrète", `<input type="password" name="rc_secret" maxlength="80" autocomplete="new-password" spellcheck="false" placeholder="${x.hasSecret ? "•••••• enregistrée (vide = conserver)" : "Non renseignée"}" class="mono">`, "Stockée côté serveur uniquement, jamais réaffichée.")}
${field("Score minimal (0,1 à 0,9)", `<input name="rc_score" inputmode="decimal" maxlength="4" value="${esc(rc.minScore ?? 0.5)}">`, "0,5 conseillé. Plus haut = plus strict.")}
</div>
${x.hasSecret ? `<label class="chk"><input type="checkbox" name="rc_secret_clear" value="1"> Supprimer la clé secrète enregistrée</label>` : ""}
<h2>Publicité : Google AdSense</h2>
<label class="chk"><input type="checkbox" name="ad_enabled" value="1"${ad.enabled ? " checked" : ""}> Activer AdSense (après consentement du visiteur)</label>
<div class="grid2">
${field("Identifiant éditeur", `<input name="ad_client" maxlength="40" placeholder="ca-pub-1234567890123456" value="${esc(ad.client || "")}" class="mono" autocomplete="off">`, "Génère aussi /ads.txt automatiquement.")}
${field("Bloc publicitaire (optionnel)", `<input name="ad_slot" inputmode="numeric" maxlength="20" placeholder="1234567890" value="${esc(ad.slot || "")}" class="mono" autocomplete="off">`, "Affiché en bas des articles. Vide = annonces automatiques Google uniquement.")}
</div>
<p class="muted">Un bandeau de consentement s'affiche : rien n'est chargé chez Google tant que le visiteur n'a pas accepté. Pour l'EEE, Google exige en plus son message de consentement certifié : activez-le dans AdSense, rubrique « Confidentialité et messagerie ». L'activation de reCAPTCHA ou d'AdSense adapte automatiquement la politique de sécurité (CSP) de nginx.</p>
<h2>Liens</h2>
${field("Widget « Liens » : sites amis, ressources (un par ligne : Nom | https://…)", `<textarea name="links" rows="6" class="mono">${esc((s.links || []).map((x) => `${x.name} | ${x.url}`).join("\n"))}</textarea>`)}
${field("Réseaux sociaux (un par ligne : Nom | https://…)", `<textarea name="social" rows="5" class="mono">${esc((s.social || []).map((x) => `${x.name} | ${x.url}`).join("\n"))}</textarea>`)}
<button class="btn">Enregistrer</button></form>`, { ...ctx, err });
};

// ---------- Profil, journal, divers ----------
export const profilePage = (ctx, u, err, sessions = [], passkeys = []) => layout("Profil", `
<h1>Profil</h1>
<div class="card prof"><img id="avatar" class="avatar" src="${u.avatar ? "/admin/avatar?v=" + Date.now() : "/favicon.svg"}" alt="Photo de profil" width="96" height="96">
<div class="stack"><form method="post" action="/admin/profile/name" class="row">${csrfField(ctx.csrf)}<input name="name" maxlength="60" value="${esc(u.name || "")}" placeholder="Nom affiché (auteur)" aria-label="Nom affiché"><button class="btn ghost">Enregistrer le nom</button></form>
<span class="muted">${esc(u.email)}</span>
<label class="btn ghost">Changer la photo (PNG, JPEG, WebP, GIF — 512 Ko max)<input id="avatar-file" type="file" accept="image/png,image/jpeg,image/webp,image/gif" hidden></label></div></div>
<div class="card"><h2>Sécurité</h2>
<p>MFA : <span class="pill ${u.totp_enabled ? "ok" : "warn"}">${u.totp_enabled ? "activé" : "inactif"}</span></p>
<p>Rôle : <span class="pill ok">${esc(ROLES[u.role] || u.role)}</span></p>
<p><a class="btn ghost" href="/admin/password">Changer le mot de passe</a></p>
<form method="post" action="/admin/profile/recovery" data-confirm="Les anciens codes de secours seront invalidés.">${csrfField(ctx.csrf)}
${field("Mot de passe (pour régénérer les codes de secours)", `<input type="password" name="password" required autocomplete="current-password">`)}
<button class="btn ghost">Régénérer les codes de secours</button></form></div>
<div class="card" id="pk-card"><h2>Clés d'accès (passkeys)</h2>
<p class="muted">Connexion sans mot de passe, avec la biométrie ou le code de l'appareil : plus simple et résistante à l'hameçonnage. Elle remplace le mot de passe et le code MFA (la vérification de l'appareil fait office de second facteur). Le mot de passe reste utilisable en secours.</p>
${passkeys.length ? `<table class="tbl"><thead><tr><th>Nom</th><th>Ajoutée le</th><th>Dernier usage</th><th></th></tr></thead><tbody>${passkeys.map((k) => `<tr><td data-l="Nom">${esc(k.name)}</td><td data-l="Ajoutée le">${new Date(k.created_at * 1000).toLocaleDateString("fr-FR")}</td><td data-l="Dernier usage">${k.last_used ? new Date(k.last_used * 1000).toLocaleDateString("fr-FR") : "jamais"}</td><td><form method="post" action="/admin/passkey/${k.id}/delete" data-confirm="Supprimer cette clé d'accès ?">${csrfField(ctx.csrf)}<button class="btn bad sm">Supprimer</button></form></td></tr>`).join("")}</tbody></table>` : '<p class="muted">Aucune clé enregistrée.</p>'}
<div class="row" id="pk-add" hidden><input id="pk-name" maxlength="60" placeholder="Nom (ex. : PC bureau)" aria-label="Nom de la clé d'accès"><button type="button" class="btn" id="pk-register">Ajouter une clé d'accès</button></div>
<p class="muted" id="pk-msg" role="status"></p></div>
${sessions.length ? `<div class="card"><div class="bar"><h2>Sessions actives (${sessions.length})</h2>${sessions.length > 1 ? `<form method="post" action="/admin/profile/sessions-others" data-confirm="Déconnecter toutes les autres sessions ?">${csrfField(ctx.csrf)}<button class="btn bad sm">Déconnecter toutes les autres</button></form>` : ""}</div>
<table class="tbl"><thead><tr><th>Appareil</th><th>Adresse IP</th><th>Ouverte le</th><th></th></tr></thead><tbody>${sessions.map((x) => `<tr><td data-l="Appareil">${esc(x.ua || "inconnu")}${x.current ? ' <span class="pill ok">cette session</span>' : ""}</td><td data-l="IP">${esc(x.ip || "")}</td><td data-l="Ouverte le">${new Date(x.created * 1000).toLocaleString("fr-FR")}</td><td>${x.current ? "" : `<form method="post" action="/admin/profile/session-revoke" data-confirm="Déconnecter cette session ?">${csrfField(ctx.csrf)}<input type="hidden" name="sid" value="${esc(x.sid)}"><button class="btn bad sm">Déconnecter</button></form>`}</td></tr>`).join("")}</tbody></table></div>` : ""}`, { ...ctx, err });

const WLABEL = { recent: "Articles récents", archives: "Archives", albums: "Albums", links: "Liens", author: "Auteur", newsletter: "Newsletter", tags: "Tags", follow: "Suivre (RSS, réseaux)", text: "Texte libre (Markdown)" };
export const widgetsPage = (ctx, cfg, err) => layout("Widgets", `
<h1>Widgets des barres latérales</h1>
<p class="muted">Choisissez le côté de chaque widget et son ordre avec les flèches ↑ ↓ ; l'aperçu ci-dessous se met à jour. Une barre latérale sans widget disparaît et le contenu s'élargit. Sur smartphone, les widgets passent sous l'article.</p>
<form method="post" action="/admin/widgets" class="stack">${csrfField(ctx.csrf)}<input type="hidden" name="n" value="${cfg.widgets.length}">
<div class="wmap" id="wmap" aria-live="polite"><div data-col="left"><h3>Gauche</h3><ul></ul></div><div data-col="right"><h3>Droite</h3><ul></ul></div><div data-col="off"><h3>Masqué</h3><ul></ul></div></div>
<div class="wlist">
${cfg.widgets.map((w, i) => `<fieldset class="card wrow" data-side="${esc(w.side)}" data-name="${esc(w.title || WLABEL[w.type])}"><legend>${esc(WLABEL[w.type])}${w.type === "text" ? " · " + esc(w.id) : ""}</legend>
<input type="hidden" name="w${i}_id" value="${esc(w.id)}"><input type="hidden" name="w${i}_type" value="${esc(w.type)}"><input type="hidden" name="w${i}_pos" value="${i + 1}" class="wpos">
<div class="wtop"><div class="seg" role="radiogroup" aria-label="Côté">${[["left", "Gauche"], ["right", "Droite"], ["off", "Masqué"]].map(([k, l]) => `<label class="${k}"><input type="radio" name="w${i}_side" value="${k}"${w.side === k ? " checked" : ""}><span>${l}</span></label>`).join("")}</div>
<div class="wmove"><button type="button" class="btn ghost sm" data-mv="-1" aria-label="Monter" title="Monter">↑</button><button type="button" class="btn ghost sm" data-mv="1" aria-label="Descendre" title="Descendre">↓</button></div></div>
<div class="grid2">
${field("Titre", `<input name="w${i}_title" maxlength="40" value="${esc(w.title || "")}">`)}
${w.type === "recent" ? field("Nombre d'articles", `<input type="number" name="w${i}_count" min="1" max="30" value="${esc(w.count ?? 5)}">`) : ""}
${w.type === "archives" ? field("Regroupement", `<select name="w${i}_mode"><option value="month"${w.mode !== "year" ? " selected" : ""}>Par mois</option><option value="year"${w.mode === "year" ? " selected" : ""}>Par année</option></select>`) + field("Nombre d'entrées max (0 = toutes)", `<input type="number" name="w${i}_limit" min="0" max="200" value="${esc(w.limit ?? 0)}">`) : ""}
${w.type === "albums" ? field("Nombre d'albums", `<input type="number" name="w${i}_limit" min="1" max="30" value="${esc(w.limit ?? 8)}">`) : ""}
${w.type === "tags" ? field("Tri", `<select name="w${i}_sort"><option value="alpha"${w.sort !== "count" ? " selected" : ""}>Alphabétique</option><option value="count"${w.sort === "count" ? " selected" : ""}>Les plus utilisés</option></select>`) + field("Nombre max (0 = tous)", `<input type="number" name="w${i}_limit" min="0" max="200" value="${esc(w.limit ?? 0)}">`) : ""}
</div>
${w.type === "text" ? field("Contenu (Markdown)", `<textarea name="w${i}_body" rows="5" maxlength="3000" class="mono">${esc(w.body || "")}</textarea>`) + `<label class="chk"><input type="checkbox" name="w${i}_del" value="1"> Supprimer ce widget</label>` : ""}
${w.type === "newsletter" ? '<p class="muted">Visible seulement si la newsletter est activée dans Réglages.</p>' : ""}${w.type === "links" ? '<p class="muted">Les liens se gèrent dans Réglages.</p>' : ""}
</fieldset>`).join("")}
</div>
<div class="card"><h2>Page « Archives »</h2>${field("Regroupement de la page /archives/", `<select name="archives_page"><option value="month"${cfg.archivesPage !== "year" ? " selected" : ""}>Par mois</option><option value="year"${cfg.archivesPage === "year" ? " selected" : ""}>Par année</option></select>`, "Les liens du widget Archives restent valides dans les deux cas.")}</div>
<div class="row wsave"><button class="btn">Enregistrer</button><button class="btn ghost" name="add" value="1">Enregistrer et ajouter un widget texte</button></div></form>`, { ...ctx, active: "widgets", err });

const EVENTS = {
  login_ok: "Connexion réussie", login_fail: "Échec de connexion", login_blocked: "Connexion bloquée (trop d'essais)", password_ok: "Mot de passe validé", mfa_fail: "Code MFA refusé", mfa_enabled: "MFA activé",
  password_changed: "Mot de passe modifié", password_reset: "Mot de passe réinitialisé", reset_requested: "Réinitialisation demandée", recovery_code_used: "Code de secours utilisé", logout: "Déconnexion",
  passkey_login_ok: "Connexion par clé d'accès", passkey_login_fail: "Clé d'accès refusée", passkey_added: "Clé d'accès ajoutée", passkey_deleted: "Clé d'accès supprimée",
  access_denied: "Accès refusé (rôle)", user_created: "Compte créé", user_role: "Rôle modifié", user_deleted: "Compte supprimé", user_invite_resent: "Invitation renvoyée", user_sessions_revoked: "Sessions révoquées",
  transfer_export: "Export du blog (ZIP)", transfer_import: "Import du blog (ZIP)", audit_export: "Export du journal", publish: "Site republié", post_published: "Article publié", post_scheduled: "Article programmé",
  post_draft_saved: "Brouillon enregistré", post_deleted: "Article supprimé", page_published: "Page publiée", page_deleted: "Page supprimée", media_uploaded: "Image envoyée", media_deleted: "Image supprimée",
  newsletter_sent: "Newsletter envoyée", newsletter_scheduled: "Newsletter programmée", newsletter_import: "Abonnés importés", comment_approve: "Commentaire approuvé", comment_delete: "Commentaire supprimé", comment_spam: "Commentaire en spam",
};
const AUDIT_TABS = [["", "Tout"], ["alerts", "Alertes"], ["auth", "Connexions"], ["content", "Contenu"], ["comments", "Commentaires"], ["newsletter", "Newsletter"], ["admin", "Administration"]];
export const auditPage = (ctx, d) => {
  const href = (o) => "/admin/audit?" + new URLSearchParams(Object.entries({ g: d.g, q: d.q, u: d.u || "", p: 1, ...o }).filter(([, v]) => v !== "" && v !== 0 && v !== undefined)).toString();
  return layout("Journal", `
<div class="bar"><h1>Journal de sécurité</h1><a class="btn ghost sm" href="${esc(href({ fmt: "csv", p: "" }))}">Exporter en CSV</a></div>
<p class="muted">Conservé 400 jours. Les adresses IP et actions des comptes administrateurs y figurent ; consultez-le après toute alerte.</p>
<div class="row filt">${AUDIT_TABS.map(([k, l]) => `<a class="tabl${d.g === k ? " on" : ""}" href="${esc(href({ g: k }))}"${d.g === k ? ' aria-current="page"' : ""}>${l}</a>`).join("")}</div>
<form method="get" action="/admin/audit" class="row filt" role="search">${d.g ? `<input type="hidden" name="g" value="${esc(d.g)}">` : ""}
<input type="search" name="q" maxlength="80" value="${esc(d.q)}" placeholder="Événement, détail ou adresse IP" aria-label="Rechercher dans le journal">
<select name="u" aria-label="Utilisateur"><option value="">Tous les utilisateurs</option>${d.users.map((u) => `<option value="${u.id}"${d.u === u.id ? " selected" : ""}>${esc(u.name || u.email)}</option>`).join("")}</select>
<button class="btn ghost sm">Filtrer</button></form>
<table class="tbl wide"><thead><tr><th>Date</th><th>Événement</th><th>Utilisateur</th><th>IP</th><th>Détail</th></tr></thead><tbody>
${d.rows.map((r) => `<tr class="${EVENTS[r.event] && /fail|blocked|denied/.test(r.event) ? "warnrow" : ""}"><td data-l="Date">${new Date(r.ts * 1000).toLocaleString("fr-FR")}</td><td data-l="Événement">${EVENTS[r.event] ? `${esc(EVENTS[r.event])} <small class="muted"><code>${esc(r.event)}</code></small>` : `<code>${esc(r.event)}</code>`}</td><td data-l="Utilisateur">${esc(r.uname || r.uemail || "—")}</td><td data-l="IP">${esc(r.ip || "")}</td><td data-l="Détail">${esc(r.detail || "")}</td></tr>`).join("") || '<tr><td colspan="5" class="muted">Aucun événement pour ce filtre.</td></tr>'}
</tbody></table>
<nav class="pagination" aria-label="Pagination du journal">${d.page > 1 ? `<a class="btn ghost sm" rel="prev" href="${esc(href({ p: d.page - 1 }))}">← Plus récents</a>` : "<span></span>"}<span class="muted">Page ${d.page}</span>${d.more ? `<a class="btn ghost sm" rel="next" href="${esc(href({ p: d.page + 1 }))}">Plus anciens →</a>` : "<span></span>"}</nav>`, ctx);
};

// ---- Utilisateurs et rôles ----
export const usersPage = (ctx, users, err) => layout("Utilisateurs", `
<h1>Utilisateurs et rôles</h1>
<div class="card"><p class="muted"><strong>Administrateur</strong> : tous les droits. <strong>Éditeur</strong> : articles, pages, médias, albums, qualité et statistiques, sans réglages, newsletter, e-mails, sauvegardes ni comptes. <strong>Modérateur</strong> : commentaires et lecteurs uniquement. Chaque personne active elle-même son MFA ou sa clé d'accès.</p></div>
<table class="tbl wide"><thead><tr><th>Compte</th><th>Rôle</th><th>Sécurité</th><th>Dernière connexion</th><th>Actions</th></tr></thead><tbody>
${users.map((u) => `<tr><td data-l="Compte"><strong>${esc(u.name || "—")}</strong><br><small class="muted">${esc(u.email)}</small>${u.id === ctx.user.id ? ' <span class="pill ok">vous</span>' : ""}</td>
<td data-l="Rôle">${u.id === ctx.user.id ? esc(ROLES[u.role] || u.role) : `<form method="post" action="/admin/users/${u.id}/role" class="row">${csrfField(ctx.csrf)}<select name="role" aria-label="Rôle de ${esc(u.email)}">${Object.entries(ROLES).map(([k, l]) => `<option value="${k}"${u.role === k ? " selected" : ""}>${l}</option>`).join("")}</select><button class="btn ghost sm">Changer</button></form>`}</td>
<td data-l="Sécurité"><span class="pill ${u.totp_enabled ? "ok" : "warn"}">MFA ${u.totp_enabled ? "actif" : "inactif"}</span> <span class="pill">${u.passkeys} clé${u.passkeys > 1 ? "s" : ""} d'accès</span></td>
<td data-l="Dernière connexion">${u.last_login ? new Date(u.last_login * 1000).toLocaleString("fr-FR") : "jamais"}</td>
<td data-l="Actions"><div class="row">${u.id === ctx.user.id ? "" : `<form method="post" action="/admin/users/${u.id}/reset" data-confirm="Générer un nouveau lien d'invitation (déconnecte la personne) ?">${csrfField(ctx.csrf)}<button class="btn ghost sm">Lien d'invitation</button></form><form method="post" action="/admin/users/${u.id}/sessions" data-confirm="Déconnecter toutes les sessions de ce compte ?">${csrfField(ctx.csrf)}<button class="btn ghost sm">Déconnecter</button></form><form method="post" action="/admin/users/${u.id}/delete" data-confirm="Supprimer définitivement ce compte ?">${csrfField(ctx.csrf)}<button class="btn bad sm">Supprimer</button></form>`}</div></td></tr>`).join("")}
</tbody></table>
<form method="post" action="/admin/users" class="card stack"><h2>Inviter un utilisateur</h2>${csrfField(ctx.csrf)}
<div class="grid2">${field("E-mail", `<input type="email" name="email" required maxlength="120" autocomplete="off">`)}${field("Nom affiché", `<input name="name" maxlength="60" autocomplete="off">`)}</div>
${field("Rôle", `<select name="role">${Object.entries(ROLES).map(([k, l]) => `<option value="${k}"${k === "editor" ? " selected" : ""}>${l}</option>`).join("")}</select>`)}
<p class="muted">La personne reçoit un lien (valable 3 jours) pour choisir son mot de passe, puis active le MFA. Vous n'avez jamais à connaître son mot de passe.</p>
<button class="btn">Créer et inviter</button></form>`, { ...ctx, err });

export const userInvitePage = (ctx, email, url, mailed, label) => layout("Invitation", `
<h1>${esc(label)}</h1>
<div class="card stack"><p>Compte : <strong>${esc(email)}</strong></p>
<p>${mailed ? "Un e-mail contenant ce lien vient d'être envoyé." : "L'e-mail n'a pas pu être envoyé (jeton SMTP absent ?) : transmettez le lien vous-même, par un canal sûr."}</p>
<label class="f"><span>Lien d'invitation (valable 3 jours, usage unique, affiché une seule fois)</span><input readonly value="${esc(url)}" class="mono"></label>
<a class="btn" href="/admin/users">Retour aux utilisateurs</a></div>`, { ...ctx, active: "users" });

// ---- Export / import ----
export const transferPage = (ctx, c) => layout("Export / import", `
<h1>Export et import du blog</h1>
<div class="card stack"><h2>Exporter</h2>
<p class="muted">Archive ZIP contenant les ${c.posts} article(s), ${c.pages} page(s), ${c.media} fichier(s) de la médiathèque (avec leurs descriptions), les albums, le menu, les widgets et les réglages du site. Ne contient ni commentaires, ni abonnés, ni mots de passe, ni clés (utilisez les exports CSV de ces pages, et la sauvegarde Git pour tout le reste).</p>
<p><a class="btn" href="/admin/transfer/export">Télécharger l'export (.zip)</a></p></div>
<form class="card" id="imp-form"><h2>Importer</h2>
<p class="muted">Envoyez un export de ce blog, ou simplement un ZIP de fichiers Markdown (.md à la racine : importés en brouillon). 64 Mo au maximum, 3000 fichiers. Les images sont contrôlées, les chemins dangereux refusés.</p>
<label class="f"><span>Archive ZIP</span><input type="file" id="imp-zip" accept=".zip,application/zip" required></label>
<label class="f"><span>Si un contenu existe déjà</span><select id="imp-mode"><option value="skip">Ignorer (ne rien écraser)</option><option value="replace">Remplacer (l'ancienne version est gardée dans l'historique)</option></select></label>
<label class="chk"><input type="checkbox" id="imp-config"> Importer aussi les réglages du site, le menu et les widgets</label>
<div class="row"><button class="btn" id="imp-go">Importer</button></div>
<pre class="mono" id="imp-out" hidden></pre></form>`, { ...ctx, active: "transfer" });

// Confirmation d'une action de modération reçue par e-mail (POST obligatoire : un simple GET ne change rien)
export const moderatePage = ({ id, act, token, name, body, slug }) => `<!doctype html><html lang="fr"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><meta name="robots" content="noindex"><title>Modération</title><link rel="stylesheet" href="/admin/assets/admin.css"></head><body><main class="narrow"><h1>${act === "approve" ? "Approuver" : act === "spam" ? "Marquer comme spam" : "Supprimer"} ce commentaire ?</h1><div class="card"><p><strong>${esc(name)}</strong> sur <code>${esc(slug)}</code></p><p>${esc(body).replace(/\n/g, "<br>")}</p><form method="post" action="/api/moderate"><input type="hidden" name="c" value="${id}"><input type="hidden" name="a" value="${esc(act)}"><input type="hidden" name="t" value="${esc(token)}"><button class="btn ${act === "approve" ? "" : "bad"}">Confirmer</button></form></div></main></body></html>`;
// Confirmation de désinscription : le lien de l'e-mail n'agit pas à la lecture (les filtres de messagerie suivent les liens), seul ce bouton (POST) désinscrit.
export const unsubscribePage = (email, token) => `<!doctype html><html lang="fr"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><meta name="robots" content="noindex"><title>Désinscription</title><link rel="stylesheet" href="/admin/assets/admin.css"></head><body><main class="narrow"><h1>Se désinscrire ?</h1><div class="card"><p>Ne plus recevoir la newsletter à l'adresse <strong>${esc(email)}</strong>.</p><form method="post" action="/api/unsubscribe"><input type="hidden" name="e" value="${esc(email)}"><input type="hidden" name="t" value="${esc(token)}"><button class="btn bad">Confirmer la désinscription</button> <a class="btn ghost" href="/">Annuler</a></form></div></main></body></html>`;
export const simplePage = (title, text, link = ["/", "Retour au site"]) => `<!doctype html><html lang="fr"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><meta name="robots" content="noindex"><title>${esc(title)}</title><link rel="stylesheet" href="/admin/assets/admin.css"></head><body><main class="narrow"><h1>${esc(title)}</h1><div class="card"><p>${esc(text)}</p><a class="btn" href="${esc(link[0])}">${esc(link[1])}</a></div></main></body></html>`;

// ---------- Comparaison de versions ----------
export const diffPage = (ctx, kind, slug, ts, ops) => {
  const add = ops.filter((o) => o[0] === "+").length, del = ops.filter((o) => o[0] === "-").length;
  return layout("Comparer", `
<div class="bar"><h1>Comparer les versions</h1><div class="row"><a class="btn ghost" href="/admin/${kind}s/${esc(slug)}">← Version actuelle</a><a class="btn" href="/admin/${kind}s/${esc(slug)}?v=${esc(ts)}">Charger l'ancienne version dans l'éditeur</a></div></div>
<p class="muted">Version du ${esc(fmtTs(ts))} comparée à la version actuelle. <span class="pill ok">+${add} ajoutée${add > 1 ? "s" : ""}</span> <span class="pill bad">−${del} retirée${del > 1 ? "s" : ""}</span> (le « − » est dans l'ancienne version, le « + » dans l'actuelle).</p>
<div class="card diff" role="region" aria-label="Différences">${ops.map(([k, t]) => `<div class="dl ${k === "+" ? "add" : k === "-" ? "del" : "same"}"><span class="sg">${k === " " ? "&nbsp;" : k === "-" ? "−" : "+"}</span><code>${esc(t) || "&nbsp;"}</code></div>`).join("")}</div>`, { ...ctx, active: kind === "post" ? "posts" : "pages" });
};

// ---------- Lecteurs ----------
const RULE_PILL = (r) => r === "trusted" ? '<span class="pill ok">de confiance</span>' : r === "blocked" ? '<span class="pill bad">bloqué</span>' : "";
export const feedbackPage = (ctx, rows, totals, enabled, o = { f: "all", yes: 0, no: 0, withComment: 0, p: 1 }) => {
  const all = o.yes + o.no, pct = all ? Math.round((o.yes / all) * 100) : 0;
  const tab = (key, label, n) => `<a class="tabl${o.f === key ? " on" : ""}" href="/admin/feedback${key === "all" ? "" : "?f=" + key}"${o.f === key ? ' aria-current="page"' : ""}>${label} <span class="muted">(${n})</span></a>`;
  const title = (t) => `<a href="/admin/posts/${esc(t.slug)}"><strong>${esc(t.title || t.slug)}</strong></a>`;
  return layout("Avis des lecteurs", `
<div class="bar"><h1>Avis des lecteurs</h1></div>
${enabled ? "" : '<p class="pill warn">Fonction désactivée : activez « Cet article vous a aidé ? » dans Réglages. Les avis déjà reçus restent consultables.</p>'}
<div class="kpis"><div class="card stat"><strong>${all}</strong><span class="muted">avis reçus</span></div><div class="card stat"><strong>${all ? pct + " %" : "–"}</strong><span class="muted">jugent l'article utile</span></div><div class="card stat${o.no ? " warn" : ""}"><strong>${o.no}</strong><span class="muted">avis négatifs</span></div><div class="card stat"><strong>${o.withComment}</strong><span class="muted">avec commentaire</span></div></div>
${totals.length ? `<div class="card"><h2>Par article</h2><table class="tbl"><thead><tr><th>Article</th><th>Utile</th><th>👍</th><th>👎</th></tr></thead><tbody>${totals.map((t) => { const n = t.yes + t.no, p = n ? Math.round((t.yes / n) * 100) : 0; return `<tr><td>${title(t)}</td><td><meter class="fbbar" min="0" max="100" value="${p}" aria-label="${p} % utile">${p} %</meter> <span class="muted">${p} %</span></td><td>${t.yes}</td><td>${t.no}</td></tr>`; }).join("")}</tbody></table></div>` : ""}
<div class="row filt">${tab("all", "Tous", all)}${tab("yes", "👍 Positifs", o.yes)}${tab("no", "👎 Négatifs", o.no)}${tab("comment", "Avec commentaire", o.withComment)}</div>
${rows.length ? rows.slice((o.p - 1) * 15, o.p * 15).map((r) => `<article class="card fb ${r.vote ? "yes" : "no"}"><div class="meta"><span aria-label="${r.vote ? "Avis positif" : "Avis négatif"}">${r.vote ? "👍" : "👎"}</span> ${title(r)} <time class="muted when" datetime="${new Date(r.created_at).toISOString()}">${new Date(r.created_at).toLocaleString("fr-FR", { dateStyle: "medium", timeStyle: "short" })}</time></div>
${r.comment ? `<blockquote class="cbody">${esc(r.comment)}</blockquote>` : '<span class="muted">Sans commentaire</span>'}
<div class="row cact"><a class="btn ghost sm" href="/${esc(r.slug)}/" target="_blank" rel="noopener">Voir l'article ↗</a><form method="post" action="/admin/feedback/delete" data-confirm="Supprimer cet avis ?">${csrfField(ctx.csrf)}<input type="hidden" name="id" value="${r.id}"><button class="btn bad sm">Supprimer</button></form></div></article>`).join("") : '<p class="muted">Aucun avis dans cette vue.</p>'}
${rows.length > 15 ? `<nav class="row pager" aria-label="Pages">${o.p > 1 ? `<a class="btn ghost sm" href="/admin/feedback?${new URLSearchParams({ ...(o.f !== "all" ? { f: o.f } : {}), ...(o.p > 2 ? { p: String(o.p - 1) } : {}) })}">← Précédent</a>` : ""}<span class="muted">Page ${o.p} / ${Math.ceil(rows.length / 15)}</span>${o.p * 15 < rows.length ? `<a class="btn ghost sm" href="/admin/feedback?${new URLSearchParams({ ...(o.f !== "all" ? { f: o.f } : {}), p: String(o.p + 1) })}">Suivant →</a>` : ""}</nav>` : ""}`, { ...ctx, active: "feedback" });
};

export const readersPage = (ctx, list, term) => layout("Lecteurs", `
<div class="bar"><h1>Lecteurs</h1><div class="row"><a class="btn ghost" href="/admin/comments">← Commentaires</a><a class="btn ghost" href="/admin/comments/export?fmt=csv">Exporter (CSV)</a><a class="btn ghost" href="/admin/comments/export?fmt=json">Exporter (JSON)</a></div></div>
<p class="muted">Les personnes qui ont commenté avec une adresse e-mail. « De confiance » : leurs commentaires sont publiés sans modération. « Bloqué » : leurs commentaires sont classés en spam sans vous notifier.</p>
<form method="get" action="/admin/readers" class="row" role="search"><input type="search" name="q" maxlength="80" value="${esc(term)}" placeholder="Rechercher une adresse" aria-label="Rechercher"><button class="btn ghost sm">Chercher</button></form>
<table class="tbl"><thead><tr><th>Lecteur</th><th>Commentaires</th><th>Publiés</th><th>Spam</th><th>Dernier</th><th>Statut</th></tr></thead><tbody>
${list.map((r) => `<tr><td data-l="Lecteur"><a href="/admin/readers?e=${encodeURIComponent(r.email)}">${esc(r.email)}</a></td><td data-l="Commentaires">${r.total}</td><td data-l="Publiés">${r.ok || 0}</td><td data-l="Spam">${r.spam || 0}</td><td data-l="Dernier">${new Date(r.last * 1000).toLocaleDateString("fr-FR")}</td><td data-l="Statut">${RULE_PILL(r.rule)}</td></tr>`).join("") || '<tr><td colspan="6" class="muted">Aucun lecteur.</td></tr>'}
</tbody></table>`, ctx);

export const readerPage = (ctx, email, rows, rule, subStatus) => layout("Lecteur", `
<div class="bar"><h1>${esc(email)}</h1><a class="btn ghost" href="/admin/readers">← Tous les lecteurs</a></div>
<div class="card"><p>${RULE_PILL(rule) || '<span class="muted">Aucune règle particulière.</span>'}${subStatus ? ` <span class="pill ${subStatus === "active" ? "ok" : "warn"}">abonné ${subStatus === "active" ? "confirmé" : "en attente"}</span>` : ""}</p>
<div class="row">
<form method="post" action="/admin/readers/rule">${csrfField(ctx.csrf)}<input type="hidden" name="e" value="${esc(email)}"><input type="hidden" name="rule" value="trusted"><button class="btn sm"${rule === "trusted" ? " disabled" : ""}>Faire confiance</button></form>
<form method="post" action="/admin/readers/rule" data-confirm="Bloquer cette adresse ? Ses prochains commentaires iront directement en spam.">${csrfField(ctx.csrf)}<input type="hidden" name="e" value="${esc(email)}"><input type="hidden" name="rule" value="blocked"><button class="btn bad sm"${rule === "blocked" ? " disabled" : ""}>Bloquer</button></form>
${rule ? `<form method="post" action="/admin/readers/rule">${csrfField(ctx.csrf)}<input type="hidden" name="e" value="${esc(email)}"><input type="hidden" name="rule" value="none"><button class="btn ghost sm">Retirer la règle</button></form>` : ""}
<form method="post" action="/admin/readers/purge" data-confirm="Supprimer tous les commentaires de cette adresse (et leurs réponses) ?">${csrfField(ctx.csrf)}<input type="hidden" name="e" value="${esc(email)}"><button class="btn bad sm">Supprimer tous ses commentaires</button></form></div></div>
<h2>Commentaires (${rows.length})</h2>
${rows.map((c) => `<article class="card cm"><div class="meta"><span class="pill ${c.status === "pending" ? "warn" : c.status === "spam" ? "bad" : "ok"}">${c.status === "pending" ? "à modérer" : c.status === "spam" ? "spam" : "publié"}</span> sur <a href="/${esc(c.slug)}/#c${c.id}" target="_blank" rel="noopener"><code>${esc(c.slug)}</code></a> · ${new Date(c.created_at * 1000).toLocaleString("fr-FR")}</div><p>${esc(c.body).replace(/\n/g, "<br>")}</p></article>`).join("") || '<p class="muted">Aucun commentaire.</p>'}`, { ...ctx, active: "comments" });

// ---------- Tableau de bord ----------
export const dashboardPage = (ctx, d) => {
  const can = (a) => canArea(ctx.user, a);
  const num = (n, label, href, warn) => `<a class="card stat${warn ? " warn" : ""}" href="${href}"><strong>${n}</strong><span class="muted">${label}</span></a>`;
  const views = d.views7.reduce((a, b) => a + b, 0), max = Math.max(1, ...d.views7);
  const spark = d.views7.length ? `<svg viewBox="0 0 140 36" class="spark" role="img" aria-label="Pages vues sur 7 jours">${d.views7.map((v, i) => { const h = Math.max(1, Math.round((v / max) * 34)); return `<rect x="${i * 20 + 2}" y="${36 - h}" width="16" height="${h}" rx="2"/>`; }).join("")}</svg>` : "";
  return layout("Tableau de bord", `
<div class="bar"><h1>Tableau de bord</h1><div class="row">${can("posts") ? '<a class="btn" href="/admin/posts/new">+ Nouvel article</a>' : ""}${can("media") ? '<a class="btn ghost" href="/admin/media">Envoyer des images</a>' : ""}</div></div>
${d.alerts.length ? `<div class="card alerts"><h2>À traiter</h2><ul class="health">${d.alerts.map((a) => `<li><span class="pill ${a.level}">${a.level === "bad" ? "Important" : "À voir"}</span> ${a.href ? `<a href="${esc(a.href)}">${esc(a.text)}</a>` : esc(a.text)}</li>`).join("")}</ul></div>` : '<p class="flash ok" role="status">Tout est en ordre : rien à traiter pour le moment.</p>'}
<div class="kpis">${can("posts") ? num(d.posts.published, "articles publiés", "/admin/posts") + num(d.posts.drafts, "brouillons", "/admin/posts", false) + num(d.posts.scheduled, "programmés", "/admin/posts") : ""}${can("comments") ? num(d.comments.pending, "commentaires à modérer", "/admin/comments?s=pending", d.comments.pending > 0) : ""}${can("newsletter") ? num(d.subs.active, "abonnés confirmés", "/admin/newsletter") : ""}${can("media") ? num(d.media, "images", "/admin/media") : ""}</div>
<div class="dash-grid">
${can("stats") ? `<div class="card"><h2>Lectures <small class="muted">7 derniers jours</small></h2><p><strong class="big">${views}</strong> <span class="muted">pages vues</span></p>${spark}<a href="/admin/stats">Voir les statistiques →</a></div>` : ""}
${can("posts") ? `<div class="card"><h2>Prochaine publication</h2>${d.next ? `<p><a href="/admin/posts/${esc(d.next.slug)}"><strong>${esc(d.next.title)}</strong></a><br><span class="muted">le ${esc(d.next.date)}${d.next.time ? " à " + esc(d.next.time) : ""}</span></p>` : '<p class="muted">Aucun article programmé. Choisissez une date et une heure dans l\'éditeur pour programmer une publication.</p>'}
${can("newsletter") ? `<h2>Dernier envoi de newsletter</h2>${d.lastIssue ? `<p>${esc(d.lastIssue.title)}<br><span class="muted">le ${esc(d.lastIssue.when)} à ${d.lastIssue.count} abonné${d.lastIssue.count > 1 ? "s" : ""}</span></p>` : '<p class="muted">Aucun envoi pour le moment.</p>'}` : ""}</div>` : ""}
${can("comments") ? `<div class="card"><h2>Commentaires récents</h2>${d.recent.length ? `<ul class="hist">${d.recent.map((c) => `<li><span class="pill ${c.status === "pending" ? "warn" : c.status === "spam" ? "bad" : "ok"}">${c.status === "pending" ? "à modérer" : c.status === "spam" ? "spam" : "publié"}</span> <strong>${esc(c.name)}</strong> sur <code>${esc(c.slug)}</code><br><span class="muted">${esc(c.body.slice(0, 110))}${c.body.length > 110 ? "…" : ""}</span></li>`).join("")}</ul><a href="/admin/comments">Gérer les commentaires →</a>` : '<p class="muted">Aucun commentaire.</p>'}</div>` : ""}
${can("posts") && d.helpful ? `<div class="card"><h2>Avis des lecteurs</h2><p>👍 ${d.helpful.yes} · 👎 ${d.helpful.no}</p>${d.helpful.recent.length ? `<ul class="hist">${d.helpful.recent.map((r) => `<li>${r.vote ? "👍" : "👎"} <a href="/admin/posts/${esc(r.slug)}"><code>${esc(r.slug)}</code></a>${r.comment ? `<br><span class="muted">${esc(r.comment)}</span>` : ""}</li>`).join("")}</ul>` : '<p class="muted">Aucun avis pour le moment.</p>'}</div>` : ""}
${can("posts") ? `<div class="card"><h2>Brouillons</h2>${d.draftList.length ? `<ul class="hist">${d.draftList.map((p) => `<li><a href="/admin/${p.kind}s/${esc(p.slug)}">${esc(p.title)}</a> <span class="muted">${esc(p.date || "")}</span></li>`).join("")}</ul>` : '<p class="muted">Aucun brouillon en cours.</p>'}</div>` : ""}
</div>`, { ...ctx, active: "dashboard" });
};

// ---------- Système ----------
export const systemPage = (ctx, s) => layout("Système", `
<h1>État du système</h1>
<p class="muted">Vérifications faites sur le serveur au moment de l'ouverture de la page.</p>
<div class="card"><ul class="health">${s.checks.map((c) => `<li><span class="pill ${c.level}">${c.level === "ok" ? "OK" : c.level === "warn" ? "À améliorer" : "Problème"}</span> <strong>${esc(c.label)}</strong><br><small class="muted">${esc(c.detail)}</small></li>`).join("")}</ul></div>
<form method="post" action="/admin/system/linkcheck" class="inl">${csrfField(ctx.csrf)}<button class="btn ghost sm">Vérifier les liens externes maintenant</button></form>
<div class="card"><h2>Sauvegardes</h2>${s.backups.length ? `<table class="tbl"><thead><tr><th>Fichier</th><th>Taille</th><th>Date</th></tr></thead><tbody>${s.backups.map((b) => `<tr><td data-l="Fichier"><code>${esc(b.name)}</code></td><td data-l="Taille">${kb(b.size)}</td><td data-l="Date">${esc(new Date(b.mtime).toLocaleString("fr-FR"))}</td></tr>`).join("")}</tbody></table>` : '<p class="muted">Aucune sauvegarde trouvée.</p>'}
<p class="muted">Ces sauvegardes locales sont conservées 14 jours. Une copie quotidienne part aussi vers le dépôt Git privé (voir « Sauvegarde Git » ci-dessus).</p></div>
<div class="card"><h2>Environnement</h2><table class="tbl"><tbody>${s.env.map(([k, v]) => `<tr><td data-l="Élément">${esc(k)}</td><td data-l="Valeur">${esc(v)}</td></tr>`).join("")}</tbody></table></div>`, { ...ctx, active: "system" });

// ---------- E-mails : modèles modifiables, santé de la configuration d'envoi ----------
export const emailsPage = (ctx, health, cfg) => {
  const own = cfg.templates || {}, brand = cfg.brand || {};
  const dot = { ok: "ok", warn: "warn", bad: "bad" };
  return layout("E-mails", `
<h1>E-mails</h1>
<p class="muted">Modifiez le texte des messages envoyés par le blog, vérifiez leur apparence sur ordinateur et smartphone, et contrôlez la sécurité de l'envoi. Les adresses des boutons et des liens de désinscription ne sont jamais modifiables.</p>
<div class="card"><h2>Sécurité de l'envoi</h2>
<ul class="health">${health.checks.map((c) => `<li><span class="pill ${dot[c.level]}">${c.level === "ok" ? "OK" : c.level === "warn" ? "À améliorer" : "Problème"}</span> <strong>${esc(c.label)}</strong><br><small class="muted">${esc(c.detail)}</small></li>`).join("")}</ul>
<p class="muted">Domaine contrôlé : <code>${esc(health.domain || "—")}</code> · vérifié ${esc(new Date(health.at).toLocaleTimeString("fr-FR"))} (mis en cache 10 minutes).</p></div>
<div class="card"><h2>Couleurs des e-mails</h2>
<form method="post" action="/admin/emails/brand" class="stack brand-form">${csrfField(ctx.csrf)}
<div class="grid2"><label class="f"><span>En-tête</span><input type="color" name="head" value="${esc(brand.head || "#0b0f14")}"></label><label class="f"><span>Bouton</span><input type="color" name="btn" value="${esc(brand.btn || "#3ddc84")}"></label></div>
<div class="row"><button class="btn">Enregistrer les couleurs</button><button class="btn ghost" name="reset" value="1">Rétablir les couleurs d'origine</button></div></form></div>
<h2>Messages</h2>
<div class="mail-grid">${Object.entries(SPEC).map(([k, sp]) => `<section class="card mail-card">
<div class="nl-head"><h3>${esc(sp.label)}</h3>${own[k] && Object.keys(own[k]).length ? '<span class="pill sched">personnalisé</span>' : ""}</div>
<p class="muted">${esc(sp.when)}</p>
<div class="row"><a class="btn sm" href="/admin/emails/${k}/edit">Modifier</a><a class="btn ghost sm" href="/admin/emails/${k}" target="_blank" rel="noopener">Aperçu ↗</a>
<form method="post" action="/admin/emails/${k}/test">${csrfField(ctx.csrf)}<button class="btn ghost sm">Envoyer le test</button></form></div></section>`).join("")}</div>`, { ...ctx, active: "emails" });
};

export const emailEditPage = (ctx, key, own, err) => {
  const sp = SPEC[key], names = Object.keys(sp.fields), allowed = ["site", ...sp.vars.filter((v) => v !== "site")];
  const input = (n) => {
    const def = FIELDS[n], val = own[n] ?? "", ph = sp.fields[n];
    return `<label class="f"><span>${esc(def.label)}</span>${def.line
      ? `<input name="${n}" maxlength="${def.max}" value="${esc(val)}" placeholder="${esc(ph)}">`
      : `<textarea name="${n}" rows="${n === "intro" ? 6 : 3}" maxlength="${def.max}" placeholder="${esc(ph)}">${esc(val)}</textarea>`}</label>`;
  };
  return layout("Modifier un e-mail", `
<div class="bar"><h1>${esc(sp.label)}</h1><div class="row"><a class="btn ghost" href="/admin/emails">← Tous les e-mails</a></div></div>
<p class="muted">${esc(sp.when)} Laissez un champ vide pour utiliser le texte par défaut (affiché en grisé).</p>
<div class="split">
<form method="post" action="/admin/emails/${key}/save" class="card stack">${csrfField(ctx.csrf)}
${names.map(input).join("")}
<p class="muted">Variables disponibles : ${allowed.map((v) => `<code>{{${v}}}</code> (${esc(VARS[v])})`).join(", ")}. Le texte est toujours échappé : le HTML n'est pas interprété.</p>
<div class="row"><button class="btn">Enregistrer</button><a class="btn ghost" href="/admin/emails/${key}/edit">Annuler</a></div></form>
<div class="stack"><div class="card"><h2>Actions</h2><div class="row">
<form method="post" action="/admin/emails/${key}/test">${csrfField(ctx.csrf)}<button class="btn ghost">Envoyer le test à ${esc(ctx.user.email)}</button></form>
<form method="post" action="/admin/emails/${key}/reset" data-confirm="Rétablir les textes d'origine de ce message ?">${csrfField(ctx.csrf)}<button class="btn bad">Rétablir les textes d'origine</button></form></div></div>
<div class="card"><h2>Aperçu (version enregistrée)</h2><div class="mail-prev"><iframe src="/admin/emails/${key}" title="Aperçu bureau" class="mp-desk" loading="lazy"></iframe><iframe src="/admin/emails/${key}" title="Aperçu mobile" class="mp-mob" loading="lazy"></iframe></div></div></div>
</div>`, { ...ctx, active: "emails", err });
};

// ---------- Statistiques (journaux nginx agrégés, sans cookie ni IP stockée) ----------
export const statsPage = (ctx, st, period = 30, extra = { top: [], miss: [] }) => {
  if (!st || !st.days) return layout("Statistiques", `<h1>Statistiques</h1><p class="muted">Aucune donnée pour le moment : l'agrégation des journaux s'exécute toutes les 15 minutes.</p>`, ctx);
  const all = Object.keys(st.days).sort(), P = [7, 30, 90].includes(period) ? period : 30;
  const days = all.slice(-P), prev = all.slice(-2 * P, -P);
  const viewsOf = (d) => st.days[d].views || 0;
  const rows = days.map((d) => ({ d, v: viewsOf(d) }));
  const max = Math.max(1, ...rows.map((r) => r.v));
  const total = rows.reduce((a, r) => a + r.v, 0), prevTotal = prev.reduce((a, d) => a + viewsOf(d), 0);
  const bots = days.reduce((a, d) => a + (st.days[d].bots || 0), 0);
  const best = rows.reduce((b, r) => (r.v > b.v ? r : b), { d: "", v: 0 });
  const delta = prev.length >= Math.min(P, 7) && prevTotal ? Math.round(((total - prevTotal) / prevTotal) * 100) : null;
  const sum = (key) => { const t = {}; for (const d of days) for (const [k, n] of Object.entries(st.days[d][key] || {})) t[k] = (t[k] || 0) + n; return Object.entries(t).sort((a, b) => b[1] - a[1]).slice(0, 15); };
  const tab = (n) => `<a class="tabl${P === n ? " on" : ""}" href="/admin/stats?d=${n}"${P === n ? ' aria-current="page"' : ""}>${n} jours</a>`;
  const W = 720, H = 150, L = 34, bw = (W - L) / Math.max(rows.length, 1), fmtD = (d) => new Date(d + "T12:00:00").toLocaleDateString("fr-FR", { day: "numeric", month: "short" });
  const weekend = (d) => [0, 6].includes(new Date(d + "T12:00:00").getDay());
  const chart = `<svg viewBox="0 -10 ${W} ${H + 36}" role="img" aria-label="Pages vues par jour sur ${P} jours" class="chart">
${[0, 0.5, 1].map((f) => `<line x1="${L}" x2="${W}" y1="${(H - H * f).toFixed(1)}" y2="${(H - H * f).toFixed(1)}" class="grid"/><text x="${L - 6}" y="${(H - H * f + 4).toFixed(1)}" text-anchor="end" class="axis">${Math.round(max * f)}</text>`).join("")}
${rows.map((r, i) => { const h = Math.round((r.v / max) * H); return `<rect x="${(L + i * bw + 1).toFixed(1)}" y="${H - h}" width="${Math.max(bw - 2, 1).toFixed(1)}" height="${h}" class="bar${weekend(r.d) ? " we" : ""}"><title>${fmtD(r.d)} : ${r.v} page${r.v > 1 ? "s" : ""} vue${r.v > 1 ? "s" : ""}</title></rect>`; }).join("")}
<text x="${L}" y="${H + 18}" class="axis">${rows.length ? fmtD(rows[0].d) : ""}</text><text x="${(W + L) / 2}" y="${H + 18}" text-anchor="middle" class="axis">${rows.length ? fmtD(rows[Math.floor(rows.length / 2)].d) : ""}</text><text x="${W}" y="${H + 18}" text-anchor="end" class="axis">${rows.length ? fmtD(rows[rows.length - 1].d) : ""}</text></svg>`;
  const list = (title, entries, link, hint) => {
    const top = Math.max(1, ...entries.map((e) => e[1])), tot = entries.reduce((a, e) => a + e[1], 0) || 1;
    return `<div class="card"><h2>${title}</h2>${hint ? `<p class="muted">${hint}</p>` : ""}<table class="tbl stl"><tbody>${entries.map(([k, n]) => `<tr><td class="lab">${link ? `<a href="${esc(k)}" target="_blank" rel="noopener">${esc(k)}</a>` : esc(k)}</td><td class="mt"><meter min="0" max="${top}" value="${n}" aria-hidden="true"></meter></td><td class="num">${n}<small class="muted"> ${Math.round((n / tot) * 100)} %</small></td></tr>`).join("") || '<tr><td class="muted">Rien sur cette période.</td></tr>'}</tbody></table></div>`;
  };
  return layout("Statistiques", `
<div class="bar"><h1>Statistiques</h1><div class="row filt">${tab(7)}${tab(30)}${tab(90)}</div></div>
<p class="muted">Calculées à partir des journaux du serveur : aucun cookie, aucun pisteur, aucune adresse IP conservée. Les robots connus sont exclus. Dernière mise à jour : ${esc(st.updated ? new Date(st.updated).toLocaleString("fr-FR") : "—")}.</p>
<div class="kpis"><div class="card"><strong>${total}</strong><span class="muted">pages vues${delta === null ? "" : ` <span class="trend ${delta >= 0 ? "up" : "down"}">${delta >= 0 ? "▲ +" : "▼ "}${delta} %</span> vs période précédente`}</span></div><div class="card"><strong>${rows.length ? Math.round(total / rows.length) : 0}</strong><span class="muted">par jour (moyenne)</span></div><div class="card"><strong>${best.v}</strong><span class="muted">meilleur jour${best.d ? " : " + esc(fmtD(best.d)) : ""}</span></div><div class="card"><strong>${bots}</strong><span class="muted">requêtes de robots exclues</span></div></div>
<div class="card"><h2>Pages vues par jour</h2>${chart}<p class="muted">Les week-ends sont en bleu. Survolez une barre pour le détail.</p></div>
<div class="grid2">${list("Pages les plus lues", sum("pages"), true)}${list("Sites référents", sum("refs"), false, "D'où viennent vos lecteurs.")}</div>
${(() => {
    // Les scans de vulnérabilités (wp-login.php, .env, base de données…) sont déjà refusés par nginx : on les sépare des vrais liens cassés.
    const SCAN = /(\.(php|env|mjs|cjs|db|sql|bak|zip|tar|gz|git|ya?ml|ini|log|asp|aspx|jsp|cgi)\b|wp-|phpmyadmin|node_modules|package(-lock)?\.json|config\.|(^|\/)\.|^\/(data|server|releases|dist|config|deploy|scripts|admin|cgi-bin|vendor|backup|lib)(\/|$))/i;
    const all = sum("nf"), real = all.filter(([k]) => !SCAN.test(k)), scans = all.filter(([k]) => SCAN.test(k));
    return list("Liens cassés probables (404)", real, false, "Pages réellement absentes du blog (ancien article supprimé, lien mal écrit). Corrigez le lien ou ajoutez une redirection.")
      + list("Scans automatiques bloqués", scans, false, "Tentatives sur des fichiers sensibles (.env, base de données, code…) : toutes refusées par le serveur (404 ou 403). Rien à corriger.");
  })()}
<div class="split"><div class="card"><h2>Articles les plus lus</h2>${extra.top.length ? `<table class="tbl"><thead><tr><th>Article</th><th>Lectures</th><th>Évolution</th></tr></thead><tbody>${extra.top.map((r) => { const d = r.prev ? Math.round(((r.n - r.prev) / r.prev) * 100) : null; return `<tr><td><a href="/admin/posts/${esc(r.slug)}">${esc(r.title)}</a></td><td>${r.n}</td><td>${d === null ? '<span class="muted">nouveau</span>' : `<span class="trend ${d >= 0 ? "up" : "down"}">${d >= 0 ? "▲ +" : "▼ "}${d} %</span>`}</td></tr>`; }).join("")}</tbody></table>` : '<p class="muted">Pas encore de lectures enregistrées sur la période.</p>'}</div>
<div class="card"><h2>Recherches sans résultat</h2>${extra.miss.length ? `<p class="muted">Ce que les lecteurs cherchent sans le trouver : des idées d'articles.</p><ul class="hist">${extra.miss.map((r) => `<li><strong>${esc(r.term)}</strong> <span class="muted">× ${r.n}</span></li>`).join("")}</ul>` : '<p class="muted">Aucune recherche sans résultat sur la période.</p>'}</div></div>`, ctx);
};

// ---------- Qualité du contenu (accessibilité, SEO, liens) ----------
const FIXABLE = /^(Titre de niveau 1|Saut de niveau|Image sans description|Pas de résumé|Aucun tag)/;
export const qualityPage = (ctx, lint, fix, links) => {
  const issues = lint?.issues || [];
  const by = (l) => issues.filter((i) => i.level === l);
  const block = (title, cls, list) => list.length ? `<div class="card"><h2><span class="pill ${cls}">${list.length}</span> ${title}</h2><ul class="hist">${list.map((i) => `<li><a href="/admin/${i.kind}s/${esc(i.slug)}">${esc(i.where)}</a> — ${esc(i.msg)}${FIXABLE.test(i.msg) ? ` <form method="post" action="/admin/quality/fix" class="inl">${csrfField(ctx.csrf)}<input type="hidden" name="kind" value="${esc(i.kind)}"><input type="hidden" name="slug" value="${esc(i.slug)}"><button class="btn sm" title="Corriger ce point automatiquement (une version précédente est conservée)">Corriger</button></form>` : ""}</li>`).join("")}</ul></div>` : "";
  return layout("Qualité", `
<h1>Qualité du contenu</h1>
<div class="card"><form method="post" action="/admin/quality/fix" data-confirm="Appliquer les corrections automatiques à tous les articles et pages ? Une version précédente est conservée dans l'historique de chacun.">${csrfField(ctx.csrf)}
<div class="row"><button class="btn">Corriger automatiquement</button><span class="muted">Corrige ce qui peut l'être sans risque, avec sauvegarde dans l'historique.</span></div></form>
<details><summary>Que corrige ce bouton ?</summary><ul class="hist"><li>Titres de niveau 1 (#) dans le texte → niveau 2, et sauts de niveau comblés.</li><li>Images sans description → texte alternatif tiré de la médiathèque ou du nom du fichier.</li><li>Liens sans texte → l'adresse du lien comme texte.</li><li>Résumé absent → généré depuis le début du texte (155 caractères).</li><li>Aucun tag → tags existants repérés dans le texte.</li></ul><p class="muted">Les liens internes cassés, les textes de lien peu explicites et les contenus courts demandent votre relecture.</p></details>
${fix ? `<p class="flash ok">Dernière correction (${esc(new Date(fix.when).toLocaleString("fr-FR"))}) : ${fix.items} contenu(s) modifié(s) — ${Object.entries(fix.counts).filter(([, n]) => n).map(([k, n]) => n + " " + k).join(", ") || "rien à corriger"}.</p>` : ""}</div>
<p class="muted">Contrôle automatique à chaque publication : accessibilité (descriptions d'images, hiérarchie des titres, liens explicites), liens internes cassés et SEO. Dernier contrôle : ${esc(lint?.when ? new Date(lint.when).toLocaleString("fr-FR") : "—")}.</p>
${!ctx.linkCheck ? "" : (() => {
  const li = (arr) => arr.map((b) => `<li><a href="${esc(b.url)}" target="_blank" rel="noopener noreferrer">${esc(b.url.length > 90 ? b.url.slice(0, 90) + "…" : b.url)}</a> <span class="pill warn">${esc(b.why)}</span><br><span class="muted">dans : ${b.pages.map((x) => `<a href="/admin/posts/${esc(x)}">${esc(x)}</a>`).join(", ")}</span></li>`).join("");
  return `<div class="card"><h2>Liens externes</h2><p class="muted">Contrôle automatique chaque semaine des liens https des articles publiés. ${links ? `Dernier contrôle : ${esc(new Date(links.at).toLocaleString("fr-FR"))} · ${links.total} lien${links.total > 1 ? "s" : ""} vérifié${links.total > 1 ? "s" : ""}.` : "Pas encore de contrôle."}</p>
${links ? (links.broken.length ? `<p><span class="pill warn">${links.broken.length}</span> lien${links.broken.length > 1 ? "s" : ""} cassé${links.broken.length > 1 ? "s" : ""}</p><ul class="hist">${li(links.broken)}</ul>` : '<p class="flash ok">Aucun lien cassé.</p>') : ""}
${links?.soft?.length ? `<details><summary>${links.soft.length} lien${links.soft.length > 1 ? "s" : ""} à vérifier à la main (accès refusé aux robots)</summary><ul class="hist">${li(links.soft)}</ul></details>` : ""}
<form method="post" action="/admin/system/linkcheck" class="inl">${csrfField(ctx.csrf)}<button class="btn ghost sm">Vérifier maintenant</button></form></div>`; })()}
${issues.length ? "" : '<p class="flash ok">Aucun problème détecté.</p>'}
${block("Erreurs à corriger", "warn", by("error"))}${block("Avertissements (accessibilité, qualité)", "sched", by("warn"))}${block("Suggestions", "ok", by("info"))}`, ctx);
};

// Rubriques préparées pour les extensions et les thèmes : l'emplacement dans le menu et les pages existent, le chargement de contenu tiers pas encore.
const MODULES = [["monetisation", "Monétisation", "Moteur d'affiliation (désactivé par défaut)"], ["waf", "Pare-feu (WAF)", "Règles nginx, détection et blocage"], ["cache", "Cache et CDN", "En-têtes, purge, Cloudflare / Bunny / Fastly"],
  ["sauvegardes", "Sauvegardes", "Jeux locaux, destinations distantes chiffrées"], ["langues", "Langues", "Traductions et interface multilingue"], ["migration", "Migration WordPress", "Import d'un export WordPress"]];
export const extensionsPage = (ctx) => layout("Extensions", `<div class="bar"><h1>Extensions</h1></div>
<div class="card"><h2>Aucune extension installée</h2><p class="muted">Les extensions ajouteront des fonctions à MD-CMS (rubriques d'administration, blocs, intégrations) sans toucher au cœur du logiciel. Cette rubrique listera celles qui sont installées, pour les activer, les désactiver ou les supprimer. <strong>Le chargement d'extensions n'est pas encore disponible.</strong></p></div>
<div class="card"><h2>Modules intégrés</h2><p class="muted">Ces fonctions sont déjà des modules séparés du cœur ; elles préfigurent ce que sera une extension.</p>
<ul class="stack">${MODULES.map(([a, l, d]) => `<li><a href="/admin/${a}">${esc(l)}</a> <span class="muted">— ${esc(d)}</span></li>`).join("")}</ul></div>
<div class="card"><h2>Pour les développeurs</h2><p class="muted">Le menu de l'administration est un registre (<code>server/menu.mjs</code>) : une extension y ajoute sa rubrique avec <code>registerMenuItem()</code>. Les entrées sont validées (libellé, adresse limitée à <code>/admin/</code>, icône) et réservées à l'administrateur tant que leur rubrique n'est pas déclarée dans les droits d'un autre rôle.</p></div>`, { ...ctx, active: "extensions" });

export const themesPage = (ctx) => layout("Thèmes", `<div class="bar"><h1>Thèmes</h1></div>
<div class="card"><h2>Thème actif : thème par défaut</h2><p class="muted">Clair ou sombre selon l'appareil du lecteur, typographie et mise en page de MD-CMS. Les couleurs, le logo et l'en-tête se règlent dans <a href="/admin/settings">Réglages</a>, la colonne latérale du site dans <a href="/admin/widgets">Widgets</a> et la navigation dans <a href="/admin/menu">Menus du site</a>.</p></div>
<div class="card"><h2>Installer un thème</h2><p class="muted">L'installation de thèmes tiers n'est pas encore disponible. Cette rubrique permettra de les ajouter, de les activer et de les supprimer.</p></div>`, { ...ctx, active: "themes" });
