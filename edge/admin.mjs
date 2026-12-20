// Rubrique « Cache et CDN » : UNE page guidée. L'essentiel en haut (pages, CDN), le reste dans « Réglages avancés ».
// S'adapte à l'hébergement : serveur dédié (nginx piloté par le blog) ou mutualisé (fichier .htaccess, aucun accès root).
import { randomBytes } from "node:crypto";
import { esc } from "../lib/markdown.mjs";
import { getEdge, patchEdge, CDNS, IP_HEADERS, htmlCacheControl, setSecret, hasSecret } from "./config.mjs";
import { writeConfig, applyStatus, expectedSha } from "./service.mjs";
import { cacheInfo, cacheStats, clearCache, selfTest } from "./cache.mjs";
import { refreshRanges, purgeAll, testCdn, validRanges } from "./cdn.mjs";
import { hostingOf } from "./htaccess.mjs";
import { configured as amazonApiOn } from "../affiliate/creators.mjs";
import { ROOT } from "../lib/config.mjs";

// Messages détaillés à usage unique : l'adresse ne contient qu'un identifiant aléatoire, jamais le texte (un lien forgé ne peut pas afficher un message arbitraire)
const NOTES = new Map();
const putNote = (t) => { const id = randomBytes(6).toString("hex"); NOTES.set(id, { t: String(t).slice(0, 300), exp: Date.now() + 120_000 }); for (const [k, v] of NOTES) if (v.exp < Date.now()) NOTES.delete(k); return id; };
const takeNote = (id) => { const n = NOTES.get(id); NOTES.delete(id); return n && n.exp > Date.now() ? n.t : ""; };

const clamp = (v, lo, hi, d) => { const x = parseInt(v, 10); return Number.isFinite(x) ? Math.min(hi, Math.max(lo, x)) : d; };
const fdate = (t) => (t ? new Date(t).toLocaleString("fr-FR") : "—");
const chk = (name, on, label, hint = "") => `<label class="chk"><input type="checkbox" name="${name}" value="1"${on ? " checked" : ""}> <span>${label}${hint ? `<br><small class="muted">${hint}</small>` : ""}</span></label>`;
const sel = (name, cur, opts) => `<select name="${name}">${opts.map(([v, l]) => `<option value="${esc(v)}"${String(cur) === String(v) ? " selected" : ""}>${esc(l)}</option>`).join("")}</select>`;
const DRIVERS = [["disk", "Disque (par défaut)"], ["redis", "Redis"], ["memory", "Mémoire (effacée à chaque redémarrage)"], ["off", "Désactivé"]];
// Où trouver chaque identifiant : l'écran le plus fréquent d'incompréhension
const HELP = {
  cloudflare: { id: "zoneId", idLabel: "Zone ID", idHelp: "Cloudflare → votre domaine → « Vue d'ensemble » → colonne de droite, « ID de zone ».", tokLabel: "Jeton d'API", tokHelp: "Mon profil → Jetons d'API → Créer un jeton → modèle personnalisé : permission « Zone · Cache Purge · Purge », limitée à ce seul domaine." },
  bunny: { id: "pullZoneId", idLabel: "Pull Zone ID", idHelp: "bunny.net → CDN → votre Pull Zone : le nombre à la fin de l'adresse de la page.", tokLabel: "Clé API", tokHelp: "Compte → Paramètres → API → « API Key »." },
  fastly: { id: "serviceId", idLabel: "Service ID", idHelp: "Fastly → votre service → l'identifiant affiché sous son nom.", tokLabel: "Jeton d'API", tokHelp: "Compte → Personal API tokens → portée « purge_select » ou « purge_all », limitée à ce service." },
};

