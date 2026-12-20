// Rubrique « Sécurité » (administrateur) : adresse de l'administration, restriction par IP, état des protections.
import { randomBytes } from "node:crypto";
import { esc } from "../lib/markdown.mjs";
import { listItems } from "../lib/content.mjs";
import { getWaf } from "../waf/config.mjs";
import { getSecurity, patchSecurity, validPath, randomPath, writeConfig, applyStatus, expectedSha, helperInstalled, waitApplied, selfTest, validIps, ipAllowed, publicPath } from "./adminpath.mjs";

const NOTES = new Map();
const putNote = (t) => { const id = randomBytes(6).toString("hex"); NOTES.set(id, { t: String(t).slice(0, 400), exp: Date.now() + 120_000 }); for (const [k, v] of NOTES) if (v.exp < Date.now()) NOTES.delete(k); return id; };
const takeNote = (id) => { const n = NOTES.get(id); NOTES.delete(id); return n && n.exp > Date.now() ? n.t : ""; };
const chk = (name, on, label, hint = "") => `<label class="chk"><input type="checkbox" name="${name}" value="1"${on ? " checked" : ""}> <span>${label}${hint ? `<br><small class="muted">${hint}</small>` : ""}</span></label>`;
const fdate = (t) => (t ? new Date(t).toLocaleString("fr-FR") : "—");

