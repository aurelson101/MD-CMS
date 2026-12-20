// Rubrique « WAF » de l'administration (administrateur uniquement : aucune zone dans ROLE_AREAS).
import { esc } from "../lib/markdown.mjs";
import { getWaf, patchWaf, getLists, parseCidr, net64, RULE_LABELS, RULE_KEYS } from "./config.mjs";
import { cleanUa, cleanPath } from "./render.mjs";
import { writeConfig, status, events, addBlack, addAllow, removeFrom, tick, f2bStatus } from "./service.mjs";

const TABS = [["", "Vue d'ensemble"], ["lists", "Listes noire et blanche"], ["rules", "Règles"], ["events", "Événements"]];
const OK = { saved: "Réglages enregistrés : application en cours (quelques secondes).", added: "Entrée ajoutée.", removed: "Entrée retirée.", done: "Action effectuée." };
const clamp = (v, lo, hi, d) => { const x = parseInt(v, 10); return Number.isFinite(x) ? Math.min(hi, Math.max(lo, x)) : d; };
const fdate = (t) => (t ? new Date(t).toLocaleString("fr-FR") : "—");
const chk = (name, on, label, hint = "") => `<label class="chk"><input type="checkbox" name="${name}" value="1"${on ? " checked" : ""}> <span>${label}${hint ? `<br><small class="muted">${hint}</small>` : ""}</span></label>`;
const MODES = { off: "Désactivé", detect: "Détection (journalise, ne bloque pas)", block: "Blocage" };