export function createEdgeAdmin(D) {
  const { V, send, redirect, gate, ctxOf, csrfOk, badCsrf, readBody, audit, rebuild } = D;
  const form = (ctx, action, inner, cls = "stack", confirm = "") => `<form method="post" action="/admin/cache/${action}" class="${cls}"${confirm ? ` data-confirm="${esc(confirm)}"` : ""}>${V.csrfField(ctx.csrf)}${inner}</form>`;
  const page = (body, ctx, x = {}) => V.layout("Cache et CDN", `
<div class="bar"><h1>Cache et CDN</h1></div>
${x.ok ? `<p class="flash ok" role="status">${esc(x.ok)}</p>` : ""}${x.err ? `<p class="flash err" role="alert">${esc(x.err)}</p>` : ""}${body}`, { ...ctx, active: "cache" });

  const hosting = (c) => hostingOf(c, ROOT);

  const view = async (ctx, x) => {
    const c = getEdge(), h = hosting(c), shared = h === "shared", st = applyStatus(), ok = Boolean(st?.ok && st.sha === expectedSha()), info = await cacheInfo(c), s = cacheStats(), def = CDNS[c.cdn.provider], help = HELP[c.cdn.provider];
    const mode = c.nginx.html === "cdn" ? "cdn" : c.nginx.html === "short" ? "short" : "revalidate";
    const status = shared
      ? `<span class="pill ok">Hébergement mutualisé</span> Les en-têtes de cache sont écrits dans un fichier <code>.htaccess</code> à chaque publication (Apache ou LiteSpeed). Aucun accès administrateur du serveur n'est nécessaire.`
      : st ? (st.ok === false ? `<span class="pill warn">Erreur</span> ${esc(st.msg)}` : ok ? `<span class="pill ok">Appliqué</span> La configuration nginx est à jour (${fdate(st.ts)}).` : `<span class="pill warn">En attente</span> Application en cours…`)
        : `<span class="pill warn">Non installé</span> L'assistant d'application nginx n'est pas installé : les réglages sont enregistrés mais pas appliqués (voir <code>CACHE-BACKUP.md</code>).`;
    return page(`
<div class="card tight"><h2>État</h2><p>${status}</p>
<p class="muted">Pages actuellement envoyées avec : <code>${esc(htmlCacheControl(c))}</code>. Cache des appels Amazon : <strong>${esc(DRIVERS.find((d) => d[0] === c.app.driver)?.[1].replace(" (par défaut)", "") || "—")}</strong>${info.error ? ` — <span class="err">${esc(info.error)}</span>` : ""}.</p></div>

<div class="card tight"><h2>1 · Comment mettre vos pages en cache ?</h2>
${form(ctx, "pages-save", `<div class="opts">
<label class="chk top"><input type="radio" name="pages" value="revalidate"${mode === "revalidate" ? " checked" : ""}> <span><strong>Toujours à jour</strong> (recommandé)<br><small class="muted">Le navigateur vérifie à chaque visite ; si rien n'a changé, la réponse est instantanée. Une publication est visible tout de suite.</small></span></label>
<label class="chk top"><input type="radio" name="pages" value="short"${mode === "short" ? " checked" : ""}> <span><strong>Rapide</strong> : mémorisées 5 minutes<br><small class="muted">Moins de requêtes, mais une publication peut mettre jusqu'à 5 minutes à apparaître chez un visiteur.</small></span></label>
${c.cdn.provider !== "none" ? `<label class="chk top"><input type="radio" name="pages" value="cdn"${mode === "cdn" ? " checked" : ""}> <span><strong>Cache long chez le CDN</strong> (${esc(def.label)})<br><small class="muted">Le CDN garde vos pages ${Math.round(c.cdn.sMaxAge / 60)} minutes ; le blog le purge à chaque publication${def.purge ? "" : " (à faire vous-même chez ce fournisseur)"}.</small></span></label>` : ""}
</div><button class="btn">Enregistrer</button>`)}
<p class="muted">Les images sont gardées ${c.nginx.imgDays} jours, le CSS et les scripts 1 an (ils changent de nom à chaque modification).</p></div>

<div class="card tight"><h2>2 · Un CDN ? <small class="muted">facultatif</small></h2>
${c.cdn.provider === "none" ? `<p class="muted">Un CDN (Cloudflare, Bunny, Fastly…) copie votre site près de vos visiteurs. Il se met en place chez le fournisseur (changement de DNS) ; ici, vous dites simplement au blog lequel vous utilisez pour qu'il vide son cache à chaque publication.</p>
${form(ctx, "cdn-choose", `${V.field("Votre CDN", sel("provider", "none", Object.entries(CDNS).map(([k, v]) => [k, v.label])))}<button class="btn">Continuer</button>`)}`
        : `<p>CDN choisi : <strong>${esc(def.label)}</strong> ${form(ctx, "cdn-remove", `<button class="btn ghost sm">Retirer le CDN</button>`, "inl", "Retirer ce CDN ? Le jeton enregistré sera supprimé.")}</p>
${form(ctx, "cdn-save", `${help ? `<div class="grid2">${V.field(help.idLabel, `<input name="id" maxlength="64" value="${esc(c.cdn[help.id])}" autocomplete="off" spellcheck="false" required>`, help.idHelp)}${V.field(help.tokLabel, `<input type="password" name="token" autocomplete="new-password" placeholder="${hasSecret("cdnToken") ? "•••• enregistré (laisser vide pour conserver)" : ""}"${hasSecret("cdnToken") ? "" : " required"}>`, `${help.tokHelp} Stocké chiffré, jamais réaffiché.`)}</div>
${chk("purge", c.cdn.purgeOnBuild, "Vider le cache du CDN à chaque publication", "Recommandé : sinon vos lecteurs peuvent voir l'ancienne version.")}`
          : `<p class="muted">Ce fournisseur n'a pas de purge automatique : videz son cache depuis son tableau de bord après une publication.</p>`}
${!shared ? chk("realIp", c.cdn.realIp, "Mon site n'est joignable QUE via ce CDN : lire l'adresse réelle du visiteur", "À cocher une fois le CDN en service. Sans cela, le WAF et les statistiques verraient l'adresse du CDN. Les plages officielles du fournisseur sont récupérées automatiquement." + (def.lists.length ? "" : " Saisissez-les dans les réglages avancés.")) : ""}
<button class="btn">Enregistrer et tester</button>`)}
${def.purge ? `<div class="row start">${form(ctx, "cdn-purge", `<button class="btn ghost sm">Vider le cache du CDN maintenant</button>`, "inl")}</div>` : ""}`}</div>

<div class="card tight"><h2>3 · Cache des appels à Amazon</h2>
<p class="muted">Les réponses de l'API Amazon (Creators) sont mémorisées pour ne pas dépasser le quota d'1 requête par seconde. ${amazonApiOn() ? "L'API Amazon est configurée : le cache est utilisé à chaque recherche de produit." : "L'API Amazon n'est pas encore configurée (Monétisation → Partenaires) : le cache n'a donc rien à mémoriser pour l'instant. C'est normal, et le compteur restera à 0."}</p>
${form(ctx, "app-save", `<div class="grid2">${V.field("Où mémoriser ?", sel("driver", c.app.driver, DRIVERS), "Disque : rien à installer (recommandé). Redis : seulement s'il existe déjà. Mémoire : plus rapide mais vidée à chaque redémarrage du blog.")}${V.field("Durée de conservation (minutes)", `<input type="number" name="ttl" min="1" max="1440" value="${c.app.ttlMin}">`, "60 par défaut ; 24 h au maximum pour des prix à jour.")}${V.field("Taille maximale (Mo)", `<input type="number" name="maxMb" min="5" max="2000" value="${c.app.maxMb}">`)}</div>
<details><summary>Réglages Redis <small class="muted">(seulement si vous choisissez Redis)</small></summary><div class="grid2">${V.field("Hôte", `<input name="rhost" maxlength="100" value="${esc(c.app.redis.host)}" autocomplete="off">`)}${V.field("Port", `<input type="number" name="rport" min="1" max="65535" value="${c.app.redis.port}">`)}${V.field("Base (0 à 15)", `<input type="number" name="rdb" min="0" max="15" value="${c.app.redis.db}">`)}${V.field("Préfixe des clés", `<input name="rprefix" maxlength="30" value="${esc(c.app.redis.prefix)}">`)}${V.field("Mot de passe", `<input type="password" name="rpass" autocomplete="new-password" placeholder="${hasSecret("redisPassword") ? "•••• enregistré (laisser vide pour conserver)" : ""}">`)}</div>
${chk("rtls", c.app.redis.tls, "Connexion TLS", "Obligatoire si Redis n'est pas sur ce serveur.")}</details>
<button class="btn">Enregistrer et tester</button>`)}
<p class="muted">Contenu actuel : ${info.error ? `<span class="err">${esc(info.error)}</span>` : `${info.entries ?? 0} réponse(s) mémorisée(s)${info.bytes ? ` (${info.bytes > 1e6 ? (info.bytes / 1e6).toFixed(1) + " Mo" : Math.round(info.bytes / 1e3) + " Ko"})` : ""}`} · depuis le démarrage : ${s.hit} servie(s) depuis le cache, ${s.miss} appel(s) réel(s).</p>
<div class="row start">${form(ctx, "app-test", `<button class="btn ghost sm">Tester le cache</button>`, "inl")}${form(ctx, "app-clear", `<button class="btn ghost sm">Vider le cache</button>`, "inl", "Vider le cache des appels Amazon ? Ils seront refaits au besoin.")}</div></div>

<details class="card tight"><summary><strong>Réglages avancés</strong></summary>
${form(ctx, "adv-save", `
${V.field("Type d'hébergement", sel("hosting", c.hosting || "auto", [["auto", `Détecter automatiquement (actuellement : ${shared ? "mutualisé" : "serveur dédié"})`], ["server", "Serveur dédié / VPS (nginx piloté par le blog)"], ["shared", "Hébergement mutualisé (fichier .htaccess)"]]))}
<div class="grid2">${V.field("Durée du cache « Rapide » (secondes)", `<input type="number" name="htmlSeconds" min="60" max="86400" value="${c.nginx.htmlSeconds}">`)}${V.field("Durée du cache des images (jours)", `<input type="number" name="imgDays" min="1" max="365" value="${c.nginx.imgDays}">`)}${V.field("Durée du cache CDN (secondes)", `<input type="number" name="sMaxAge" min="60" max="604800" value="${c.cdn.sMaxAge}">`)}${V.field("Compression gzip du site (4 à 9)", sel("gz", c.nginx.gzipLevel, [4, 5, 6, 7, 8, 9].map((n) => [n, n === 9 ? "9 (plus petit, défaut)" : String(n)])), "Appliquée à la prochaine publication.")}</div>
${!shared ? `${chk("ofc", c.nginx.openFileCache, "Cache des descripteurs de fichiers nginx", "Gain négligeable ; une publication peut alors mettre 5 s à apparaître. Désactivé par défaut.")}
${V.field("En-tête portant l'adresse du visiteur", sel("header", c.cdn.header || "", [["", "Automatique selon le CDN"], ...IP_HEADERS.map((h) => [h, h])]))}
${V.field("Plages du CDN (une par ligne)", `<textarea name="ranges" rows="4" class="mono" maxlength="60000">${esc((c.cdn.ranges || []).join("\n"))}</textarea>`, c.cdn.rangesAt ? `Liste officielle actualisée le ${fdate(c.cdn.rangesAt)}.` : "Remplie automatiquement pour Cloudflare, Bunny, Fastly et CloudFront.")}` : ""}
<button class="btn">Enregistrer les réglages avancés</button>`)}</details>`, ctx, x);
  };

  const done = (ok, note) => ({ ok, note });

  async function act(sub, f, s, req) {
    const c = getEdge();
    switch (sub) {
      case "pages-save": {
        const m = ["revalidate", "short", "cdn"].includes(f.pages) ? f.pages : "revalidate";
        if (m === "cdn" && c.cdn.provider === "none") return { err: "Choisissez d'abord un CDN (étape 2)." };
        patchEdge((e) => { e.nginx.html = m; });
        await audit(s.user.id, "edge_pages", req, m); writeConfig(); if (hosting(getEdge()) === "shared") await rebuild?.();
        return done("Enregistré" + (hosting(getEdge()) === "shared" ? " : le fichier .htaccess a été régénéré." : " : application sur nginx en cours (quelques secondes)."));
      }
      case "cdn-choose": {
        const p = CDNS[f.provider] ? f.provider : "none"; if (p === "none") return { err: "Choisissez un CDN dans la liste." };
        patchEdge((e) => { Object.assign(e.cdn, { provider: p, realIp: false, header: "", ranges: [], rangesAt: 0, zoneId: "", pullZoneId: "", serviceId: "" }); if (p === "other" || p === "cloudfront") e.cdn.purgeOnBuild = false; });
        await audit(s.user.id, "edge_cdn", req, p); writeConfig(); return done(`${CDNS[p].label} sélectionné : complétez les informations ci-dessous.`);
      }
      case "cdn-remove":
        patchEdge((e) => { Object.assign(e.cdn, { provider: "none", realIp: false, ranges: [], rangesAt: 0, zoneId: "", pullZoneId: "", serviceId: "" }); if (e.nginx.html === "cdn") e.nginx.html = "revalidate"; });
        setSecret("cdnToken", ""); await audit(s.user.id, "edge_cdn_remove", req); writeConfig(); if (hosting(getEdge()) === "shared") await rebuild?.(); return done("CDN retiré.");
      case "cdn-save": {
        const p = c.cdn.provider, h = HELP[p]; if (p === "none") return { err: "Choisissez d'abord un CDN." };
        const id = String(f.id || "").trim(); if (h && !/^[A-Za-z0-9_-]{1,64}$/.test(id)) return { err: `${h.idLabel} invalide (lettres, chiffres, - et _ uniquement).` };
        patchEdge((e) => { if (h) e.cdn[h.id] = id; e.cdn.purgeOnBuild = f.purge === "1" && Boolean(CDNS[p].purge); e.cdn.realIp = f.realIp === "1" && hosting(e) === "server"; });
        if (f.token) setSecret("cdnToken", String(f.token).trim().slice(0, 300));
        const notes = [];
        if (CDNS[p].purge) { const t = await testCdn(getEdge()); if (!t.ok) { patchEdge((e) => { e.cdn.realIp = false; }); writeConfig(); return { err: t.msg + " (réglages enregistrés, restauration d'IP désactivée tant que le test échoue)" }; } notes.push(t.msg); }
        if (getEdge().cdn.realIp) {
          if (CDNS[p].lists.length) { try { const n = await refreshRanges(); notes.push(`${n} plages officielles enregistrées.`); } catch (e) { patchEdge((x) => { x.cdn.realIp = false; }); writeConfig(); return { err: "Plages du CDN non récupérées (" + e.message + ") : restauration d'IP désactivée." }; } }
          else if (!validRanges(getEdge().cdn.ranges).length) { patchEdge((x) => { x.cdn.realIp = false; }); writeConfig(); return { err: "Saisissez d'abord les plages du CDN dans les réglages avancés." }; }
        }
        await audit(s.user.id, "edge_cdn_save", req, p); writeConfig(); if (hosting(getEdge()) === "shared") await rebuild?.();
        return done(notes.join(" ") || "Enregistré.");
      }
      case "cdn-purge": { const r = await purgeAll(); await audit(s.user.id, "edge_purge", req, r.ok ? "ok" : "échec"); return r.ok ? done(r.msg) : { err: r.msg }; }
      case "app-save": {
        const host = String(f.rhost || "").trim(); if (!/^[A-Za-z0-9.:-]{1,100}$/.test(host)) return { err: "Hôte Redis invalide." };
        const prefix = String(f.rprefix || "blog:").trim(); if (!/^[A-Za-z0-9:_-]{1,30}$/.test(prefix)) return { err: "Préfixe Redis invalide (lettres, chiffres, : _ -)." };
        const driver = DRIVERS.some((d) => d[0] === f.driver) ? f.driver : "disk";
        if (driver === "redis" && !["127.0.0.1", "::1", "localhost"].includes(host) && f.rtls !== "1") return { err: "Redis n'est pas sur ce serveur : cochez la connexion TLS (sinon le mot de passe et les données circuleraient en clair)." };
        const before = getEdge().app.driver;
        patchEdge((e) => { Object.assign(e.app, { driver, ttlMin: clamp(f.ttl, 1, 1440, 60), maxMb: clamp(f.maxMb, 5, 2000, 100) }); Object.assign(e.app.redis, { host, port: clamp(f.rport, 1, 65535, 6379), db: clamp(f.rdb, 0, 15, 0), tls: f.rtls === "1", prefix }); });
        if (f.rpass) setSecret("redisPassword", String(f.rpass).slice(0, 200));
        if (driver === "off") { await audit(s.user.id, "edge_app", req, driver); return done("Cache désactivé : chaque recherche Amazon sera refaite."); }
        const t = await selfTest();      // on teste TOUJOURS ce qui vient d'être choisi ; en cas d'échec on revient à un moteur qui fonctionne
        if (!t.ok) { patchEdge((e) => { e.app.driver = driver === "redis" ? "disk" : before === driver ? "disk" : before; }); return { err: `${t.msg} — le cache reste sur « ${DRIVERS.find((d) => d[0] === getEdge().app.driver)?.[1].replace(" (par défaut)", "")} ».` }; }
        await audit(s.user.id, "edge_app", req, driver); return done(`Enregistré. ${t.msg}`);
      }
      case "app-test": { const r = await selfTest(); return r.ok ? done(r.msg) : { err: "Test du cache : " + r.msg }; }
      case "app-clear": await clearCache(); await audit(s.user.id, "edge_clear", req); return done("Cache vidé.");
      case "adv-save": {
        const ranges = String(f.ranges ?? "").split(/\s+/).filter(Boolean), good = validRanges(ranges);
        if (f.ranges !== undefined && good.length !== ranges.length) return { err: "Plage invalide : IPv4 /8 à /32 ou IPv6 /16 à /128 (par exemple 203.0.113.0/24)." };
        patchEdge((e) => {
          e.hosting = ["server", "shared"].includes(f.hosting) ? f.hosting : "auto";
          Object.assign(e.nginx, { htmlSeconds: clamp(f.htmlSeconds, 60, 86400, 300), imgDays: clamp(f.imgDays, 1, 365, 30), gzipLevel: clamp(f.gz, 4, 9, 9) });
          if (f.ofc !== undefined || f.header !== undefined) e.nginx.openFileCache = f.ofc === "1";
          e.cdn.sMaxAge = clamp(f.sMaxAge, 60, 604800, 3600);
          if (f.header !== undefined) e.cdn.header = IP_HEADERS.includes(f.header) ? f.header : "";
          if (f.ranges !== undefined) e.cdn.ranges = good;
        });
        await audit(s.user.id, "edge_advanced", req); writeConfig(); if (hosting(getEdge()) === "shared") await rebuild?.(); return done("Réglages avancés enregistrés.");
      }
    }
    return { err: "Action inconnue." };
  }

  return async function handle(req, res, path) {
    const s = await gate(req, res); if (!s) return;
    const sub = path.replace(/^\/admin\/cache\/?/, "").replace(/\/$/, ""), ctx = await ctxOf(s), q = new URL(req.url, "http://x").searchParams;
    if (req.method === "POST") {
      const f = Object.fromEntries(new URLSearchParams((await readBody(req, 100_000)).toString("utf8")).entries());
      if (!csrfOk(req, s, f)) return badCsrf(res, "/admin/cache");
      let r; try { r = await act(sub, f, s, req); } catch (e) { r = { err: "Erreur : " + String(e.message).slice(0, 160) }; }
      if (r.err) return send(res, 400, await view(ctx, { err: r.err }));
      return redirect(res, `/admin/cache?ok=1&note=${putNote(r.ok)}`);
    }
    if (sub) return redirect(res, "/admin/cache");   // anciens onglets
    const note = q.get("note") ? takeNote(String(q.get("note")).slice(0, 12)) : "";
    return send(res, 200, await view(ctx, { ok: note }));
  };
}