export function createSecurityAdmin(D) {
  const { V, send, redirect, gate, ctxOf, csrfOk, badCsrf, readBody, audit, clientIp, mfaMissing } = D;
  const base = () => String(process.env.SITE_URL || "").replace(/\/$/, "");
  const form = (ctx, action, inner, cls = "stack", confirm = "") => `<form method="post" action="/admin/securite/${action}" class="${cls}"${confirm ? ` data-confirm="${esc(confirm)}"` : ""}>${V.csrfField(ctx.csrf)}${inner}</form>`;
  const page = (body, ctx, x = {}) => V.layout("Sécurité", `<div class="bar"><h1>Sécurité</h1></div>
${x.ok ? `<p class="flash ok" role="status">${esc(x.ok)}</p>` : ""}${x.err ? `<p class="flash err" role="alert">${esc(x.err)}</p>` : ""}${body}`, { ...ctx, active: "securite" });

  const view = async (ctx, x = {}, me = "") => {
    const noMfa = await mfaMissing();
    const c = getSecurity(), st = applyStatus(), ok = Boolean(st?.ok && st.sha === expectedSha()), helper = helperInstalled(), waf = getWaf();
    const cur = `${base()}/${publicPath(c)}/`, stPill = !helper ? '<span class="pill warn">assistant nginx absent</span>' : st?.ok === false ? '<span class="pill warn">erreur nginx</span>' : ok ? '<span class="pill ok">nginx à jour</span>' : '<span class="pill warn">application en cours</span>';
    return page(`
<div class="card tight"><h2>1 · Adresse de l'administration</h2>
<p>Adresse actuelle : <code>${esc(cur)}</code> ${stPill}</p>
<p class="muted">Remplacer <code>/admin</code> par une adresse de votre choix cache la page de connexion aux robots qui testent systématiquement <code>/admin</code>. Ce n'est pas une protection à elle seule (gardez la double authentification), mais cela supprime l'essentiel du bruit des scanners. Les liens des e-mails du blog suivent automatiquement.</p>
${c.pending ? `<div class="card tight"><h3>Nouvelle adresse prête à tester</h3>
<p>Ouvrez <a href="/${esc(c.pending)}/login" target="_blank" rel="noopener"><code>${esc(base())}/${esc(c.pending)}/login</code></a> dans un <strong>nouvel onglet</strong> et vérifiez que la page de connexion s'affiche. <code>/admin</code> reste actif tant que vous n'avez pas activé la nouvelle adresse.</p>
${x.test ? `<p class="${x.test.ok ? "" : "err"}">${x.test.ok ? "✔" : "✘"} ${esc(x.test.msg)}</p>` : ""}
<div class="row start">${form(ctx, "retest", `<button class="btn ghost sm">Tester à nouveau</button>`, "inl")}${form(ctx, "cancel", `<button class="btn ghost sm">Annuler</button>`, "inl")}</div>
${form(ctx, "activate", `${chk("ok1", false, "J'ai ouvert la nouvelle adresse et la page de connexion s'affiche", "Après activation, <code>/admin</code> répondra « introuvable ». Notez la nouvelle adresse (un gestionnaire de mots de passe convient).")}<button class="btn">Activer cette adresse et masquer /admin</button>`)}</div>`
      : `${form(ctx, "prepare", `<div class="grid2">${V.field("Nouvelle adresse (sans /)", `<input name="path" required minlength="6" maxlength="40" pattern="[a-z0-9][a-z0-9\\-]{4,38}[a-z0-9]" value="${esc(x.suggest || "")}" placeholder="gestion-4f8a2c91d0" autocomplete="off" spellcheck="false">`, "6 à 40 caractères : minuscules, chiffres, tirets. Évitez un mot devinable (admin, login, gestion…) : préférez une adresse aléatoire.")}</div>
${chk("appOnly", c.appOnly, "Mon hébergeur transmet toutes les adresses à l'application (sans nginx géré par le blog)", "À cocher sur un hébergement mutualisé : l'adresse est alors gérée uniquement par l'application.")}
<div class="row start"><button class="btn">Préparer et tester</button></div>`)}
${form(ctx, "suggest", `<button class="btn ghost sm">Proposer une adresse aléatoire</button>`, "inl")}`}
${c.adminPath ? `<p class="muted">Pour revenir à <code>/admin</code> :</p>${form(ctx, "revert", `<button class="btn ghost sm">Revenir à /admin</button>`, "inl", "Revenir à l'adresse /admin ? L'adresse personnalisée cessera de fonctionner.")}` : ""}
<details><summary>Secours : retrouver l'accès si vous perdez l'adresse</summary><p class="muted">En SSH sur le serveur : <code>sudo blog-admin-apply off</code> rétablit <code>/admin</code> et retire la restriction d'IP. Sans accès root : <code>node scripts/reset-admin-path.mjs</code> dans le dossier du blog.</p></details></div>

<div class="card tight"><h2>2 · Restriction par adresse IP</h2>
<p class="muted">Seules les adresses listées peuvent atteindre l'administration (les autres reçoivent « interdit » dès nginx, avant même la page de connexion). Pratique avec une IP fixe ou un VPN ; <strong>risqué avec une IP qui change</strong> (domicile, mobile) : vous pourriez vous verrouiller. Votre adresse actuelle : <code>${esc(me)}</code>.</p>
${form(ctx, "ip-save", `${chk("on", c.ipAllow.enabled, "Activer la restriction par IP")}
${V.field("Adresses autorisées (une par ligne)", `<textarea name="list" rows="4" class="mono" maxlength="4000" placeholder="203.0.113.7\n198.51.100.0/24" spellcheck="false">${esc((c.ipAllow.list || []).join("\n"))}</textarea>`, "IPv4 ou IPv6, éventuellement avec un masque (/24). Votre adresse actuelle doit en faire partie.")}
<div class="row start"><button class="btn">Enregistrer</button></div>`)}</div>

<div class="card tight"><h2>3 · Autres protections</h2>
<ul class="checks">
<li>${noMfa === 0 ? "✔" : "✘"} Double authentification : ${noMfa === 0 ? "activée pour tous les administrateurs" : `<strong>${noMfa} administrateur(s) sans double authentification</strong> — <a href="/admin/mfa">l'activer</a>`}</li>
<li>${waf.mode === "block" ? "✔" : "⚠"} Pare-feu applicatif (WAF) : ${waf.mode === "block" ? "en blocage" : waf.mode === "detect" ? "en détection seulement" : "désactivé"} — <a href="/admin/waf">régler</a></li>
<li>✔ Limitation des tentatives de connexion (nginx) et bannissement automatique des échecs répétés (fail2ban)</li>
<li>✔ HTTPS strict (HSTS), cookies de session protégés, jetons CSRF sur chaque action, journal des actions — <a href="/admin/audit">consulter</a></li>
</ul></div>`, ctx, x);
  };

  async function act(sub, f, s, req, me) {
    const c = getSecurity();
    switch (sub) {
      case "suggest": return { suggest: randomPath() };
      case "prepare": {
        const p = String(f.path || "").trim().toLowerCase();
        if (!validPath(p)) return { err: "Adresse invalide : 6 à 40 caractères (minuscules, chiffres, tirets, sans double tiret), et pas un mot réservé ou un code de langue." };
        if ([...listItems("post", { drafts: true }), ...listItems("page", { drafts: true })].some((i) => i.slug === p)) return { err: "Cette adresse est déjà utilisée par un article ou une page." };
        if (p === c.adminPath) return { err: "C'est déjà l'adresse active." };
        const appOnly = f.appOnly === "1";
        if (!helperInstalled() && !appOnly) return { err: "L'assistant nginx n'est pas installé sur ce serveur : cochez « Mon hébergeur transmet toutes les adresses à l'application » si c'est le cas, sinon installez-le (voir docs/INSTALLATION.md et docs/CACHE-BACKUP.md)." };
        patchSecurity((x) => { x.pending = p; x.appOnly = appOnly; });
        writeConfig();
        if (!appOnly) { const a = await waitApplied(); if (!a || a.ok === false || a.sha !== expectedSha()) { patchSecurity((x) => { x.pending = ""; }); writeConfig(); return { err: `nginx n'a pas appliqué la configuration (${a?.msg || "pas de réponse"}). Rien n'a changé.` }; } }
        await audit(s.user.id, "admin_path_prepare", req, "adresse préparée");
        return { ok: "Nouvelle adresse préparée.", test: await selfTest(p, base()) };
      }
      case "retest": { if (!c.pending) return { err: "Aucune adresse en préparation." }; return { ok: "Test relancé.", test: await selfTest(c.pending, base()) }; }
      case "cancel": patchSecurity((x) => { x.pending = ""; }); writeConfig(); await audit(s.user.id, "admin_path_cancel", req); return { ok: "Préparation annulée." };
      case "activate": {
        if (!c.pending) return { err: "Aucune adresse en préparation." };
        if (f.ok1 !== "1") return { err: "Cochez la confirmation après avoir ouvert la nouvelle adresse." };
        const t = await selfTest(c.pending, base()); if (!t.ok) return { err: t.msg + " Activation refusée : vous perdriez l'accès.", test: t };
        const p = c.pending; patchSecurity((x) => { x.adminPath = p; x.pending = ""; }); writeConfig();
        await audit(s.user.id, "admin_path_activate", req, "adresse personnalisée activée");
        return { redirect: `/${p}/securite?note=${putNote("Adresse de l'administration activée : " + base() + "/" + p + "/ — notez-la, /admin est maintenant masqué.")}` };
      }
      case "revert": { patchSecurity((x) => { x.adminPath = ""; x.pending = ""; }); writeConfig(); await audit(s.user.id, "admin_path_revert", req); return { redirect: `/admin/securite?note=${putNote("Adresse /admin rétablie.")}`, raw: true }; }
      case "ip-save": {
        const on = f.on === "1", lines = String(f.list || "").split(/\s+/).filter(Boolean), good = validIps(lines);
        if (good.length !== lines.length) return { err: "Adresse invalide : IPv4 ou IPv6, avec masque éventuel (203.0.113.0/24)." };
        if (good.length > 50) return { err: "50 adresses au maximum." };
        if (on && !good.length) return { err: "Indiquez au moins une adresse autorisée (la vôtre : " + me + ")." };
        if (on && !ipAllowed(me, { ipAllow: { enabled: true, list: good } })) return { err: `Votre adresse actuelle (${me}) n'est pas dans la liste : vous vous verrouilleriez. Ajoutez-la.` };
        patchSecurity((x) => { x.ipAllow = { enabled: on, list: good }; }); writeConfig();
        if (helperInstalled()) { const a = await waitApplied(); if (!a || a.ok === false || a.sha !== expectedSha()) return { err: `Enregistré, mais nginx n'a pas appliqué la restriction (${a?.msg || "pas de réponse"}) ; l'application la fait respecter quand même.` }; }
        await audit(s.user.id, "admin_ip_allow", req, on ? `${good.length} adresse(s)` : "désactivée");
        return { ok: on ? `Restriction activée pour ${good.length} adresse(s).` : "Restriction désactivée." };
      }
    }
    return { err: "Action inconnue." };
  }

  return async function handle(req, res, path) {
    const s = await gate(req, res); if (!s) return;
    const sub = path.replace(/^\/admin\/securite\/?/, "").replace(/\/$/, ""), ctx = await ctxOf(s), q = new URL(req.url, "http://x").searchParams, me = clientIp(req);
    if (req.method === "POST") {
      const f = Object.fromEntries(new URLSearchParams((await readBody(req, 50_000)).toString("utf8")).entries());
      if (!csrfOk(req, s, f)) return badCsrf(res, "/admin/securite");
      let r; try { r = await act(sub, f, s, req, me); } catch (e) { r = { err: "Erreur : " + String(e.message).slice(0, 200) }; }
      if (r.redirect) { if (r.raw) res.adminRaw = true; return redirect(res, r.redirect); }
      if (r.err) return send(res, 400, await view(ctx, { err: r.err, test: r.test }, me));
      if (r.suggest || r.test) return send(res, 200, await view(ctx, { ok: r.ok, suggest: r.suggest, test: r.test }, me));
      return redirect(res, `/admin/securite?note=${putNote(r.ok)}`);
    }
    if (sub) return redirect(res, "/admin/securite");
    return send(res, 200, await view(ctx, { ok: q.get("note") ? takeNote(String(q.get("note")).slice(0, 12)) : "" }, me));
  };
}