export function createWafAdmin(D) {
  const { V, send, redirect, gate, ctxOf, csrfOk, badCsrf, readBody, audit, clientIp } = D;
  const form = (ctx, action, inner, cls = "stack") => `<form method="post" action="/admin/waf/${action}" class="${cls}">${V.csrfField(ctx.csrf)}${inner}</form>`;
  const base = (title, sub, body, ctx, x = {}) => V.layout(`WAF — ${title}`, `
<div class="bar"><h1>WAF</h1></div>
<nav class="row filt" aria-label="Sections du WAF">${TABS.map(([k, l]) => `<a class="tabl${k === sub ? " on" : ""}" href="/admin/waf${k ? "/" + k : ""}"${k === sub ? ' aria-current="page"' : ""}>${l}</a>`).join("")}</nav>
${x.ok ? `<p class="flash ok" role="status">${esc(OK[x.ok] || "")}</p>` : ""}${x.err ? `<p class="flash err" role="alert">${esc(x.err)}</p>` : ""}${body}`, { ...ctx, active: "waf" });

  const overview = (ctx, x, me) => {
    const c = getWaf(), st = status(), ev = events(), l = getLists(), now = Date.now();
    const act = l.black.filter((e) => !e.expires || e.expires > now).length, meAllowed = l.allow.some((e) => { const p = parseCidr(e.ip); return p && p.ip === me; });
    const day = Date.now() - 86400_000, n24 = (ev.recent || []).filter((e) => Date.parse(e.t) >= day).length, blocked = (ev.recent || []).filter((e) => /^blocked/.test(e.a) && Date.parse(e.t) >= day).length;
    return base("Vue d'ensemble", "", `
<p class="muted">Pare-feu applicatif au niveau nginx pour <code>blog.example.com</code> : listes d'adresses, outils d'attaque connus, chemins de scanners et motifs d'injection dans l'URL. Il ne remplace ni fail2ban (déjà actif sur vos journaux) ni les protections de l'application ; il ne lit pas le corps des requêtes.</p>
<div class="kpis"><div class="card stat"><span class="muted">Mode</span><strong>${esc(MODES[c.mode].split(" (")[0])}</strong></div>
<div class="card stat"><span class="muted">Adresses bloquées</span><strong>${act}</strong></div>
<div class="card stat"><span class="muted">Événements (24 h)</span><strong>${n24}</strong><small class="muted">dont ${blocked} bloqué(s)</small></div>
<div class="card stat"><span class="muted">Application nginx</span><strong>${st.error ? "Erreur" : st.applied ? "OK" : st.installed ? "En attente" : "Non installé"}</strong><small class="muted">${esc(st.error || (st.ts ? fdate(st.ts) : "unités systemd à installer"))}</small></div></div>
${!st.installed ? `<p class="flash err" role="alert">Le service d'application n'est pas encore installé sur le serveur : les réglages sont enregistrés mais pas appliqués (voir deploy/ et WAF.md).</p>` : ""}
${form(ctx, "mode", `<div class="card"><h2>Mode</h2>
<div class="seg" role="radiogroup" aria-label="Mode du WAF">${Object.entries(MODES).map(([k, v]) => `<label class="${k}"><input type="radio" name="mode" value="${k}"${c.mode === k ? " checked" : ""}><span>${esc(v.split(" (")[0])}</span></label>`).join("")}</div>
<p class="muted"><strong>Conseil :</strong> démarrez en <em>Détection</em> quelques jours, regardez l'onglet Événements (aucun faux positif sur vos pages), puis passez en <em>Blocage</em>.</p>
${V.field("Réponse en cas de blocage", `<select name="status"><option value="403"${c.status === 403 ? " selected" : ""}>403 — page « accès refusé »</option><option value="444"${c.status === 444 ? " selected" : ""}>444 — connexion fermée sans réponse (plus discret)</option></select>`)}
${!meAllowed ? chk("addme", true, `Ajouter mon adresse <code>${esc(me)}</code> à la liste blanche (recommandé : évite de vous bloquer)`) : `<p class="muted">Votre adresse <code>${esc(me)}</code> est en liste blanche.</p>`}
${chk("confirm", false, "Je comprends qu'en mode Blocage, les requêtes correspondant aux règles reçoivent une erreur.")}
<button class="btn">Enregistrer le mode</button></div>`)}
<div class="card"><h2>Coupure d'urgence</h2><p class="muted">Si vous ne pouvez plus accéder à l'administration, connectez-vous en SSH : <code>sudo blog-waf-apply off</code> neutralise immédiatement le WAF (nginx rechargé). Vos réglages sont conservés.</p></div>`, ctx, x);
  };

  const lists = (ctx, x, me) => {
    const l = getLists(), now = Date.now();
    const tbl = (kind, rows) => `<table class="tbl wide"><thead><tr><th>Adresse / plage</th><th>Note</th><th>Origine</th><th>Ajoutée</th><th>Expire</th><th></th></tr></thead><tbody>${rows.map((e) => `<tr><td data-l="Adresse"><code>${esc(e.ip)}</code></td><td data-l="Note">${esc(e.note || "")}</td><td data-l="Origine">${esc(e.source || "manuel")}</td><td data-l="Ajoutée">${fdate(e.added)}</td><td data-l="Expire">${e.expires ? fdate(e.expires) : "jamais"}</td><td>${form(ctx, "list-del", `<input type="hidden" name="kind" value="${kind}"><input type="hidden" name="ip" value="${esc(e.ip)}"><button class="btn ghost sm">Retirer</button>`, "inl")}</td></tr>`).join("") || '<tr><td colspan="6" class="muted">Aucune entrée.</td></tr>'}</tbody></table>`;
    return base("Listes", "lists", `
<div class="card"><h2>Liste noire</h2><p class="muted">Ces adresses reçoivent l'erreur de blocage (en mode Blocage). Les bannissements automatiques y apparaissent avec leur expiration.</p>
${form(ctx, "list-add", `<input type="hidden" name="kind" value="black"><div class="grid2">${V.field("Adresse IP ou plage CIDR", `<input name="ip" required maxlength="50" placeholder="203.0.113.7 ou 203.0.113.0/24" autocomplete="off" spellcheck="false">`)}${V.field("Note (facultative)", `<input name="note" maxlength="80">`)}${V.field("Durée", `<select name="hours"><option value="0">Définitive</option><option value="24">24 heures</option><option value="168">7 jours</option><option value="720">30 jours</option></select>`)}</div><button class="btn">Bloquer</button>`)}
${tbl("black", l.black.filter((e) => !e.expires || e.expires > now))}</div>
<div class="card"><h2>Liste blanche</h2><p class="muted">Ces adresses ne sont jamais bloquées ni bannies, quelle que soit la règle. Ajoutez vos adresses d'administration et vos outils de supervision.</p>
${form(ctx, "list-add", `<input type="hidden" name="kind" value="allow"><div class="grid2">${V.field("Adresse IP ou plage CIDR", `<input name="ip" required maxlength="50" value="${esc(me)}" autocomplete="off" spellcheck="false">`, "Pré-rempli avec votre adresse actuelle")}${V.field("Note (facultative)", `<input name="note" maxlength="80" placeholder="Mon poste">`)}</div><button class="btn">Autoriser</button>`)}
${tbl("allow", l.allow)}</div>`, ctx, x);
  };

  const rules = (ctx, x) => {
    const c = getWaf();
    return base("Règles", "rules", `${form(ctx, "rules-save", `<div class="card"><h2>Détection</h2>
${Object.entries(RULE_LABELS).map(([k, [t, h]]) => chk("r_" + k, c.rules[k], esc(t), esc(h))).join("")}</div>
<div class="card"><h2>Règles personnalisées</h2><p class="muted">Sous-chaînes littérales uniquement (lettres, chiffres, <code>. _ - /</code>) : aucune expression régulière à écrire, donc aucun risque de casser nginx.</p>
${V.field("User-Agents à refuser (un par ligne)", `<textarea name="ua" rows="4" class="mono" maxlength="1500">${esc(c.customUa.join("\n"))}</textarea>`, "Ex : badbot, semrush")}
${V.field("Chemins à refuser (un par ligne)", `<textarea name="paths" rows="4" class="mono" maxlength="1500">${esc(c.customPaths.join("\n"))}</textarea>`, "Ex : /backup, /old-site/")}</div>
<div class="card"><h2>Bannissement automatique</h2><p class="muted">Une adresse qui déclenche trop de règles est ajoutée à la liste noire pour une durée limitée (jamais si elle est en liste blanche ou privée).</p>
${chk("auto", c.auto.enabled, "Activer le bannissement automatique")}
<div class="grid2">${V.field("Nombre d'événements", `<input type="number" name="th" min="2" max="500" value="${c.auto.threshold}">`)}${V.field("sur (minutes)", `<input type="number" name="win" min="1" max="120" value="${c.auto.windowMin}">`)}${V.field("Durée du bannissement (heures)", `<input type="number" name="ban" min="1" max="720" value="${c.auto.banHours}">`)}</div>
<h3>Escalade vers fail2ban (pare-feu)</h3>
<p class="muted">Une adresse refusée en rafale par le WAF est bannie au niveau du pare-feu (ufw) : ses paquets n'atteignent plus nginx, pour une durée qui double à chaque récidive. Actif uniquement en mode <strong>Blocage</strong> ; les adresses de la liste blanche ne sont jamais bannies.</p>
${chk("f2b", c.f2b.enabled, "Activer l'escalade fail2ban")}
<div class="grid2">${V.field("Refus avant bannissement", `<input type="number" name="f2br" min="2" max="999" value="${c.f2b.maxretry}">`)}${V.field("sur (minutes)", `<input type="number" name="f2bw" min="1" max="1440" value="${c.f2b.findtimeMin}">`)}${V.field("Durée du bannissement (heures)", `<input type="number" name="f2bh" min="1" max="720" value="${c.f2b.banHours}">`)}</div>
${(() => { const f = f2bStatus(); return f ? `<p class="muted">Dernière application : ${f.ok ? "réussie" : "<strong>échec</strong>"} — ${esc(f.msg)} (${fdate(f.ts)}).</p>` : '<p class="muted">Pas encore appliquée sur le serveur (jail fail2ban non installée ?).</p>'; })()}
<h3>Alertes e-mail</h3><p class="muted">Un e-mail à l'administrateur, au plus une fois par heure.</p>
${chk("al", c.alerts.enabled, "Activer les alertes")}${chk("alban", c.alerts.onBan, "Prévenir à chaque bannissement automatique")}
<div class="grid2">${V.field("Pic d'événements : seuil", `<input type="number" name="alsp" min="5" max="5000" value="${c.alerts.spike}">`, "Alerte si ce nombre de requêtes suspectes est atteint")}${V.field("sur (minutes)", `<input type="number" name="alwin" min="1" max="120" value="${c.alerts.windowMin}">`)}</div>
<button class="btn">Enregistrer les règles</button></div>`)}
<div class="card"><h2>Exceptions</h2><p class="muted">Ignorer une règle pour les adresses qui commencent par un chemin (faux positif). Plus précis que de désactiver la règle partout. Utilisez le bouton « Exception » de l'onglet Événements pour créer une exception depuis un événement réel.</p>
<table class="tbl wide"><thead><tr><th>Règle</th><th>Chemin</th><th>Note</th><th></th></tr></thead><tbody>${c.exceptions.map((e, i) => `<tr><td data-l="Règle"><code>${esc(e.rule === "*" ? "toutes les règles d'URL" : e.rule)}</code></td><td data-l="Chemin"><code>${esc(e.path)}</code></td><td data-l="Note">${esc(e.note || "")}</td><td>${form(ctx, "exc-del", `<input type="hidden" name="i" value="${i}"><button class="btn ghost sm">Retirer</button>`, "inl")}</td></tr>`).join("") || '<tr><td colspan="4" class="muted">Aucune exception.</td></tr>'}</tbody></table>
${form(ctx, "exc-add", `<div class="grid2">${V.field("Règle", `<select name="rule"><option value="*">Toutes les règles d'URL</option>${[...RULE_KEYS, "custom-path"].map((k) => `<option value="${k}">${esc(k)}</option>`).join("")}</select>`)}${V.field("Chemin (commence par /)", `<input name="path" required maxlength="80" placeholder="/recherche/" autocomplete="off" spellcheck="false">`)}${V.field("Note", `<input name="note" maxlength="80">`)}</div><button class="btn ghost">Ajouter l'exception</button>`)}</div>
<p class="muted">Les règles ne s'appliquent qu'en mode Détection ou Blocage. Le renouvellement Let's Encrypt (<code>/.well-known/acme-challenge/</code>) n'est jamais bloqué.</p>`, ctx, x);
  };

  const eventsPage = (ctx, x) => {
    const ev = events();
    const exc = (e) => { const rule = String(e.r || "").split(/[+ ]/).find((x) => [...RULE_KEYS, "custom-path"].includes(x)); return rule ? form(ctx, "exc-add", `<input type="hidden" name="rule" value="${esc(rule)}"><input type="hidden" name="path" value="${esc(String(e.u).split("?")[0].slice(0, 80))}"><input type="hidden" name="note" value="Depuis un événement"><button class="btn ghost sm" title="Ignorer la règle ${esc(rule)} pour ce chemin">Exception</button>`, "inl") : ""; };
    const act = (ip) => form(ctx, "ban", `<input type="hidden" name="ip" value="${esc(ip)}"><button class="btn ghost sm" name="op" value="black">Bloquer</button> <button class="btn ghost sm" name="op" value="allow">Autoriser</button>`, "inl");
    return base("Événements", "events", `
<p class="muted">Mis à jour chaque minute depuis le journal nginx du WAF. ${ev.at ? `Dernière lecture : ${fdate(ev.at)}.` : "Aucune lecture pour l'instant."}</p>
<div class="grid2"><div class="card"><h2>Adresses les plus actives (24 h)</h2><table class="tbl"><tbody>${(ev.ips || []).slice(0, 12).map((i) => `<tr><td><code>${esc(i.ip)}</code><br><small class="muted">${esc((i.reasons || []).join(", "))}</small></td><td>${i.n}</td><td>${act(i.ip)}</td></tr>`).join("") || '<tr><td class="muted">Rien à signaler.</td></tr>'}</tbody></table></div>
<div class="card"><h2>Par règle (24 h)</h2><table class="tbl"><tbody>${Object.entries(ev.reasons || {}).sort((a, b) => b[1] - a[1]).slice(0, 12).map(([r, n]) => `<tr><td>${esc(r || "—")}</td><td>${n}</td></tr>`).join("") || '<tr><td class="muted">Aucun événement.</td></tr>'}</tbody></table></div></div>
<table class="tbl wide"><thead><tr><th>Date</th><th>IP</th><th>Requête</th><th>Règle</th><th>Action</th></tr></thead><tbody>${(ev.recent || []).slice(0, 80).map((e) => `<tr><td data-l="Date">${fdate(Date.parse(e.t))}</td><td data-l="IP"><code>${esc(e.ip)}</code></td><td data-l="Requête">${esc(e.m)} ${esc(e.u)}<br><small class="muted">${esc(e.ua)}</small></td><td data-l="Règle">${esc(e.r)}</td><td data-l="Action"><span class="pill ${/^blocked/.test(e.a) ? "ok" : "warn"}">${esc(e.a)}</span> <small class="muted">HTTP ${esc(e.s)}</small> ${exc(e)}</td></tr>`).join("") || '<tr><td colspan="5" class="muted">Aucun événement.</td></tr>'}</tbody></table>`, ctx, x);
  };

  async function act(sub, f, s, req, me) {
    switch (sub) {
      case "mode": {
        const mode = ["off", "detect", "block"].includes(f.mode) ? f.mode : "off";
        if (mode === "block" && f.confirm !== "1") return { err: "Cochez la confirmation pour activer le mode Blocage." };
        if (f.addme === "1") addAllow(me, "Mon adresse (ajoutée à l'activation)");
        patchWaf((c) => { c.mode = mode; c.status = f.status === "444" ? 444 : 403; });
        await audit(s.user.id, "waf_mode", req, mode); writeConfig(); return { ok: "saved" };
      }
      case "list-add": {
        try { if (f.kind === "allow") addAllow(f.ip, f.note); else addBlack(f.ip, { note: f.note, hours: clamp(f.hours, 0, 8760, 0), selfIp: me }); }
        catch (e) { return { err: e.message }; }
        await audit(s.user.id, "waf_list_add", req, `${f.kind} ${String(f.ip).slice(0, 50)}`); writeConfig(); return { ok: "added" };
      }
      case "list-del": removeFrom(f.kind, String(f.ip || "")); await audit(s.user.id, "waf_list_del", req, `${f.kind} ${String(f.ip).slice(0, 50)}`); writeConfig(); return { ok: "removed" };
      case "rules-save": {
        const ua = [...new Set(String(f.ua || "").split(/\r?\n/).map((x) => x.trim()).filter(Boolean))], paths = [...new Set(String(f.paths || "").split(/\r?\n/).map((x) => x.trim()).filter(Boolean))];
        if (ua.some((x) => !cleanUa(x))) return { err: "User-Agent invalide : 2 à 60 caractères parmi lettres, chiffres, . _ - / et espace." };
        if (paths.some((x) => !cleanPath(x))) return { err: "Chemin invalide : 2 à 80 caractères parmi lettres, chiffres, . _ - / %." };
        patchWaf((c) => { for (const k of Object.keys(RULE_LABELS)) c.rules[k] = f["r_" + k] === "1"; c.customUa = ua.slice(0, 40); c.customPaths = paths.slice(0, 40); Object.assign(c.auto, { enabled: f.auto === "1", threshold: clamp(f.th, 2, 500, 8), windowMin: clamp(f.win, 1, 120, 10), banHours: clamp(f.ban, 1, 720, 24) }); Object.assign(c.f2b, { enabled: f.f2b === "1", maxretry: clamp(f.f2br, 2, 999, 15), findtimeMin: clamp(f.f2bw, 1, 1440, 10), banHours: clamp(f.f2bh, 1, 720, 24) }); Object.assign(c.alerts, { enabled: f.al === "1", onBan: f.alban === "1", spike: clamp(f.alsp, 5, 5000, 60), windowMin: clamp(f.alwin, 1, 120, 10) }); });
        await audit(s.user.id, "waf_rules", req); writeConfig(); return { ok: "saved" };
      }
      case "exc-add": {
        const rule = [...RULE_KEYS, "custom-path", "*"].includes(f.rule) ? f.rule : null, path = cleanPath(String(f.path || "").trim());
        if (!rule || !path || !path.startsWith("/")) return { err: "Exception invalide : règle connue et chemin commençant par / (lettres, chiffres, . _ - / %)." };
        if (getWaf().exceptions.length >= 60) return { err: "Trop d'exceptions (60 maximum)." };
        patchWaf((c) => { if (!c.exceptions.some((e) => e.rule === rule && e.path === path)) c.exceptions.push({ rule, path, note: String(f.note || "").replace(/[\r\n<>]/g, " ").slice(0, 80) }); });
        await audit(s.user.id, "waf_exception", req, `${rule} ${path}`); writeConfig(); return { ok: "added" };
      }
      case "exc-del": { const i = Number(f.i); patchWaf((c) => { if (Number.isInteger(i) && i >= 0 && i < c.exceptions.length) c.exceptions.splice(i, 1); }); await audit(s.user.id, "waf_exception_del", req); writeConfig(); return { ok: "removed" }; }
      case "ban": {
        const target = parseCidr(f.ip)?.fam === 6 && !String(f.ip).includes("/") ? net64(f.ip) : f.ip;     // IPv6 : on bloque le /64
        try { if (f.op === "allow") addAllow(f.ip, "Depuis les événements"); else addBlack(target, { note: "Depuis les événements", hours: 168, selfIp: me }); }
        catch (e) { return { err: e.message }; }
        await audit(s.user.id, "waf_ban", req, `${f.op} ${String(f.ip).slice(0, 50)}`); writeConfig(); return { ok: "added" };
      }
    }
    return { err: "Action inconnue." };
  }

  return async function handle(req, res, path) {
    const s = await gate(req, res); if (!s) return;
    const sub = path.replace(/^\/admin\/waf\/?/, "").replace(/\/$/, ""), ctx = await ctxOf(s), q = new URL(req.url, "http://x").searchParams, me = clientIp(req);
    const x = { ok: OK[q.get("ok")] ? q.get("ok") : "" };
    if (req.method === "POST") {
      const f = Object.fromEntries(new URLSearchParams((await readBody(req, 20_000)).toString("utf8")).entries());
      if (!csrfOk(req, s, f)) return badCsrf(res, "/admin/waf");
      let r; try { r = await act(sub, f, s, req, me); } catch (e) { r = { err: "Erreur : " + String(e.message).slice(0, 160) }; }
      if (r.err) return send(res, 400, overview(ctx, { err: r.err }, me));
      return redirect(res, `/admin/waf${{ "list-add": "/lists", "list-del": "/lists", "rules-save": "/rules", "exc-add": "/rules", "exc-del": "/rules", ban: "/events" }[sub] || ""}?ok=${r.ok}`);
    }
    const page = { "": overview, lists, rules, events: eventsPage }[sub];
    if (!page) return send(res, 404, V.simplePage("Introuvable", "Page inconnue.", ["/admin/waf", "Retour"]));
    return send(res, 200, page(ctx, x, me));
  };
}
export { tick };
